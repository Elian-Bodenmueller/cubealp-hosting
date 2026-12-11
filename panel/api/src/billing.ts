import Stripe from "stripe";
import type { PoolClient } from "pg";
import { containerMemoryMb, getPlan } from "@mc-hosting/shared";
import { pool } from "./db";
import * as agent from "./agentClient";

// Live billing requires an explicit environment switch as well as a live key.
export const stripeLivemode = process.env.STRIPE_MODE === "live";
const key = process.env.STRIPE_SECRET_KEY || "";
const keyMatchesMode = stripeLivemode ? /^(sk|rk)_live_/.test(key) : /^(sk|rk)_test_/.test(key);
export const stripe = keyMatchesMode ? new Stripe(key, { timeout: 15000, maxNetworkRetries: 2 }) : null;
export const panelUrl = process.env.PANEL_WEB_URL || "http://localhost:5173";

export function objectId(value: string | { id: string } | null | undefined): string | null {
  return typeof value === "string" ? value : value?.id || null;
}

// A session-level lock serializes Stripe changes, webhooks and reconciliation
// for one customer across API processes. Always release it, including on errors.
export async function withBillingLock<T>(userId: string, work: (db: PoolClient) => Promise<T>): Promise<T> {
  const db = await pool.connect();
  let locked = false;
  try {
    const result = await db.query("SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS acquired", [`billing:${userId}`]);
    locked = result.rows[0].acquired;
    if (!locked) throw new Error("billing operation in progress; retry shortly");
    return await work(db);
  } finally {
    try { if (locked) await db.query("SELECT pg_advisory_unlock(hashtextextended($1, 0))", [`billing:${userId}`]); }
    finally { db.release(); }
  }
}

export async function planFits(db: PoolClient, userId: string, planId: string): Promise<boolean> {
  const plan = getPlan(planId);
  const result = await db.query(
    `SELECT COUNT(*) AS count, COALESCE(MAX(host_memory_mb), 0) AS largest
     FROM servers WHERE owner_id = $1 AND status != 'deleted'`, [userId]
  );
  return Number(result.rows[0].count) <= plan.maxServers &&
    Number(result.rows[0].largest) <= containerMemoryMb(plan.memoryMb);
}

export async function paidPlan(subscription: Stripe.Subscription): Promise<string> {
  if (subscription.items.data.length !== 1 || subscription.items.data[0].quantity !== 1) {
    throw new Error("unsupported subscription items");
  }
  const price = subscription.items.data[0].price;
  const product = typeof price.product === "string"
    ? await stripe!.products.retrieve(price.product) : price.product;
  if (product.deleted) throw new Error("deleted product");
  const planId = price.metadata.planId || product.metadata.planId || subscription.metadata.planId;
  // Legacy checkout sessions did not copy metadata to the subscription. Resolve
  // them by their stored subscription ID, then still verify the actual price.
  const legacy = !planId ? await pool.query(
    "SELECT plan_id FROM subscriptions WHERE stripe_subscription_id = $1 ORDER BY created_at DESC LIMIT 1",
    [subscription.id]
  ) : null;
  const plan = getPlan(planId || legacy?.rows[0]?.plan_id);
  if (price.currency !== "chf" || price.unit_amount !== plan.priceChfCents ||
      price.recurring?.interval !== "month" || price.recurring.interval_count !== 1) {
    throw new Error("subscription price does not match hosting plan");
  }
  return plan.id;
}

export async function subscriptionFor(id: string): Promise<Stripe.Subscription> {
  return stripe!.subscriptions.retrieve(id, { expand: ["latest_invoice", "items.data.price.product"] });
}

export function invoiceSubscription(invoice: Stripe.Invoice): string | null {
  return objectId(invoice.parent?.subscription_details?.subscription);
}

// One free trial per card: if this card already had a trial on another account,
// end this trial now - Stripe then charges the first month immediately. The
// checkout and terms say "one free trial per customer and card".
async function enforceOneTrialPerCard(db: PoolClient, userId: string, subscription: Stripe.Subscription) {
  const endsAt = subscription.trial_end ? new Date(subscription.trial_end * 1000) : null;
  let fingerprint: string | null = null;
  const pmId = objectId(subscription.default_payment_method as string | { id: string } | null);
  if (pmId) {
    const pm = await stripe!.paymentMethods.retrieve(pmId);
    fingerprint = pm.card?.fingerprint || null;
  }
  if (fingerprint) {
    const dupe = await db.query(
      "SELECT 1 FROM users WHERE trial_card_fingerprint = $1 AND id <> $2 LIMIT 1",
      [fingerprint, userId]
    );
    if (dupe.rowCount) {
      await stripe!.subscriptions.update(subscription.id, { trial_end: "now" });
      return { endsAt: new Date(), fingerprint };
    }
  }
  return { endsAt, fingerprint };
}

export async function applySubscription(db: PoolClient, userId: string, subscription: Stripe.Subscription) {
  if (subscription.livemode !== stripeLivemode) throw new Error("subscription environment mismatch");
  const customerId = objectId(subscription.customer)!;
  const user = (await db.query("SELECT * FROM users WHERE id = $1", [userId])).rows[0];
  if (!user) throw new Error("unknown subscription owner");
  if (user.stripe_customer_id && user.stripe_customer_id !== customerId) throw new Error("customer mismatch");
  const latest = typeof subscription.latest_invoice === "object" ? subscription.latest_invoice : null;
  const paymentFailed = latest && latest.attempted && latest.status !== "paid" &&
    (latest.status === "open" || latest.status === "uncollectible");
  let planId = "none";
  let status: string = subscription.status;
  // A free trial gives the same access as a paid plan (card already on file).
  const trialing = subscription.status === "trialing";
  const trial = trialing ? await enforceOneTrialPerCard(db, userId, subscription) : null;
  if ((subscription.status === "active" || trialing) && !paymentFailed && !subscription.pause_collection) {
    try {
      const candidate = await paidPlan(subscription);
      if (await planFits(db, userId, candidate)) planId = candidate;
      else status = "limits_exceeded";
    } catch {
      status = "unsupported_plan";
    }
  } else if (paymentFailed) status = "past_due";

  await db.query("BEGIN");
  try {
    const existing = await db.query("SELECT id FROM subscriptions WHERE stripe_subscription_id = $1", [subscription.id]);
    if (existing.rowCount) {
      await db.query("UPDATE subscriptions SET status = $1, plan_id = CASE WHEN $2 = 'none' THEN plan_id ELSE $2 END WHERE stripe_subscription_id = $3",
        [subscription.status, planId, subscription.id]);
    } else {
      await db.query(
        `INSERT INTO subscriptions (user_id, plan_id, stripe_customer_id, stripe_subscription_id, status)
         VALUES ($1, $2, $3, $4, $5)`, [userId, planId, customerId, subscription.id, subscription.status]
      );
    }
    await db.query(
      `UPDATE users SET stripe_customer_id = $2, subscription_status = $3, plan_id = $4,
       billing_suspended_at = CASE WHEN $4 = 'none' THEN COALESCE(billing_suspended_at, now()) ELSE NULL END
       WHERE id = $1`, [userId, customerId, status, planId]
    );
    if (trial) {
      await db.query(
        `UPDATE users SET trial_used_at = COALESCE(trial_used_at, now()), trial_ends_at = $2,
         trial_card_fingerprint = COALESCE(trial_card_fingerprint, $3) WHERE id = $1`,
        [userId, trial.endsAt, trial.fingerprint]
      );
    } else if (subscription.status !== "trialing") {
      await db.query("UPDATE users SET trial_ends_at = NULL WHERE id = $1", [userId]);
    }
    if (planId === "none") {
      await db.query(
        `UPDATE servers SET billing_resume = CASE WHEN billing_suspended THEN billing_resume
           ELSE status IN ('running', 'starting', 'provisioning', 'stopping') END,
         billing_suspended = true, status = 'suspended'
         WHERE owner_id = $1 AND status != 'deleted'`, [userId]
      );
    }
    await db.query("COMMIT");
  } catch (err) { await db.query("ROLLBACK"); throw err; }
  await reconcileServers(db, userId, planId !== "none");
}

async function reconcileServers(db: PoolClient, userId: string, entitled: boolean) {
  const servers = await db.query(
    "SELECT * FROM servers WHERE owner_id = $1 AND billing_suspended AND status != 'deleted' ORDER BY created_at", [userId]
  );
  for (const server of servers.rows) {
    const status = await agent.getStatus(server.slug);
    // Missing containers keep their data and remain a separate provisioning
    // error; billing must never recreate or delete their volumes.
    if (!entitled) {
      if (status !== "deleted") await agent.stopServer(server.slug);
    } else {
      if (server.billing_resume && status !== "deleted") await agent.startServer(server.slug);
      await db.query(
        `UPDATE servers SET billing_suspended = false, billing_resume = false, status = $2 WHERE id = $1`,
        [server.id, status === "deleted" ? "error" : server.billing_resume ? "running" : "stopped"]
      );
    }
  }
}

export async function syncSubscription(id: string, fallbackUserId?: string) {
  const mapping = await pool.query(
    "SELECT user_id FROM subscriptions WHERE stripe_subscription_id = $1 ORDER BY created_at DESC LIMIT 1", [id]
  );
  const snapshot = await subscriptionFor(id);
  const byCustomer = await pool.query("SELECT id FROM users WHERE stripe_customer_id = $1", [objectId(snapshot.customer)]);
  const userId = mapping.rows[0]?.user_id || byCustomer.rows[0]?.id || fallbackUserId || snapshot.metadata.userId;
  if (!userId) throw new Error("subscription owner not mapped yet");
  await withBillingLock(userId, async db => {
    // Retrieve inside the lock: old webhook deliveries must not resurrect an
    // already canceled subscription or overwrite a newer payment state.
    const current = await subscriptionFor(id);
    const other = await db.query(
      `SELECT stripe_subscription_id FROM subscriptions WHERE user_id = $1
       AND stripe_subscription_id != $2 AND status NOT IN ('canceled','incomplete_expired')`, [userId, id]
    );
    if (other.rowCount) throw new Error("multiple subscriptions require review");
    await applySubscription(db, userId, current);
  });
}

// Retries host-node failures after a webhook was recorded, and reconciles after
// API restarts / missed events. No automatic data deletion is implemented.
export function startBillingReconciliation(log: { warn: (message: string) => void }): () => void {
  let busy = false;
  const run = async () => {
    if (busy || !stripe) return;
    busy = true;
    try {
      const result = await pool.query(
        `SELECT DISTINCT ON (user_id) stripe_subscription_id FROM subscriptions
         WHERE stripe_subscription_id IS NOT NULL ORDER BY user_id, created_at DESC`
      );
      for (const row of result.rows) {
        try { await syncSubscription(row.stripe_subscription_id); }
        catch { log.warn("Billing reconciliation pending; will retry without deleting data"); }
      }
    } catch { log.warn("Billing reconciliation database unavailable; will retry"); }
    finally { busy = false; }
  };
  const timer = setInterval(() => void run(), 60000);
  timer.unref();
  void run();
  return () => clearInterval(timer);
}
