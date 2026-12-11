import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";

// Shown instead of "Order" when a plan has no free capacity, so we never take
// money for a slot we can't provide.
export default function WaitlistButton({ planId, defaultEmail }: { planId: string; defaultEmail?: string }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState(defaultEmail || "");
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (done) {
    return <p className="waitlist-done">✔ You're on the waitlist - we'll email you when a slot opens.</p>;
  }
  if (!open) {
    return (
      <button type="button" className="secondary" onClick={() => setOpen(true)}>
        Sold out - join waitlist
      </button>
    );
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.joinWaitlist(email, planId);
      setDone(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="waitlist-form" onSubmit={submit}>
      <input
        type="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="your@email.com"
        required
        autoFocus
      />
      <button type="submit" disabled={busy}>
        {busy ? "…" : "Notify me"}
      </button>
      {error && <p className="error">{error}</p>}
      <p className="muted small">
        We only use this to tell you when a slot is free. See our <Link to="/privacy">privacy policy</Link>.
      </p>
    </form>
  );
}
