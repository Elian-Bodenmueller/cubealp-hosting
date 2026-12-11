import { useEffect, useRef, useState } from "react";
import { api, logsSocketUrl } from "../../api";

const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;

export default function Console({ serverId, running }: { serverId: string; running: boolean }) {
  const [lines, setLines] = useState<string[]>([]);
  const [command, setCommand] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);

  useEffect(() => {
    setLines([]);
    const ws = new WebSocket(logsSocketUrl(serverId));
    let partial = "";
    ws.onmessage = (event) => {
      const text = partial + String(event.data).replace(ANSI, "");
      const parts = text.split(/\r?\n/);
      partial = parts.pop() || "";
      if (parts.length) setLines((prev) => [...prev, ...parts].slice(-1000));
    };
    return () => ws.close();
  }, [serverId, running]);

  useEffect(() => {
    const box = boxRef.current;
    if (box && stickToBottom.current) box.scrollTop = box.scrollHeight;
  }, [lines]);

  function onScroll() {
    const box = boxRef.current;
    if (box) stickToBottom.current = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  }

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const cmd = command.trim().replace(/^\//, "");
    if (!cmd) return;
    setError(null);
    try {
      const { output } = await api.sendCommand(serverId, cmd);
      setLines((prev) => [...prev, `> ${cmd}`, ...(output ? output.split("\n") : [])].slice(-1000));
      setHistory((h) => [cmd, ...h.filter((c) => c !== cmd)].slice(0, 20));
      setCommand("");
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="card">
      <div className="console" ref={boxRef} onScroll={onScroll}>
        {lines.length === 0 && <div className="muted">{running ? "Waiting for output…" : "Server is offline."}</div>}
        {lines.map((line, i) => (
          <div key={i} className={/WARN|ERROR|Exception/.test(line) ? "log-warn" : undefined}>
            {line}
          </div>
        ))}
      </div>
      {error && <p className="error">{error}</p>}
      <form onSubmit={send} className="command-row">
        <input
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          placeholder={running ? "Type a command, e.g. say Hello" : "Start the server to send commands"}
          disabled={!running}
          list="command-history"
        />
        <datalist id="command-history">
          {history.map((h) => (
            <option key={h} value={h} />
          ))}
        </datalist>
        <button type="submit" disabled={!running}>
          Send
        </button>
      </form>
    </div>
  );
}
