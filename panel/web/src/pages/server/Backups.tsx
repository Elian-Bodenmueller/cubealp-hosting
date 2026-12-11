import { useEffect, useState } from "react";
import { api, backupDownloadUrl, formatBytes, type Backup } from "../../api";

export default function Backups({ serverId }: { serverId: string }) {
  const [backups, setBackups] = useState<Backup[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function load() {
    try {
      setBackups((await api.listBackups(serverId)).backups);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  useEffect(() => {
    load();
  }, [serverId]);

  async function act(kind: "create" | "restore" | "delete", name?: string) {
    if (kind === "restore" && !confirm("Restore this backup? The server will stop and its current files will be replaced.")) return;
    if (kind === "delete" && !confirm("Delete this backup permanently?")) return;
    setBusy(name || kind);
    setError(null);
    setMessage(null);
    try {
      if (kind === "create") await api.createBackup(serverId);
      if (kind === "restore") await api.restoreBackup(serverId, name!);
      if (kind === "delete") await api.deleteBackup(serverId, name!);
      setMessage(kind === "create" ? "Backup created." : kind === "restore" ? "Backup restored." : "Backup deleted.");
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="card">
      <div className="row-between">
        <div>
          <h3>Backups</h3>
          <p className="muted small">The 5 most recent backups are kept; older ones are removed automatically.</p>
        </div>
        <button onClick={() => act("create")} disabled={!!busy}>
          {busy === "create" ? "Backing up…" : "Create backup"}
        </button>
      </div>
      {message && <p className="muted small">{message}</p>}
      {error && <p className="error">{error}</p>}
      {backups === null ? (
        <p className="muted">Loading…</p>
      ) : backups.length === 0 ? (
        <p className="muted">No backups yet.</p>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Created</th>
              <th>Size</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {backups.map((b) => (
              <tr key={b.name}>
                <td>{new Date(b.created).toLocaleString()}</td>
                <td className="muted">{formatBytes(b.size)}</td>
                <td className="right button-row">
                  <button className="secondary" disabled={!!busy} onClick={() => act("restore", b.name)}>
                    {busy === b.name ? "Working…" : "Restore"}
                  </button>
                  <a className="button secondary-button" href={backupDownloadUrl(serverId, b.name)} download>
                    Download
                  </a>
                  <button className="link danger-text" disabled={!!busy} onClick={() => act("delete", b.name)}>
                    Delete
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
