import { useEffect, useState } from "react";
import { api } from "../../api";

type Field =
  | { key: string; label: string; kind: "text"; help?: string }
  | { key: string; label: string; kind: "number"; min: number; max: number; help?: string }
  | { key: string; label: string; kind: "bool"; help?: string }
  | { key: string; label: string; kind: "select"; options: string[]; help?: string };

const FIELDS: Field[] = [
  { key: "motd", label: "Server description (MOTD)", kind: "text", help: "Shown in the server list." },
  { key: "max-players", label: "Max players", kind: "number", min: 1, max: 200 },
  { key: "gamemode", label: "Default game mode", kind: "select", options: ["survival", "creative", "adventure", "spectator"] },
  { key: "difficulty", label: "Difficulty", kind: "select", options: ["peaceful", "easy", "normal", "hard"] },
  { key: "pvp", label: "PvP", kind: "bool" },
  { key: "hardcore", label: "Hardcore", kind: "bool" },
  { key: "allow-flight", label: "Allow flight", kind: "bool", help: "Needed by some plugins/mods." },
  { key: "white-list", label: "Whitelist", kind: "bool", help: "Only whitelisted players can join (manage them in Players)." },
  { key: "spawn-protection", label: "Spawn protection radius", kind: "number", min: 0, max: 64 },
  { key: "view-distance", label: "View distance", kind: "number", min: 3, max: 16, help: "Lower = less lag." },
  { key: "simulation-distance", label: "Simulation distance", kind: "number", min: 3, max: 16 },
  { key: "allow-nether", label: "Allow Nether", kind: "bool" },
  { key: "level-seed", label: "World seed", kind: "text", help: "Only used when a new world is generated." },
];

// Managed by the platform (proxy routing, RCON for the console) - never editable here.
const LOCKED = new Set(["server-port", "online-mode", "enable-rcon", "rcon.password", "rcon.port", "server-ip"]);

function parse(text: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    if (!line || line.startsWith("#")) continue;
    const i = line.indexOf("=");
    if (i > 0) map.set(line.slice(0, i), line.slice(i + 1));
  }
  return map;
}

// Rewrites only the changed keys in place so comments/order/other keys survive.
function serialize(original: string, values: Map<string, string>): string {
  const seen = new Set<string>();
  const lines = original.split(/\r?\n/).map((line) => {
    const i = line.indexOf("=");
    if (line.startsWith("#") || i <= 0) return line;
    const key = line.slice(0, i);
    if (LOCKED.has(key) || !values.has(key)) return line;
    seen.add(key);
    return `${key}=${values.get(key)}`;
  });
  for (const [key, value] of values) {
    if (!seen.has(key) && !LOCKED.has(key)) lines.push(`${key}=${value}`);
  }
  return lines.join("\n");
}

export default function Settings({
  serverId,
  running,
  onRestart,
}: {
  serverId: string;
  running: boolean;
  onRestart: () => void;
}) {
  const [original, setOriginal] = useState<string | null>(null);
  const [values, setValues] = useState<Map<string, string>>(new Map());
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .readFile(serverId, "server.properties")
      .then(({ content }) => {
        setOriginal(content);
        setValues(parse(content));
      })
      .catch((err) => setError(err.message));
  }, [serverId]);

  function set(key: string, value: string) {
    setValues((prev) => new Map(prev).set(key, value));
    setSaved(false);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (original === null) return;
    setError(null);
    try {
      const content = serialize(original, values);
      await api.writeFile(serverId, "server.properties", content);
      setOriginal(content);
      setSaved(true);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  if (original === null) {
    return <div className="card">{error ? <p className="error">{error}</p> : <p className="muted">Loading…</p>}</div>;
  }

  return (
    <form className="card" onSubmit={save}>
      <div className="settings-grid">
        {FIELDS.map((f) => {
          const value = values.get(f.key) ?? "";
          return (
            <label key={f.key} className={f.kind === "bool" ? "toggle" : undefined}>
              {f.kind === "bool" ? (
                <>
                  <input type="checkbox" checked={value === "true"} onChange={(e) => set(f.key, String(e.target.checked))} />
                  <span>{f.label}</span>
                </>
              ) : (
                <>
                  {f.label}
                  {f.kind === "select" ? (
                    <select value={value} onChange={(e) => set(f.key, e.target.value)}>
                      {f.options.map((o) => (
                        <option key={o}>{o}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type={f.kind === "number" ? "number" : "text"}
                      min={f.kind === "number" ? f.min : undefined}
                      max={f.kind === "number" ? f.max : undefined}
                      value={value}
                      onChange={(e) => set(f.key, e.target.value)}
                    />
                  )}
                </>
              )}
              {f.help && <span className="muted small">{f.help}</span>}
            </label>
          );
        })}
      </div>
      {error && <p className="error">{error}</p>}
      <div className="row-between">
        <span className="muted small">{saved ? "Saved. Restart the server to apply." : "Changes apply after a restart."}</span>
        <div className="button-row">
          {saved && running && (
            <button type="button" className="secondary" onClick={onRestart}>
              Restart now
            </button>
          )}
          <button type="submit">Save settings</button>
        </div>
      </div>
    </form>
  );
}
