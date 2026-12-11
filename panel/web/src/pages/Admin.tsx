import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { PlanDefinition } from "@mc-hosting/shared";
import { api, formatChf, type AdminOverview, type PackLab, type ScoutPost } from "../api";
import Layout, { Meter, StatusBadge } from "../components/Layout";

function gb(mb: number) {
  return `${(mb / 1024).toFixed(1)} GB`;
}

const CAUSES: Record<string, string> = {
  curseforge_only_mods: "needs CurseForge-only mods", client_mod_on_server: "client-only mod on server",
  missing_dependency: "missing dependency", out_of_memory: "out of RAM on Standard", java_version: "wrong Java version",
  mixin_crash: "mod conflict", install_failed: "install failed", world_crash: "crash after loading",
  timeout: "not ready in time", create_failed: "could not create", unknown: "unknown - read log",
  forge_installer_missing: "no Forge server installer", modrinth_metadata: "unreadable pack file",
  mods_missing: "booted without its mods", unsupported: "blocked by rulebook",
};

// Test servers of the pack lab on wulis (not customer servers, so not in "All servers").
function PackLabCard() {
  const [lab, setLab] = useState<PackLab | null>(null);
  const [error, setError] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [failuresOnly, setFailuresOnly] = useState(false);
  useEffect(() => {
    const load = () => api.packLab().then((l) => { setLab(l); setError(""); }).catch((e) => setError((e as Error).message));
    load();
    const timer = setInterval(load, 30000);
    return () => clearInterval(timer);
  }, []);
  if (error) return <div className="card"><h3>Pack lab</h3><p className="muted">{error}</p></div>;
  if (!lab) return null;
  const minutes = lab.current ? Math.round((Date.now() / 1000 - lab.current.since) / 60) : 0;
  const shown = failuresOnly ? lab.results.filter((r) => r.status !== "ok") : lab.results;
  const rows = showAll ? shown : shown.slice(0, 15);
  return (
    <div className="card">
      <h3>
        Pack lab <span className="muted small">test servers on wulis · deleted after each test · customers have RAM priority</span>
      </h3>
      <p>
        {lab.current
          ? <>Now testing <strong>{lab.current.slug}</strong> {lab.current.version} (MC {lab.current.mc}) · {lab.current.phase} · {minutes} min</>
          : <span className="muted">No test running right now.</span>}
      </p>
      <p className="muted small">
        {lab.tested} tested · {lab.ok} boot · {lab.tested - lab.ok} fail
        {Object.keys(lab.causes).length > 0 && <> · {Object.entries(lab.causes).map(([k, n]) => `${CAUSES[k] || k}: ${n}`).join(" · ")}</>}
      </p>
      {lab.results.length > 0 && (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Pack</th><th>Version</th><th>Result</th><th>Start</th><th>RAM</th><th>Repairs</th><th>Plan / cause</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.slug}@${r.version}`}>
                  <td>{r.slug}</td>
                  <td className="muted">{r.version} · {r.mc}</td>
                  <td>{r.status === "ok" ? "✔ boots" : "✖ fails"}</td>
                  <td>{r.bootSeconds ? `${Math.round(r.bootSeconds / 60)} min` : "-"}</td>
                  <td>{r.memoryMb ? gb(r.memoryMb) : "-"}</td>
                  <td>{r.repairs || 0}</td>
                  <td>{r.status === "ok" ? (r.plan === "pro" ? "Pro" : "Standard") : CAUSES[r.reason || ""] || r.detail || r.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <button className="secondary" onClick={() => setFailuresOnly(!failuresOnly)}>
        {failuresOnly ? "Show all results" : `Failures only (${lab.tested - lab.ok})`}
      </button>{" "}
      {shown.length > 15 && <button className="secondary" onClick={() => setShowAll(!showAll)}>{showAll ? "Show fewer" : `Show all ${shown.length}`}</button>}
    </div>
  );
}

function RedditCandidatesCard() {
  const [posts,setPosts]=useState<ScoutPost[]>([]);
  const [error,setError]=useState("");
  useEffect(()=>{
    let active=true;
    const load=()=>api.scoutPosts({view:"queue"}).then(result=>{if(active){setPosts(result.posts.filter(p=>p.platform==="reddit").slice(0,3));setError("");}}).catch(e=>{if(active)setError((e as Error).message);});
    load();const timer=setInterval(load,60000);
    return()=>{active=false;clearInterval(timer);};
  },[]);
  return <section className="card"><h2>Reddit posts to review</h2><p><Link to="/admin/reddit">Open the opportunity scout →</Link></p>{error?<p className="muted">{error}</p>:posts.length?<ul>{posts.map(post=><li key={post.id}><Link to={`/admin/reddit?view=all&q=${encodeURIComponent(post.id)}`}>{post.title}</Link><p className="muted small">r/{post.subreddit} · {post.status==="review"?"Draft ready":"Source, fit or community rules need checking"} · {post.score}/100</p></li>)}</ul>:<p className="muted">No unhandled Reddit candidates in the review queue. <Link to="/admin/reddit?view=all">Browse all collected posts</Link>.</p>}</section>;
}

export default function Admin() {
  const [data, setData] = useState<AdminOverview | null>(null);
  const [plans, setPlans] = useState<PlanDefinition[]>([]);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    try {
      const [overview, { plans }] = await Promise.all([api.adminOverview(), api.plans()]);
      setData(overview);
      setPlans(plans);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  useEffect(() => {
    load();
    const timer = setInterval(load, 15000);
    return () => clearInterval(timer);
  }, []);

  async function setPlan(userId: string, planId: string) {
    try {
      await api.adminSetPlan(userId, planId);
      load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  if (!data) {
    return (
      <Layout>
        <p className={error ? "error" : "muted"}>{error || "Loading…"}</p>
      </Layout>
    );
  }

  const { capacity } = data;
  const running = data.servers.filter((s) => s.status === "running").length;
  const customers = data.users.filter((u) => !u.is_admin);
  const paying = customers.filter((u) => u.plan_id !== "none").length;

  return (
    <Layout>
      <div className="page-head">
        <div>
          <h1>Admin overview</h1>
          <p className="muted">
            Refreshes every 15 seconds. · <Link to="/admin/reddit">Opportunity scout →</Link>
          </p>
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      <RedditCandidatesCard />

      <div className="stat-grid">
        <div className="card stat">
          <div className="muted small">Servers</div>
          <div className="stat-value">
            {running} <span className="muted small">running / {data.servers.length} total</span>
          </div>
        </div>
        <div className="card stat">
          <div className="muted small">Customers</div>
          <div className="stat-value">
            {paying} <span className="muted small">with a plan / {customers.length} signed up</span>
          </div>
        </div>
        <div className="card stat">
          <div className="muted small">Monthly revenue (plans)</div>
          <div className="stat-value">{formatChf(data.mrrChfCents)}</div>
        </div>
        <div className="card stat">
          <div className="muted small">Minecraft RAM committed (servers + paid, not yet created)</div>
          <div className="stat-value">
            {gb(capacity.committedMb)} <span className="muted small">/ {gb(capacity.budgetMb)} cap</span>
          </div>
        </div>
      </div>

      {data.nodes.map((n) => (
        <div className="card" key={n.id}>
          <h3>Node: {n.id}</h3>
          {n.stats ? (
            <div className="meters">
              <Meter
                label={`Minecraft: ${gb(n.allocatedMb)} in use, ${gb(n.committedMb)} committed incl. paid slots, cap ${gb(n.budgetMb)}`}
                value={n.committedMb}
                max={n.budgetMb}
              />
              <Meter
                label={`Whole machine RAM in use: ${gb(n.stats.memoryTotalMb - n.stats.memoryAvailableMb)} of ${gb(n.stats.memoryTotalMb)} (incl. everything else on it)`}
                value={n.stats.memoryTotalMb - n.stats.memoryAvailableMb}
                max={n.stats.memoryTotalMb}
              />
              <Meter label={`CPU load (1 min): ${n.stats.loadAverage[0]} on ${n.stats.cpuCores} cores`} value={n.stats.loadAverage[0]} max={n.stats.cpuCores} />
              <Meter label={`Disk: ${n.stats.diskTotalGb - n.stats.diskFreeGb} GB of ${n.stats.diskTotalGb} GB used`} value={n.stats.diskTotalGb - n.stats.diskFreeGb} max={n.stats.diskTotalGb} />
            </div>
          ) : (
            <p className="error">Node "{n.id}" is unreachable - check Tailscale and its mc-agent container.</p>
          )}
        </div>
      ))}

      <PackLabCard />

      <div className="card">
        <h3>All servers</h3>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Owner</th>
                <th>Plan</th>
                <th>Node</th>
                <th>Host RAM</th>
                <th>Status</th>
                <th>Created</th>
              </tr>
            </thead>
            <tbody>
              {data.servers.map((s) => (
                <tr key={s.id}>
                  <td>
                    <Link to={`/servers/${s.id}`}>{s.name}</Link>
                  </td>
                  <td className="muted">{s.owner_email}</td>
                  <td>{plans.find((p) => p.id === s.plan_id)?.name || s.plan_id}</td>
                  <td>{s.node_id}</td>
                  <td>{gb(s.host_memory_mb)}</td>
                  <td>
                    <StatusBadge status={s.status} />
                  </td>
                  <td className="muted">{new Date(s.created_at).toLocaleDateString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <h3>
          Waitlist <span className="muted small">({data.waitlist.length})</span>
        </h3>
        <p className="muted small">
          Available now:{" "}
          {Object.entries(data.availability)
            .map(([id, ok]) => `${plans.find((p) => p.id === id)?.name || id} ${ok ? "✔" : "sold out"}`)
            .join(" · ")}
        </p>
        {data.waitlist.length > 0 && (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Email</th>
                  <th>Wants</th>
                  <th>Since</th>
                </tr>
              </thead>
              <tbody>
                {data.waitlist.map((w) => (
                  <tr key={w.email}>
                    <td>{w.email}</td>
                    <td>{plans.find((p) => p.id === w.plan_id)?.name || "-"}</td>
                    <td className="muted">{new Date(w.created_at).toLocaleDateString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <h3>Where signups come from</h3>
        <p className="muted small">
          Tag every ad or post link with <code>?ref=name</code>, e.g. <code>cubealp.com/?ref=tiktok1</code>. Without a
          tag the referring site is used (e.g. google.com), otherwise "direct".
        </p>
        {data.sources.length > 0 ? (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Source</th>
                  <th>Signups</th>
                  <th>In trial</th>
                  <th>Paying</th>
                </tr>
              </thead>
              <tbody>
                {data.sources.map((s) => (
                  <tr key={s.ref}>
                    <td>{s.ref}</td>
                    <td>{s.signups}</td>
                    <td>{s.trialing}</td>
                    <td>{s.paying}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">No customer signups yet.</p>
        )}
      </div>

      <div className="card">
        <h3>Users</h3>
        <p className="muted small">Grant a plan manually (e.g. for friends during the pilot, or until Stripe is set up).</p>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Email</th>
                <th>Plan</th>
                <th>Servers</th>
                <th>Joined</th>
              </tr>
            </thead>
            <tbody>
              {data.users.map((u) => (
                <tr key={u.id}>
                  <td>
                    {u.email} {u.is_admin && <span className="status status-running">admin</span>}
                  </td>
                  <td>
                    <select value={u.plan_id} onChange={(e) => setPlan(u.id, e.target.value)}>
                      <option value="none">No plan</option>
                      {plans.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>{u.server_count}</td>
                  <td className="muted">{new Date(u.created_at).toLocaleDateString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Layout>
  );
}
