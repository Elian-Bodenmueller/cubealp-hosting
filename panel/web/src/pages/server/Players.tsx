import { useEffect, useState } from "react";
import { api } from "../../api";

interface NamedEntry {
  name: string;
}

async function readJsonList(serverId: string, file: string): Promise<string[]> {
  try {
    const { content } = await api.readFile(serverId, file);
    return (JSON.parse(content || "[]") as NamedEntry[]).map((e) => e.name);
  } catch {
    return [];
  }
}

// "There are 1 of a max of 20 players online: Steve"
function parseList(output: string): { online: string[]; max: number | null } {
  const m = output.match(/max of (\d+) players online:?\s*(.*)$/m);
  if (!m) return { online: [], max: null };
  const names = m[2].split(",").map((s) => s.trim()).filter(Boolean);
  return { online: names, max: Number(m[1]) };
}

const NAME_RE = /^[A-Za-z0-9_]{3,16}$/;

export default function Players({ serverId, running }: { serverId: string; running: boolean }) {
  const [online, setOnline] = useState<string[]>([]);
  const [max, setMax] = useState<number | null>(null);
  const [ops, setOps] = useState<string[]>([]);
  const [whitelist, setWhitelist] = useState<string[]>([]);
  const [banned, setBanned] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    if (running) {
      try {
        const parsed = parseList((await api.sendCommand(serverId, "list")).output);
        setOnline(parsed.online);
        setMax(parsed.max);
      } catch {
        // Server may still be booting; the lists below still load from disk.
      }
    } else {
      setOnline([]);
    }
    const [o, w, b] = await Promise.all([
      readJsonList(serverId, "ops.json"),
      readJsonList(serverId, "whitelist.json"),
      readJsonList(serverId, "banned-players.json"),
    ]);
    setOps(o);
    setWhitelist(w);
    setBanned(b);
  }

  useEffect(() => {
    load();
    const timer = setInterval(load, 10000);
    return () => clearInterval(timer);
  }, [serverId, running]);

  async function run(cmd: string, player: string) {
    setError(null);
    setMessage(null);
    if (!NAME_RE.test(player)) {
      setError("That isn't a valid Minecraft username.");
      return;
    }
    try {
      const { output } = await api.sendCommand(serverId, `${cmd} ${player}`);
      setMessage(output || "Done.");
      setTimeout(load, 500);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const List = ({ title, names, actions }: { title: string; names: string[]; actions: [string, string][] }) => (
    <div className="card">
      <h3>
        {title} <span className="muted small">({names.length})</span>
      </h3>
      {names.length === 0 ? (
        <p className="muted small">Nobody.</p>
      ) : (
        <ul className="player-list">
          {names.map((n) => (
            <li key={n}>
              <img src={`https://mc-heads.net/avatar/${n}/24`} alt="" width={24} height={24} />
              <span>{n}</span>
              <span className="button-row">
                {actions.map(([label, cmd]) => (
                  <button key={cmd} className="link" disabled={!running} onClick={() => run(cmd, n)}>
                    {label}
                  </button>
                ))}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  return (
    <>
      <div className="card">
        <h3>Manage a player</h3>
        {!running && <p className="muted small">Start the server to manage players.</p>}
        <div className="command-row">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Minecraft username" disabled={!running} />
          <button disabled={!running} onClick={() => run("whitelist add", name)}>
            Whitelist
          </button>
          <button className="secondary" disabled={!running} onClick={() => run("op", name)}>
            Op
          </button>
          <button className="danger" disabled={!running} onClick={() => run("ban", name)}>
            Ban
          </button>
        </div>
        {message && <p className="muted small">{message}</p>}
        {error && <p className="error">{error}</p>}
      </div>

      <div className="two-col">
        <List
          title={`Online${max ? ` · max ${max}` : ""}`}
          names={online}
          actions={[
            ["Kick", "kick"],
            ["Op", "op"],
          ]}
        />
        <List title="Operators" names={ops} actions={[["Deop", "deop"]]} />
        <List title="Whitelist" names={whitelist} actions={[["Remove", "whitelist remove"]]} />
        <List title="Banned" names={banned} actions={[["Unban", "pardon"]]} />
      </div>
    </>
  );
}
