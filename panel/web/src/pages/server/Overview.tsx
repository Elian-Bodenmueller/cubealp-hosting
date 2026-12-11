import { useEffect, useState } from "react";
import type { ServerRecord } from "@mc-hosting/shared";
import { api, type JoinInfo, type ServerStats } from "../../api";
import { Meter } from "../../components/Layout";
import JoinGuide from "../../components/JoinGuide";

function uptime(startedAt: string | null): string {
  if (!startedAt) return "-";
  const secs = Math.max(0, (Date.now() - new Date(startedAt).getTime()) / 1000);
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export default function Overview({
  server,
  stats,
  onDelete,
  busy,
}: {
  server: ServerRecord;
  stats: ServerStats | null;
  onDelete: () => void;
  busy: boolean;
}) {
  const running = stats?.status === "running";
  const [join, setJoin] = useState<JoinInfo | null>(null);
  const [copied, setCopied] = useState(false);
  const [disk, setDisk] = useState<{ usedBytes: number; limitBytes: number } | null>(null);
  const shareUrl = `${location.origin}/join/${server.slug}`;

  useEffect(() => {
    api.disk(server.id).then(setDisk).catch(() => setDisk(null));
  }, [server.id]);

  // Re-check while a modpack is still installing so the exact version shows up.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const load = () =>
      api.joinInfo(server.id).then((info) => {
        setJoin(info);
        if (info.modpack && !info.modpack.installed) timer = setTimeout(load, 15000);
      }).catch(() => undefined);
    load();
    return () => clearTimeout(timer);
  }, [server.id]);

  function copyShare() {
    navigator.clipboard?.writeText(shareUrl).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }

  return (
    <>
      {stats?.status === "sleeping" && (
        <div className="card sleep-note">
          <strong>Your server is sleeping</strong>
          <p className="muted small">
            It went to sleep because nobody was online, so it doesn't use resources. It wakes up automatically when
            someone joins (takes about a minute - the first player is asked to join again), or press Start.
          </p>
        </div>
      )}
      <div className="stat-grid">
        <div className="card stat">
          <div className="muted small">Memory</div>
          <div className="stat-value">
            {running ? `${(stats!.memoryMb / 1024).toFixed(2)} GB` : "-"}
            <span className="muted small"> / {stats ? (stats.memoryLimitMb / 1024).toFixed(1) : "?"} GB</span>
          </div>
          {stats && <Meter label="" value={stats.memoryMb} max={stats.memoryLimitMb} />}
        </div>
        <div className="card stat">
          <div className="muted small">CPU</div>
          <div className="stat-value">{running ? `${stats!.cpuPercent}%` : "-"}</div>
          {stats && <Meter label="" value={stats.cpuPercent} max={100} />}
        </div>
        <div className="card stat">
          <div className="muted small">Disk</div>
          <div className="stat-value">
            {disk ? `${(disk.usedBytes / 1024 ** 3).toFixed(1)} GB` : "-"}
            <span className="muted small"> / {disk ? Math.round(disk.limitBytes / 1024 ** 3) : "?"} GB</span>
          </div>
          {disk && <Meter label="" value={disk.usedBytes} max={disk.limitBytes} />}
        </div>
        <div className="card stat">
          <div className="muted small">Uptime</div>
          <div className="stat-value">{running ? uptime(stats!.startedAt) : "Offline"}</div>
        </div>
        <div className="card stat">
          <div className="muted small">Software</div>
          <div className="stat-value">
            {server.modpack_name || server.type} <span className="muted small">{server.version}</span>
          </div>
        </div>
      </div>

      <div className="card share-card">
        <div>
          <h3>Invite your friends</h3>
          <p className="muted small">
            Send them this page - it shows the address{server.modpack_name ? ", the exact modpack version" : ""} and
            step-by-step setup guides. No account needed.
          </p>
        </div>
        <div className="button-row">
          <code className="share-link">{shareUrl}</code>
          <button type="button" onClick={copyShare}>
            {copied ? "Copied!" : "Copy link"}
          </button>
          <a className="button secondary-button" href={shareUrl} target="_blank" rel="noopener noreferrer">
            Open
          </a>
        </div>
      </div>

      {join ? <JoinGuide info={join} /> : <div className="card muted">Loading join guide…</div>}

      <div className="card danger-zone">
        <h3>Danger zone</h3>
        <p className="muted">Deleting removes the world, all files and all backups permanently.</p>
        <button className="danger" onClick={onDelete} disabled={busy}>
          Delete server
        </button>
      </div>
    </>
  );
}
