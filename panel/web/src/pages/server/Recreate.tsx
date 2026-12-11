import { useEffect, useState } from "react";
import type { ServerRecord } from "@mc-hosting/shared";
import { api, MC_VERSIONS, packPayload, SOFTWARE_OPTIONS, versionLabel, type SelectedModpack } from "../../api";
import ModpackPicker from "../../components/ModpackPicker";

export default function Recreate({ server, onRecreated }: { server: ServerRecord; onRecreated: (archivePath: string) => Promise<void> }) {
  const [mode, setMode] = useState<"plain" | "modpack">("modpack");
  const [pack, setPack] = useState<SelectedModpack | null>(null);
  const [type, setType] = useState("PAPER");
  const [version, setVersion] = useState(server.version);
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [planMb, setPlanMb] = useState<number | undefined>();
  useEffect(() => {
    api.plans().then(({ plans }) => setPlanMb(plans.find(p => p.id === server.plan_id)?.memoryMb))
      .catch(() => undefined);
  }, [server.plan_id]);
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (confirmation !== server.name || (mode === "modpack" && !pack)) return;
    setBusy(true); setError(null);
    try {
      const result = await api.recreateServer(server.id, {
        confirmName: confirmation,
        ...(mode === "modpack" && pack
          ? { modpack: packPayload(pack) }
          : { type, version }),
      });
      await onRecreated(result.archivePath);
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }
  return <form className="card" onSubmit={submit}>
    <h3>Recreate / change modpack</h3>
    <p>Install a different modpack or start a fresh plain server. Your server address, plan and RAM allocation stay the same.</p>
    <p>The current server will stop. Its world, mods and settings will be kept in <code>.previous-installations</code> before a fresh installation starts. Previous installations use disk space and are not automatically deleted. Contact support if you need one restored.</p>
    <fieldset disabled={busy}>
      <label>Installation <select value={mode} onChange={e => setMode(e.target.value as "plain" | "modpack")}>
        <option value="modpack">Modpack</option><option value="plain">Plain server</option>
      </select></label>
      {mode === "modpack" ? <ModpackPicker selected={pack} onSelect={setPack} planMb={planMb} /> : <div className="form-grid">
        <label>Software <select value={type} onChange={e => setType(e.target.value)}>
          {SOFTWARE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select></label>
        <label>Minecraft version <select value={version} onChange={e => setVersion(e.target.value)}>
          {[...new Set([version, ...MC_VERSIONS])].map(v => <option key={v} value={v}>{versionLabel(v)}</option>)}
        </select></label>
      </div>}
      <label>Type <strong>{server.name}</strong> to confirm <input value={confirmation} onChange={e => setConfirmation(e.target.value)} autoComplete="off" required /></label>
      {error && <p className="error">{error}</p>}
      <button type="submit" disabled={busy || confirmation !== server.name || (mode === "modpack" && !pack) || server.status === "suspended"}>
        {busy ? "Preserving files and recreating…" : "Preserve files and recreate server"}
      </button>
    </fieldset>
  </form>;
}
