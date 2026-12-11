import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import type { ServerRecord } from "@mc-hosting/shared";
import { api, type ServerStats } from "../api";
import Layout, { StatusBadge } from "../components/Layout";
import Overview from "./server/Overview";
import Console from "./server/Console";
import Files from "./server/Files";
import Settings from "./server/Settings";
import Players from "./server/Players";
import Backups from "./server/Backups";
import Recreate from "./server/Recreate";
import AddressSettings from "../components/AddressSettings";

const TABS = ["Overview", "Console", "Files", "Settings", "Players", "Backups", "Recreate"] as const;
type Tab = (typeof TABS)[number];

export default function ServerDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [server, setServer] = useState<ServerRecord | null>(null);
  const [stats, setStats] = useState<ServerStats | null>(null);
  const [tab, setTab] = useState<Tab>("Overview");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const refreshStats = useCallback(async () => {
    if (!id) return;
    try {
      setStats(await api.stats(id));
    } catch {
      setStats(null);
    }
  }, [id]);

  useEffect(() => {
    if (!id) return;
    api
      .getServer(id)
      .then((r) => setServer(r.server))
      .catch((err) => setError(err.message));
    refreshStats();
    const timer = setInterval(refreshStats, 5000);
    return () => clearInterval(timer);
  }, [id, refreshStats]);

  if (!server || !id) {
    return (
      <Layout>
        <p className={error ? "error" : "muted"}>{error || "Loading…"}</p>
      </Layout>
    );
  }

  const liveStatus = stats?.status || server.status;
  const running = liveStatus === "running";

  async function action(kind: "start" | "stop" | "restart" | "delete") {
    if (kind === "delete" && !confirm(`Delete "${server!.name}" and all its files and backups? This can't be undone.`)) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (kind === "start") await api.startServer(id!);
      if (kind === "stop") await api.stopServer(id!);
      if (kind === "restart") await api.restartServer(id!);
      if (kind === "delete") {
        await api.deleteServer(id!);
        navigate("/dashboard");
        return;
      }
      await refreshStats();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function copyAddress() {
    navigator.clipboard?.writeText(server!.hostname).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }

  return (
    <Layout>
      <Link to="/dashboard" className="muted small">
        ← All servers
      </Link>
      <div className="page-head">
        <div>
          <h1>
            {server.name} <StatusBadge status={liveStatus} />
          </h1>
          <button className="address-button" onClick={copyAddress} title="Copy address">
            <code>{server.hostname}</code> <span className="muted small">{copied ? "copied!" : "copy"}</span>
          </button>
        </div>
        <div className="button-row">
          <button onClick={() => action("start")} disabled={busy || running || ["suspended", "starting", "provisioning", "stopping"].includes(liveStatus)}>
            Start
          </button>
          <button className="secondary" onClick={() => action("restart")} disabled={busy || !running}>
            Restart
          </button>
          <button className="secondary" onClick={() => action("stop")} disabled={busy || !running}>
            Stop
          </button>
        </div>
      </div>

      {error && <p className="error">{error}</p>}
      {notice && <p>{notice}</p>}
      {liveStatus === "suspended" && <p className="error">This server is suspended for billing. <Link to="/plans">Manage subscription</Link> to restore service.</p>}

      <div className="tabs">
        {TABS.map((t) => (
          <button key={t} className={t === tab ? "tab active" : "tab"} onClick={() => setTab(t)}>
            {t}
          </button>
        ))}
      </div>

      {tab === "Overview" && <Overview server={server} stats={stats} onDelete={() => action("delete")} busy={busy} />}
      {tab === "Console" && <Console serverId={id} running={running} />}
      {tab === "Files" && <Files serverId={id} />}
      {tab === "Settings" && (
        <>
          <AddressSettings server={server} onChange={(r) => setServer({ ...server, ...r })} />
          <Settings serverId={id} running={running} onRestart={() => action("restart")} />
        </>
      )}
      {tab === "Players" && <Players serverId={id} running={running} />}
      {tab === "Backups" && <Backups serverId={id} />}
      {tab === "Recreate" && <Recreate server={server} onRecreated={async archivePath => {
        setNotice(`Fresh installation started. Previous files are preserved in ${archivePath}.`);
        setServer((await api.getServer(id)).server);
        await refreshStats();
        setTab("Overview");
      }} />}
    </Layout>
  );
}
