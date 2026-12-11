import type { FastifyInstance } from "fastify";
import crypto from "node:crypto";
import Stripe from "stripe";
import { PLANS, getPlan, containerMemoryMb, TRIAL_DAYS, TRIAL_PLAN_ID } from "@mc-hosting/shared";
import { requireUser } from "../auth";
import type { AuthedRequest } from "../auth";
import { pool } from "../db";
import { planAvailable } from "../capacity";
import { LARGEST_NODE_BUDGET_MB } from "../nodes";
import { stripe, panelUrl, objectId, withBillingLock, planFits, subscriptionFor,
  syncSubscription, invoiceSubscription, applySubscription, stripeLivemode } from "../billing";

const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
// A plan bigger than the largest node can never be placed anywhere.
const budgetMb = LARGEST_NODE_BUDGET_MB;
const SOLD_OUT = "this plan is sold out right now - join the waitlist and we'll email you when a slot opens";

async function soldOutPlans(userId: string): Promise<string[]> {
  const out: string[] = [];
  for (const p of PLANS) {
    if (containerMemoryMb(p.memoryMb) > budgetMb || !(await planAvailable(p.id, userId))) out.push(p.id);
  }
  return out;
}

let portalConfig: string | undefined = process.env.STRIPE_PORTAL_CONFIGURATION_ID || undefined;

async function portalConfiguration() {
  if (!portalConfig) {
    const config = await stripe!.billingPortal.configurations.create({
      business_profile: { headline: "Manage your Minecraft hosting subscription" },
      features: {
        customer_update: { enabled: true, allowed_updates: ["email", "address"] },
        invoice_history: { enabled: true },
        payment_method_update: { enabled: true },
        subscription_cancel: { enabled: true, mode: "at_period_end" },
        // Plan changes go through our limits check, never the unrestricted portal.
        subscription_update: { enabled: false },
      },
    }, { idempotencyKey: `mc-hosting-${stripeLivemode ? "live" : "test"}-portal-v1` });
    portalConfig = config.id;
  }
  return portalConfig;
}

async function priceFor(planId: string) {
  const plan = getPlan(planId);
  const key = `mc-hosting-${plan.id}-${plan.priceChfCents}-chf-monthly-v1`;
  const found = await stripe!.prices.list({ lookup_keys: [key], active: true, limit: 1 });
  if (found.data[0]) return found.data[0].id;
  const product = await stripe!.products.create({ name: `${plan.name} plan`, metadata: { planId } },
    { idempotencyKey: `${key}-product` });
  const price = await stripe!.prices.create({
    product: product.id, unit_amount: plan.priceChfCents, currency: "chf",
    recurring: { interval: "month" }, lookup_key: key, metadata: { planId },
  }, { idempotencyKey: `${key}-price` });
  return price.id;
}

export default async function billingRoutes(app: FastifyInstance) {
  app.setErrorHandler((_err, _req, reply) => {
    app.log.warn("Billing request failed; sensitive provider details omitted");
    reply.code(503).send({ error: "billing is temporarily unavailable; retry shortly" });
  });
  app.get("/plans", async () => ({ plans: PLANS }));

  app.get("/billing/status", { onRequest: requireUser }, async (req: AuthedRequest) => {
    const user = (await pool.query(
      `SELECT subscription_status, billing_suspended_at, stripe_customer_id, trial_used_at, trial_ends_at,
              EXISTS (SELECT 1 FROM subscriptions s WHERE s.user_id = users.id) AS had_subscription
       FROM users WHERE id = $1`, [req.userId]
    )).rows[0];
    return { configured: Boolean(stripe && webhookSecret), mode: stripeLivemode ? "live" : "test", status: user.subscription_status,
      suspendedAt: user.billing_suspended_at, hasCustomer: Boolean(user.stripe_customer_id),
      trialEligible: TRIAL_DAYS > 0 && !user.trial_used_at && !user.had_subscription, trialDays: TRIAL_DAYS, trialPlanId: TRIAL_PLAN_ID,
      trialEndsAt: user.subscription_status === "trialing" ? user.trial_ends_at : null,
      unavailablePlans: await soldOutPlans(req.userId!) };
  });

  type PlanRequest = { Body: { planId: string; returnTo?: string } };
  app.post<PlanRequest>("/billing/checkout", { onRequest: requireUser },
    async (req: AuthedRequest<PlanRequest>, reply) => {
      let plan;
      try { plan = getPlan(req.body?.planId); }
      catch { return reply.code(400).send({ error: "unknown plan" }); }
      const returnTo = req.body?.returnTo === "create" ? "create" : "plans";
      if (!stripe || !webhookSecret) return reply.code(501).send({ error: "billing credentials are not configured for the selected Stripe environment" });
      if (containerMemoryMb(plan.memoryMb) > budgetMb) {
        return reply.code(409).send({ error: "this plan is not available on the current hosting node" });
      }
      // Never take money for a slot we can't provide.
      if (!await planAvailable(plan.id, req.userId)) {
        return reply.code(409).send({ error: SOLD_OUT });
      }
      return withBillingLock(req.userId!, async db => {
        if (!await planFits(db, req.userId!, plan.id)) {
          return reply.code(409).send({ error: "existing servers exceed this plan's count or memory limits; contact support before changing plan" });
        }
        const user = (await db.query("SELECT * FROM users WHERE id = $1", [req.userId])).rows[0];
        let customer = user.stripe_customer_id;
        if (!customer) {
          customer = (await stripe!.customers.create({ email: user.email },
            { idempotencyKey: `mc-hosting-customer-${user.id}` })).id;
          await db.query("UPDATE users SET stripe_customer_id = $2 WHERE id = $1", [user.id, customer]);
        }
        const subscriptions = await stripe!.subscriptions.list({ customer, status: "all", limit: 100 });
        if (subscriptions.data.some(s => !["canceled", "incomplete_expired"].includes(s.status))) {
          return reply.code(409).send({ error: "you already have a subscription; use Manage subscription or Change plan" });
        }
        // Keep only one open checkout. Reusing it prevents duplicate subscriptions
        // when the customer double-clicks or retries after a network interruption.
        if (user.billing_checkout_id) {
          const previous = await stripe!.checkout.sessions.retrieve(user.billing_checkout_id);
          if (previous.status === "open" && previous.metadata?.planId === plan.id) {
            return { ok: true, redirectUrl: previous.url };
          }
          if (previous.status === "open") await stripe!.checkout.sessions.expire(previous.id);
          if (previous.status === "complete") {
            const id = objectId(previous.subscription);
            const sub = id ? await subscriptionFor(id) : null;
            if (sub && !["canceled", "incomplete_expired"].includes(sub.status)) {
              return reply.code(409).send({ error: "checkout completed; wait for the subscription to sync" });
            }
          }
        }
        // Free trial: Starter only, never for anyone who already had a trial or any
        // subscription. Card is collected now; Stripe charges after TRIAL_DAYS
        // unless cancelled, and cancels if no card ended up on file.
        const withTrial = TRIAL_DAYS > 0 && plan.id === TRIAL_PLAN_ID && !user.trial_used_at && subscriptions.data.length === 0;
        const session = await stripe!.checkout.sessions.create({
          mode: "subscription", customer,
          payment_method_collection: "always",
          ...(withTrial ? {
            custom_text: { submit: { message: `Free for ${TRIAL_DAYS} days, then CHF ${(plan.priceChfCents / 100).toFixed(2)} per month. Cancel any time before then and you won't be charged. One free trial per customer and card.` } },
          } : {}),
          line_items: [{ price: await priceFor(plan.id), quantity: 1 }],
          client_reference_id: req.userId,
          metadata: { service: "mc-hosting", planId: plan.id, userId: req.userId! },
          subscription_data: {
            billing_mode: { type: "flexible" },
            metadata: { service: "mc-hosting", planId: plan.id, userId: req.userId! },
            ...(withTrial ? {
              trial_period_days: TRIAL_DAYS,
              trial_settings: { end_behavior: { missing_payment_method: "cancel" } },
            } : {}),
          },
          integration_identifier: `mc-hosting-${crypto.randomBytes(8).toString("hex").replace(/[0-9]/g, "a")}`,
          // The server builder (/create) pays last and finishes the server after the redirect; only these two pages.
          success_url: `${panelUrl}/${returnTo}?checkout=success`, cancel_url: `${panelUrl}/${returnTo}?checkout=cancelled`,
        });
        await db.query("UPDATE users SET billing_checkout_id = $2 WHERE id = $1", [req.userId, session.id]);
        return { ok: true, redirectUrl: session.url };
      });
    });

  app.post("/billing/portal", { onRequest: requireUser }, async (req: AuthedRequest, reply) => {
    if (!stripe || !webhookSecret) return reply.code(501).send({ error: "billing credentials are not configured for the selected Stripe environment" });
    const user = (await pool.query("SELECT stripe_customer_id FROM users WHERE id = $1", [req.userId])).rows[0];
    if (!user.stripe_customer_id) return reply.code(409).send({ error: "no Stripe subscription yet" });
    const session = await stripe.billingPortal.sessions.create({
      customer: user.stripe_customer_id, configuration: await portalConfiguration(), return_url: `${panelUrl}/plans`,
    });
    return { redirectUrl: session.url };
  });

  app.post<PlanRequest>("/billing/change-plan", { onRequest: requireUser },
    async (req: AuthedRequest<PlanRequest>, reply) => {
      let plan;
      try { plan = getPlan(req.body?.planId); }
      catch { return reply.code(400).send({ error: "unknown plan" }); }
      if (!stripe || !webhookSecret) return reply.code(501).send({ error: "billing credentials are not configured for the selected Stripe environment" });
      if (containerMemoryMb(plan.memoryMb) > budgetMb) return reply.code(409).send({ error: "this plan is not available on the current hosting node" });
      if (!await planAvailable(plan.id, req.userId)) return reply.code(409).send({ error: SOLD_OUT });
      return withBillingLock(req.userId!, async db => {
        if (!await planFits(db, req.userId!, plan.id)) return reply.code(409).send({
          error: "existing servers exceed this plan's count or memory limits; contact support before downgrading",
        });
        const stored = (await db.query(
          `SELECT stripe_subscription_id FROM subscriptions WHERE user_id = $1
           AND status NOT IN ('canceled', 'incomplete_expired') ORDER BY created_at DESC LIMIT 1`, [req.userId]
        )).rows[0];
        if (!stored) return reply.code(409).send({ error: "no active subscription; order a plan first" });
        const current = await subscriptionFor(stored.stripe_subscription_id);
        if (current.status !== "active" || current.items.data.length !== 1) {
          return reply.code(409).send({ error: "resolve the current subscription payment before changing plan" });
        }
        await stripe!.subscriptions.update(current.id, {
          items: [{ id: current.items.data[0].id, price: await priceFor(plan.id), quantity: 1 }],
          payment_behavior: "pending_if_incomplete", proration_behavior: "always_invoice",
        });
        // Read the actual price, never stale metadata, including pending payments.
        await applySubscription(db, req.userId!, await subscriptionFor(current.id));
        return { ok: true };
      });
    });

  app.post("/billing/webhook", async (req, reply) => {
    if (!stripe || !webhookSecret) return reply.code(501).send({ error: "billing credentials not configured" });
    let event: Stripe.Event;
    try {
      event = stripe.webhooks.constructEvent(req.body as Buffer, req.headers["stripe-signature"] as string, webhookSecret);
    } catch { return reply.code(400).send({ error: "invalid signature" }); }
    if (event.livemode !== stripeLivemode) return reply.code(400).send({ error: "Stripe environment mismatch" });
    // This Stripe account also runs unrelated businesses. Ignore their events
    // rather than granting hosting access or retrying their subscriptions.
    const incoming = event.data.object as { id: string; customer?: string | { id: string }; metadata?: Record<string, string> };
    if (incoming.metadata?.service !== "mc-hosting") {
      const known = await pool.query(
        `SELECT 1 FROM users WHERE stripe_customer_id=$1 OR billing_checkout_id=$2
         UNION ALL SELECT 1 FROM subscriptions WHERE stripe_subscription_id=$2 LIMIT 1`,
        [objectId(incoming.customer), incoming.id]
      );
      if (!known.rowCount) return { received: true };
    }
    if ((await pool.query("SELECT 1 FROM billing_events WHERE stripe_event_id = $1", [event.id])).rowCount) {
      return { received: true };
    }
    let subscriptionId: string | null = null;
    let userId: string | undefined;
    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded": {
        const session = event.data.object as Stripe.Checkout.Session;
        subscriptionId = objectId(session.subscription);
        userId = session.metadata?.userId;
        // Backfill the legacy checkout mapping, whose subscription lacks metadata.
        if (subscriptionId && userId && session.metadata?.planId) {
          await withBillingLock(userId, async db => {
            const exists = await db.query("SELECT 1 FROM subscriptions WHERE stripe_subscription_id = $1", [subscriptionId]);
            if (!exists.rowCount) await db.query(
              `INSERT INTO subscriptions (user_id, plan_id, stripe_customer_id, stripe_subscription_id, status)
               VALUES ($1,$2,$3,$4,'incomplete')`,
              [userId, session.metadata!.planId, objectId(session.customer), subscriptionId]
            );
          });
        }
        break;
      }
      case "customer.subscription.created":
      case "customer.subscription.updated":
      case "customer.subscription.deleted":
      case "customer.subscription.paused":
      case "customer.subscription.resumed":
        subscriptionId = (event.data.object as Stripe.Subscription).id;
        break;
      case "invoice.payment_failed":
      case "invoice.paid":
        subscriptionId = invoiceSubscription(event.data.object as Stripe.Invoice);
        break;
      default: return { received: true };
    }
    try {
      if (subscriptionId) await syncSubscription(subscriptionId, userId);
      await pool.query("INSERT INTO billing_events (stripe_event_id) VALUES ($1) ON CONFLICT DO NOTHING", [event.id]);
    } catch {
      // Stripe errors can contain request details. Do not log the error object.
      app.log.warn("Billing webhook pending reconciliation; request will be retried");
      return reply.code(503).send({ error: "billing synchronization pending; retry" });
    }
    return { received: true };
  });
}
