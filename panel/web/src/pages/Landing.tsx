import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { PlanDefinition } from "@mc-hosting/shared";
import { TRIAL_DAYS, TRIAL_PLAN_ID } from "@mc-hosting/shared";
import { api, formatChf } from "../api";
import { useAuth } from "../AuthContext";
import { BRAND } from "../components/Layout";
import { LegalLinks } from "./Legal";
import PlanCard from "../components/PlanCard";
import WaitlistButton from "../components/Waitlist";
import ModpackShowcase from "../components/ModpackShowcase";
import "./landing.css";

// Keep every claim here literally true - see README "Marketing claims".
const TAGLINE = "Run from Switzerland · prices in CHF";

const FEATURES = [
  {
    icon: "📦",
    title: "One-click modpacks",
    text: "Browse thousands of Modrinth modpacks like Cobblemon and install one with a single click - loader, mods and configs included.",
  },
  {
    icon: "🔗",
    title: "Share page for friends",
    text: "Send your friends one link: it shows the address, the exact modpack version to install and step-by-step guides.",
  },
  {
    icon: "⚡",
    title: "Online in about two minutes",
    text: "Pick a name and a version - we set up the server, the world and the address for you.",
  },
  {
    icon: "▤",
    title: "Live console",
    text: "Watch your server's log in real time and run commands straight from the browser.",
  },
  {
    icon: "🗂",
    title: "File manager",
    text: "Browse and edit every config file without FTP or extra software.",
  },
  {
    icon: "⟲",
    title: "One-click backups",
    text: "Save your world before a big change and roll back in one click if something goes wrong.",
  },
  {
    icon: "🌐",
    title: "Your own address",
    text: "Friends join with a clean address - no IP, no port number to remember.",
  },
  {
    icon: "👥",
    title: "Player management",
    text: "Whitelist, op, kick and ban players from a simple list - no commands needed.",
  },
];

const SOFTWARE = ["Paper", "Vanilla", "Fabric", "Forge"];

const FAQ = [
  {
    q: "How do my friends join?",
    a: "Every server gets its own address like survival-ab12.example. Paste it into Minecraft under Multiplayer → Add Server. No port needed.",
  },
  {
    q: "Which Minecraft versions can I run?",
    a: "Java Edition from 1.8.8 up to 1.21, on Paper (plugins), Vanilla, Fabric or Forge. You choose when you create the server.",
  },
  {
    q: "Can I run modpacks?",
    a: "Yes. Pick \"Modpack\" when you create a server, search Modrinth and click install. Your server's share page then tells your friends exactly which pack version to install. Bigger packs need the Standard or Pro plan.",
  },
  {
    q: "Which plan do I need?",
    a: "Starter is plenty for a few friends on vanilla or Paper. Take Standard for 5-15 players or a handful of plugins. Pro is for modded servers and bigger groups.",
  },
  {
    q: "What if I break something?",
    a: "Create a backup before you experiment. If a change goes wrong, restore it from the Backups tab and your world is back exactly as it was.",
  },
  {
    q: "Can I cancel?",
    a: "Plans are monthly. Cancel whenever you like and you won't be charged for the next month.",
  },
];

function ServerListMock() {
  return (
    <div className="mc-list" aria-hidden>
      <div className="mc-row">
        <div className="mc-icon">▣</div>
        <div className="mc-text">
          <div className="mc-name">Our Survival World</div>
          <div className="mc-motd">Welcome back! Season 3 is live</div>
        </div>
        <div className="mc-side">
          <div className="mc-players">7/20</div>
          <div className="mc-ping">
            <i /> <i /> <i /> <i /> <i />
          </div>
        </div>
      </div>
    </div>
  );
}

function PanelMock() {
  return (
    <div className="panel-mock" aria-hidden>
      <div className="pm-top">
        <span className="pm-dot" />
        <span className="pm-dot" />
        <span className="pm-dot" />
      </div>
      <div className="pm-body">
        <div className="pm-head">
          <strong>Our Survival World</strong>
          <span className="status status-running">running</span>
        </div>
        <div className="pm-stats">
          <div>
            <span className="muted small">Memory</span>
            <b>2.1 GB</b>
            <div className="meter-track">
              <div className="meter-fill ok" style={{ width: "52%" }} />
            </div>
          </div>
          <div>
            <span className="muted small">CPU</span>
            <b>18%</b>
            <div className="meter-track">
              <div className="meter-fill ok" style={{ width: "18%" }} />
            </div>
          </div>
        </div>
        <div className="pm-console">
          <div>[12:04:11] Done (21.4s)! For help, type "help"</div>
          <div>[12:05:02] Steve joined the game</div>
          <div>[12:05:40] Alex joined the game</div>
          <div className="pm-cmd">&gt; say Welcome to season 3!</div>
        </div>
      </div>
    </div>
  );
}

export default function Landing() {
  const { user } = useAuth();
  const [plans, setPlans] = useState<PlanDefinition[]>([]);
  const [open, setOpen] = useState<number | null>(0);

  const [available, setAvailable] = useState<Record<string, boolean> | null>(null);

  useEffect(() => {
    api.plans().then((r) => setPlans(r.plans)).catch(() => undefined);
    api.availability().then((r) => setAvailable(r.plans)).catch(() => undefined);
  }, []);

  // New visitors build their server first and pay at the end (/create).
  const cta = user ? { to: "/dashboard", label: "Go to your servers" } : { to: "/create", label: "Create your server" };

  return (
    <div className="landing">
      <header className="l-nav">
        <div className="l-wrap l-nav-inner">
          <Link to="/" className="brand">
            <span className="brand-mark">▣</span> {BRAND}
          </Link>
          <nav className="l-links">
            <a href="#features">Features</a>
            <a href="#modpacks">Modpacks</a>
            <a href="#plans">Plans</a>
            <a href="#faq">FAQ</a>
          </nav>
          <div className="l-nav-cta">
            {!user && (
              <Link to="/login" className="l-login">
                Log in
              </Link>
            )}
            <Link to={cta.to} className="button">
              {user ? "Dashboard" : "Get started"}
            </Link>
          </div>
        </div>
      </header>

      <section className="hero">
        <div className="cloud cloud-1" aria-hidden />
        <div className="cloud cloud-2" aria-hidden />
        <div className="cloud cloud-3" aria-hidden />
        <div className="l-wrap hero-grid">
          <div className="hero-copy">
            <div className="eyebrow">Minecraft Java server hosting</div>
            <h1 className="hero-title">
              Your Minecraft server,
              <br />
              <span className="accent">online in two minutes.</span>
            </h1>
            <p className="hero-sub">
              Plain or modded: install a modpack in one click, send your friends a link that sets them up, play. Live
              console, file manager and backups in a panel that's actually easy to use.
            </p>
            <div className="hero-ctas">
              <Link to={cta.to} className="button big">
                {cta.label}
              </Link>
              <a href="#plans" className="button big secondary-link">
                See plans
              </a>
            </div>
            <p className="muted small hero-note">
              {TRIAL_DAYS > 0 ? `${TRIAL_DAYS} days free, then from ` : "Set up first, pay at the end · from "}
              {plans.length ? formatChf(Math.min(...plans.map((p) => p.priceChfCents))) : "CHF 6.00"} / month · modpacks from Standard ·{" "}
              {TAGLINE}
            </p>
          </div>
          <div className="hero-visual">
            <ServerListMock />
            <PanelMock />
          </div>
        </div>
      </section>

      <section className="software">
        <div className="l-wrap software-inner">
          <span className="muted small">Runs</span>
          {SOFTWARE.map((s) => (
            <span key={s} className="chip">
              {s}
            </span>
          ))}
          <span className="muted small">· Java Edition 1.8.8 - 1.21</span>
        </div>
      </section>

      <section id="features" className="l-section">
        <div className="l-wrap">
          <h2 className="section-title">Everything you need, nothing you don't</h2>
          <p className="section-sub muted">The tools you'd expect from the big hosts, without the clutter.</p>
          <div className="feature-grid">
            {FEATURES.map((f) => (
              <div key={f.title} className="feature">
                <div className="feature-icon">{f.icon}</div>
                <h3>{f.title}</h3>
                <p className="muted">{f.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="l-section alt">
        <div className="l-wrap">
          <h2 className="section-title">Three steps to playing</h2>
          <div className="steps-grid">
            {[
              ["Choose a plan", "Pick how much power you need. You can upgrade later."],
              ["Create your server", "Name it, choose Paper, Vanilla, Fabric or Forge and a version."],
              ["Share the address", "Send your friends the address and start playing."],
            ].map(([title, text], i) => (
              <div key={title} className="step">
                <div className="step-num">{i + 1}</div>
                <h3>{title}</h3>
                <p className="muted">{text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="modpacks" className="l-section alt">
        <div className="l-wrap">
          <h2 className="section-title">Popular modpacks, one click away</h2>
          <ModpackShowcase limit={8} />
          <div className="center-cta">
            <a href="#plans" className="button big">
              Pick a plan and start one
            </a>
            <p className="muted small">
              <a href="/modpack-hosting/">Guides for Cobblemon, Pixelmon, Create and more →</a>
            </p>
          </div>
        </div>
      </section>

      <section id="plans" className="l-section">
        <div className="l-wrap">
          <h2 className="section-title">Simple monthly plans</h2>
          <p className="section-sub muted">Every feature in every plan. Prices in Swiss francs.</p>
          <div className="plan-grid">
            {plans.map((p) => (
              <PlanCard
                key={p.id}
                plan={p}
                trialDays={TRIAL_DAYS > 0 && p.id === TRIAL_PLAN_ID && available?.[p.id] !== false ? TRIAL_DAYS : undefined}
                action={
                  available && available[p.id] === false ? (
                    <WaitlistButton planId={p.id} defaultEmail={user?.email} />
                  ) : (
                    <Link to={user ? "/plans" : `/create?plan=${p.id}`} className="button">
                      {TRIAL_DAYS > 0 && p.id === TRIAL_PLAN_ID ? `Try ${TRIAL_DAYS} days free` : `Choose ${p.name}`}
                    </Link>
                  )
                }
              />
            ))}
          </div>
        </div>
      </section>

      <section id="faq" className="l-section alt">
        <div className="l-wrap faq-wrap">
          <h2 className="section-title">Questions</h2>
          {FAQ.map((item, i) => (
            <div key={item.q} className={`faq-item ${open === i ? "open" : ""}`}>
              <button className="faq-q" onClick={() => setOpen(open === i ? null : i)} aria-expanded={open === i}>
                {item.q}
                <span className="faq-icon">{open === i ? "−" : "+"}</span>
              </button>
              {open === i && <p className="faq-a muted">{item.a}</p>}
            </div>
          ))}
        </div>
      </section>

      <section className="final-cta">
        <div className="l-wrap">
          <h2>Ready when you are.</h2>
          <p className="muted">Your world is two minutes away.</p>
          <Link to={cta.to} className="button big">
            {cta.label}
          </Link>
        </div>
      </section>

      <footer className="l-footer">
        <div className="l-wrap l-footer-inner">
          <span className="brand">
            <span className="brand-mark">▣</span> {BRAND}
          </span>
          <a href="/modpack-hosting/">Modpack hosting</a>
          <LegalLinks />
          <span className="muted small">
            Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft.
          </span>
        </div>
      </footer>
    </div>
  );
}
