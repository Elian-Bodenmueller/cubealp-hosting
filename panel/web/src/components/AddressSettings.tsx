import { useState } from "react";
import type { ServerRecord } from "@mc-hosting/shared";
import { api, type AddressResult } from "../api";

// The panel is served from the same domain the server addresses use (BASE_DOMAIN).
const BASE = window.location.hostname.replace(/^www\./, "");

export default function AddressSettings({ server, onChange }: { server: ServerRecord; onChange: (r: AddressResult) => void }) {
  const [name, setName] = useState(server.address_name || "");
  const [domain, setDomain] = useState(server.custom_domain || "");
  const [busy, setBusy] = useState<"name" | "domain" | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const slugAddress = `${server.slug}.${BASE}`;
  // An own domain points at the server's cubealp address (the chosen name works as well).
  const target = server.address_name ? `${server.address_name}.${BASE}` : slugAddress;

  async function run(kind: "name" | "domain", value: string | null) {
    setBusy(kind);
    setMessage(null);
    try {
      const r = kind === "name" ? await api.setAddressName(server.id, value) : await api.setCustomDomain(server.id, value);
      onChange(r);
      setName(r.address_name || "");
      setDomain(r.custom_domain || "");
      setMessage({ ok: true, text: `Saved. Players can now join with ${r.hostname}.` });
    } catch (err) {
      setMessage({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="card">
      <h3>Server address</h3>
      <p className="muted small">
        Your server always works at <code>{slugAddress}</code>. You can add a nicer name and your own domain - all of them
        keep working, so saved server-list entries never break.
      </p>

      <form className="button-row" onSubmit={(e) => { e.preventDefault(); void run("name", name.trim() || null); }}>
        <label>
          Your name
          <span className="button-row">
            <input value={name} onChange={(e) => setName(e.target.value.toLowerCase())} placeholder="wulissmp" maxLength={32} />
            <span className="muted">.{BASE}</span>
          </span>
        </label>
        <button type="submit" disabled={busy !== null || name.trim() === (server.address_name || "")}>
          {busy === "name" ? "Saving…" : "Save name"}
        </button>
        {server.address_name && (
          <button type="button" className="secondary" disabled={busy !== null} onClick={() => run("name", null)}>
            Remove
          </button>
        )}
      </form>

      <form className="button-row" onSubmit={(e) => { e.preventDefault(); void run("domain", domain.trim() || null); }}>
        <label>
          Your own domain
          <input value={domain} onChange={(e) => setDomain(e.target.value.toLowerCase())} placeholder="play.example.com" />
        </label>
        <button type="submit" disabled={busy !== null || domain.trim() === (server.custom_domain || "")}>
          {busy === "domain" ? "Checking DNS…" : "Verify & connect"}
        </button>
        {server.custom_domain && (
          <button type="button" className="secondary" disabled={busy !== null} onClick={() => run("domain", null)}>
            Disconnect
          </button>
        )}
      </form>
      {!server.custom_domain && (
        <p className="muted small">
          At your domain provider, add a <strong>CNAME</strong> record for the name you want (e.g. <code>play</code>) pointing
          to <code>{target}</code>. On Cloudflare, set it to <em>DNS only</em> (grey cloud). Wait a few minutes, then click
          Verify. Using your root domain (example.com) instead? Point a Minecraft SRV record <code>_minecraft._tcp</code> to{" "}
          <code>{target}</code> port 25565.
        </p>
      )}

      {message && <p className={message.ok ? "muted small" : "error"}>{message.text}</p>}
    </div>
  );
}
