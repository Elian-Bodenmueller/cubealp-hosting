import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { packRule, type PlanDefinition } from "@mc-hosting/shared";
import { api, formatChf, MC_VERSIONS, packPayload, SOFTWARE_OPTIONS, versionLabel, type SelectedModpack } from "../api";
import { useAuth } from "../AuthContext";
import { savedRef } from "../attribution";
import { BRAND } from "../components/Layout";
import ModpackPicker from "../components/ModpackPicker";
import WaitlistButton from "../components/Waitlist";
import { LegalLinks } from "./Legal";
import "./landing.css";

// Public server builder: the visitor sets up the whole server first, and only at the very end creates
// an account and pays. The draft lives in this browser so it survives signup and the Stripe redirect;
// after payment the server is created from it automatically.
interface Draft {
  mode: "modpack" | "plain";
  name: string;
  type: string;
  version: string;
  pack: SelectedModpack | null;
  planId: string;
  at: number;
}
const DRAFT_KEY = "cubealp-draft";
const DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function loadDraft(): Draft | null {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || "null") as Draft | null;
    return d && Date.now() - d.at < DRAFT_MAX_AGE_MS ? d : null;
  } catch {
    return null;
  }
}
function saveDraft(d: Draft) {
  try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...d, at: Date.now() })); } catch { /* storage blocked */ }
}
function clearDraft() {
  try { localStorage.removeItem(DRAFT_KEY); } catch { /* storage blocked */ }
}

// The smallest plan a pack runs on: Standard, or Pro if the pack lab measured more than Standard holds.
export function packNeeds(pack: SelectedModpack | null): "standard" | "pro" {
  const plan = pack?.tested?.plan || (pack && packRule(pack.source, pack.slug)?.plan);
  return plan === "pro" ? "pro" : "standard";
}
const PLAN_RANK: Record<string, number> = { starter: 0, standard: 1, pro: 2 };
const PLAN_IDS = ["starter", "standard", "pro"];

type Step = "build" | "account" | "working" | "finishing";

export default function CreateServer() {
  const { user, refresh } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const initial = useRef(loadDraft());
  // "Choose Standard" on the landing page lands here with ?plan=standard; then a saved draft; else Standard.
  const planParam = PLAN_IDS.includes(params.get("plan") || "") ? params.get("plan")! : null;
  const startPlan = planParam || initial.current?.planId || "standard";
  const [planId, setPlanId] = useState(startPlan);
  const [mode, setMode] = useState<Draft["mode"]>(startPlan === "starter" ? "plain" : initial.current?.mode || "modpack");
  const [name, setName] = useState(initial.current?.name || "");
  const [type, setType] = useState(initial.current?.type || "PAPER");
  const [version, setVersion] = useState(initial.current?.version || MC_VERSIONS[0]);
  const [pack, setPack] = useState<SelectedModpack | null>(initial.current?.pack || null);
  const [plans, setPlans] = useState<PlanDefinition[]>([]);
  const [available, setAvailable] = useState<Record<string, boolean> | null>(null);
  const [step, setStep] = useState<Step>("build");
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [accepted, setAccepted] = useState(false);

  useEffect(() => {
    api.plans().then((r) => setPlans(r.plans)).catch(() => undefined);
    api.availability().then((r) => setAvailable(r.plans)).catch(() => undefined);
  }, []);

  // Starter can't run modpacks: choosing it switches to a plain server.
  function choosePlan(id: string) {
    setPlanId(id);
    if (id === "starter") setMode("plain");
  }

  // Suggest a name from the pack, unless the visitor typed their own.
  useEffect(() => {
    if (pack && (!name || name.endsWith(" server"))) setName(`${pack.name} server`.slice(0, 64));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pack]);

  const draft = (): Draft => ({ mode, name: name.trim(), type, version, pack, planId, at: Date.now() });
  const plan = plans.find((p) => p.id === planId);
  // A pack the lab measured above the chosen plan's RAM needs the bigger plan first.
  const needsBigger = mode === "modpack" && plan
    && (!plan.modpacksSupported || (pack !== null && PLAN_RANK[packNeeds(pack)] > PLAN_RANK[plan.id]));
  const ready = name.trim().length > 0 && (mode === "plain" || Boolean(pack)) && Boolean(plan) && !needsBigger
    && available?.[planId] !== false;
  const biggerPlan = pack ? plans.find((p) => p.id === packNeeds(pack)) : undefined;

  async function createFrom(d: Draft) {
    const { server } = await api.createServer({
      name: d.name,
      ...(d.mode === "modpack" && d.pack ? { modpack: packPayload(d.pack) } : { type: d.type, version: d.version }),
    });
    clearDraft();
    navigate(`/servers/${server.id}`);
  }

  // Back from Stripe: wait until the payment has activated the plan, then build the server.
  useEffect(() => {
    if (params.get("checkout") !== "success" || !initial.current) return;
    setStep("finishing");
    let cancelled = false;
    (async () => {
      for (let i = 0; i < 40 && !cancelled; i++) {
        const { user: fresh } = await api.me().catch(() => ({ user: null }));
        if (fresh && fresh.plan_id && fresh.plan_id !== "none") {
          try { await createFrom(initial.current!); } catch (err) { setError((err as Error).message); setStep("build"); }
          return;
        }
        await new Promise((r) => setTimeout(r, 3000));
      }
      if (!cancelled) {
        setError("Your payment went through, but activating the plan is taking longer than usual. Your server settings are saved - reload this page in a minute.");
        setStep("build");
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (params.get("checkout") === "cancelled") setError("Payment cancelled - your server settings are kept. You can continue whenever you like.");
  }, [params]);

  async function payAndCreate() {
    const d = draft();
    saveDraft(d);
    setError(null);
    setStep("working");
    try {
      // Existing customers with a fitting plan don't pay again.
      if (user && user.plan_id && user.plan_id !== "none") {
        const current = plans.find((p) => p.id === user.plan_id);
        if (d.mode === "modpack" && current && !current.modpacksSupported) {
          throw new Error(`Your ${current.name} plan can't run modpacks. Change to Standard or Pro under Plans & billing first.`);
        }
        await createFrom(d);
        return;
      }
      const { redirectUrl } = await api.checkout(d.planId, "create");
      window.location.href = redirectUrl;
    } catch (err) {
      setError((err as Error).message);
      setStep("build");
    }
  }

  async function onContinue(e: React.FormEvent) {
    e.preventDefault();
    if (!ready) return;
    if (user) return payAndCreate();
    saveDraft(draft());
    setStep("account");
  }

  async function onSignup(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api.signup(email, password, accepted, savedRef());
      await refresh();
      await payAndCreate();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="landing">
      <header className="l-nav">
        <div className="l-wrap l-nav-inner">
          <Link to="/" className="brand">
            <span className="brand-mark">▣</span> {BRAND}
          </Link>
          <div className="l-nav-cta">
            {user ? <Link to="/dashboard" className="l-login">Dashboard</Link> : <Link to="/login" className="l-login">Log in</Link>}
          </div>
        </div>
      </header>
      <section className="l-section create-page">
        <div className="l-wrap">
          <h1 className="create-title">Create your Minecraft server</h1>
          <ol className="create-steps">
            <li className={step === "build" ? "current" : "done"}>1 · Set up your server</li>
            <li className={step === "account" ? "current" : step === "build" ? "" : "done"}>2 · Account</li>
            <li className={step === "working" || step === "finishing" ? "current" : ""}>3 · Pay &amp; start</li>
          </ol>
          {error && <p className="error">{error}</p>}

          {step === "finishing" && (
            <div className="card">
              <h2>Payment received - creating your server…</h2>
              <p className="muted">This takes a few seconds. You'll land on your server's page, where the installation runs.</p>
            </div>
          )}

          {step === "build" && (
            <form className="card create-form" onSubmit={onContinue}>
              <h2>1 · Choose your plan</h2>
              <div className="create-plans">
                {plans.map((p) => {
                  const soldOut = available?.[p.id] === false;
                  return (
                    <button
                      type="button"
                      key={p.id}
                      className={`create-plan ${planId === p.id ? "active" : ""}`}
                      disabled={soldOut}
                      onClick={() => choosePlan(p.id)}
                    >
                      <span className="create-plan-head">
                        <strong>{p.name}</strong> {p.id === "standard" && <span className="create-badge">Most popular</span>}
                      </span>
                      <span className="create-plan-price">{formatChf(p.priceChfCents)} / month · {p.memoryMb / 1024} GB RAM</span>
                      <span className="small">{soldOut ? "Sold out right now" : p.modpacksSupported ? p.description : "Plain servers only (Vanilla, Paper, plugins)"}</span>
                    </button>
                  );
                })}
              </div>

              {plan && available?.[plan.id] === false && (
                <div className="create-note">
                  <p>
                    <strong>{plan.name} is sold out right now.</strong> We only sell as many servers as our machines can
                    run at the same time, so yours never waits for room. Leave your email and we'll tell you when a slot opens
                    {plans.some((p) => p.id !== plan.id && available?.[p.id] !== false) ? ", or pick another plan above" : ""}.
                  </p>
                  <WaitlistButton planId={plan.id} defaultEmail={user?.email} />
                </div>
              )}

              <h2>2 · What do you want to play?</h2>
              <div className="tabs inline-tabs">
                <button type="button" className={mode === "modpack" ? "tab active" : "tab"} onClick={() => setMode("modpack")}>
                  Modpack
                </button>
                <button type="button" className={mode === "plain" ? "tab active" : "tab"} onClick={() => setMode("plain")}>
                  Plain server
                </button>
              </div>

              {mode === "modpack" && plan && !plan.modpacksSupported && (
                <div className="create-note">
                  <p>
                    <strong>{plan.name} can't run modpacks.</strong> Modpacks load hundreds of mods; on our test lab they need
                    2.5-3.5 GB of RAM, more than {plan.name}'s {plan.memoryMb / 1024} GB. Standard runs almost every pack.
                  </p>
                  <button type="button" onClick={() => choosePlan("standard")}>Switch to Standard and see the modpacks</button>
                </div>
              )}
              {mode === "modpack" && plan?.modpacksSupported && (
                <ModpackPicker
                  selected={pack}
                  onSelect={setPack}
                  planMb={plan.memoryMb}
                  fitsPlan={plan.id}
                  initialQuery={pack ? "" : (params.get("pack") || "").slice(0, 60)}
                />
              )}
              {mode === "modpack" && pack && needsBigger && biggerPlan && plan?.modpacksSupported && (
                <div className="create-note">
                  <p><strong>{pack.name} needs {biggerPlan.name}</strong> - our test lab measured more RAM than {plan.name} has.</p>
                  <button type="button" onClick={() => choosePlan(biggerPlan.id)}>Switch to {biggerPlan.name} ({formatChf(biggerPlan.priceChfCents)}/month)</button>
                </div>
              )}
              {mode === "plain" && (
                <div className="form-grid">
                  <label>
                    Software
                    <select value={type} onChange={(e) => setType(e.target.value)}>
                      {SOFTWARE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  </label>
                  <label>
                    Minecraft version
                    <select value={version} onChange={(e) => setVersion(e.target.value)}>
                      {MC_VERSIONS.map((v) => <option key={v} value={v}>{versionLabel(v)}</option>)}
                    </select>
                  </label>
                </div>
              )}

              <h2>3 · Name your server</h2>
              <label className="create-name">
                Server name
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Our Survival World" maxLength={64} required />
              </label>

              <div className="create-summary">
                <span>
                  {mode === "modpack" ? (pack ? pack.name : "Pick a modpack") : `${SOFTWARE_OPTIONS.find((o) => o.value === type)?.label || type} ${versionLabel(version)}`}
                  {plan ? ` · ${plan.name} · ${formatChf(plan.priceChfCents)}/month` : ""}
                </span>
                <button type="submit" disabled={!ready}>Create server</button>
              </div>
              <p className="muted small">You only pay in the last step. Monthly, cancel any time.</p>
            </form>
          )}

          {step === "account" && (
            <form className="card create-form create-account" onSubmit={onSignup}>
              <h2>Almost there - create your account</h2>
              <p className="muted small">Your server ({name}{plan ? `, ${plan.name}` : ""}) is ready to go. Next comes the payment, then it installs.</p>
              <label>
                Email
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
              </label>
              <label>
                Password
                <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} required autoComplete="new-password" />
              </label>
              <label className="toggle terms-check">
                <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} required />
                <span>
                  I accept the <Link to="/terms" target="_blank">terms of service</Link> and the{" "}
                  <Link to="/privacy" target="_blank">privacy policy</Link>.
                </span>
              </label>
              <div className="create-summary">
                <button type="button" className="secondary" onClick={() => setStep("build")}>Back</button>
                <button type="submit">Continue to payment</button>
              </div>
              <p className="muted small">
                Already have an account? <Link to="/login?next=/create">Log in</Link> - your server settings stay saved.
              </p>
            </form>
          )}

          {step === "working" && (
            <div className="card">
              <h2>One moment…</h2>
              <p className="muted">Opening the secure payment page.</p>
            </div>
          )}
        </div>
      </section>
      <footer className="l-footer">
        <div className="l-wrap l-footer-inner">
          <LegalLinks />
          <span className="muted small">Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft.</span>
        </div>
      </footer>
    </div>
  );
}
