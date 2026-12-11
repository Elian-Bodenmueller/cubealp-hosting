import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../AuthContext";
import { BRAND } from "../components/Layout";

function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="centered">
      <div className="card">
        <div className="brand auth-brand">
          <span className="brand-mark">▣</span> {BRAND}
        </div>
        <h1>{title}</h1>
        {children}
      </div>
    </div>
  );
}

export function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setMessage((await api.forgotPassword(email)).message);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell title="Reset your password">
      {message ? (
        <p>{message} Check your inbox (and spam folder). The link is valid for one hour.</p>
      ) : (
        <form onSubmit={onSubmit} className="auth-form">
          <p className="muted small">Enter your account's email and we'll send you a link to choose a new password.</p>
          {error && <p className="error">{error}</p>}
          <label>
            Email
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </label>
          <button type="submit" disabled={busy}>
            {busy ? "Sending…" : "Send reset link"}
          </button>
        </form>
      )}
      <p className="small">
        <Link to="/login">Back to login</Link>
      </p>
    </Shell>
  );
}

export function ResetPassword() {
  const [params] = useSearchParams();
  const token = params.get("token") || "";
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const { refresh } = useAuth();

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (password !== repeat) {
      setError("The two passwords don't match.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.resetPassword(token, password);
      await refresh();
      navigate("/dashboard");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!token) {
    return (
      <Shell title="Invalid link">
        <p>This reset link is incomplete. Request a new one.</p>
        <Link to="/forgot-password">Request a new link</Link>
      </Shell>
    );
  }

  return (
    <Shell title="Choose a new password">
      <form onSubmit={onSubmit} className="auth-form">
        {error && <p className="error">{error}</p>}
        <label>
          New password
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} required />
        </label>
        <label>
          Repeat new password
          <input type="password" value={repeat} onChange={(e) => setRepeat(e.target.value)} minLength={8} required />
        </label>
        <button type="submit" disabled={busy}>
          {busy ? "Saving…" : "Save new password"}
        </button>
      </form>
    </Shell>
  );
}
