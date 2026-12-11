import { useEffect, useState } from "react";
import type { PlanDefinition } from "@mc-hosting/shared";
import { api } from "../api";
import PlanCard from "../components/PlanCard";
import WaitlistButton from "../components/Waitlist";
import ModpackShowcase from "../components/ModpackShowcase";
import { useAuth } from "../AuthContext";
import Layout from "../components/Layout";

const FEATURES = [
  "One-click Modrinth modpacks",
  "Share page that sets your friends up with the right pack",
  "Instant setup on Paper, Vanilla, Fabric or Forge",
  "Live console, file manager and settings editor",
  "One-click backups and restore",
  "Your own address - no port numbers",
];

export default function Plans() {
  const { user } = useAuth();
  const [plans, setPlans] = useState<PlanDefinition[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [billing, setBilling] = useState<Awaited<ReturnType<typeof api.billingStatus>> | null>(null);

  useEffect(() => {
    api.plans().then((r) => setPlans(r.plans));
    if (user) api.billingStatus().then(setBilling).catch(err => setError(err.message));
  }, [user]);

  async function manage() {
    setBusy("portal");
    setError(null);
    try { window.location.href = (await api.billingPortal()).redirectUrl; }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(null); }
  }

  async function order(planId: string) {
    setBusy(planId);
    setError(null);
    try {
      if (billing?.status && !["canceled", "incomplete_expired"].includes(billing.status)) {
        if (!confirm("Change your subscription? Stripe will invoice any prorated price difference immediately. Existing servers keep their current memory allocation.")) return;
        await api.changePlan(planId);
        window.location.reload();
        return;
      }
      const { redirectUrl } = await api.checkout(planId);
      window.location.href = redirectUrl;
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const trialFor = (planId: string) =>
    !!billing?.trialEligible && planId === billing.trialPlanId && !billing.unavailablePlans.includes(planId);

  return (
    <Layout>
      <div className="page-head">
        <div>
          <h1>Plans &amp; billing</h1>
          <p className="muted">Monthly, cancel any time. All plans include every feature below.</p>
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      {billing && <div className="card">
        <p>
          {billing.status === "trialing" && billing.trialEndsAt
            ? `Free trial until ${new Date(billing.trialEndsAt).toLocaleDateString()} - after that your plan continues as a paid subscription unless you cancel.`
            : `Subscription: ${billing.status || "none yet"}.`}
        </p>
        {billing.suspendedAt && <p className="error">Servers are suspended. Update payment details to restore service. Your server files have not been deleted.</p>}
        {!billing.configured && <p className="muted">Paid checkout is awaiting Stripe account configuration.</p>}
        <button onClick={manage} disabled={!billing.configured || !billing.hasCustomer || busy !== null}>
          {busy === "portal" ? "Redirecting…" : "Manage subscription / cancel"}
        </button>
        <p className="muted small">Cancellation takes effect at the end of the paid period. Plan changes are blocked when existing servers exceed the new plan's limits.</p>
      </div>}

      <div className="plan-grid">
        {plans.map((p) => {
          const current = user?.plan_id === p.id;
          const unavailable = billing?.unavailablePlans.includes(p.id);
          return (
            <PlanCard
              key={p.id}
              plan={p}
              trialDays={trialFor(p.id) ? billing!.trialDays : undefined}
              action={
                unavailable && !current ? (
                  <WaitlistButton planId={p.id} defaultEmail={user?.email} />
                ) : (
                  <button disabled={current || busy !== null || (Boolean(user) && !billing?.configured)} onClick={() => order(p.id)}>
                    {current ? "Current plan" : user && billing && !billing.configured ? "Stripe setup pending" : busy === p.id ? "Working…" : billing?.status && !["canceled", "incomplete_expired"].includes(billing.status) ? `Change to ${p.name}` : trialFor(p.id) ? `Start ${billing!.trialDays}-day free trial` : `Order ${p.name}`}
                  </button>
                )
              }
            />
          );
        })}
      </div>

      <div className="card">
        <h3>Popular modpacks you can install in one click</h3>
        <ModpackShowcase limit={8} />
      </div>

      <div className="card">
        <h3>Included in every plan</h3>
        <ul className="checklist">
          {FEATURES.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      </div>
    </Layout>
  );
}
