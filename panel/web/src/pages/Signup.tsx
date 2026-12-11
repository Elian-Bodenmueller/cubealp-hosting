import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../AuthContext";
import { savedRef } from "../attribution";
import { BRAND } from "../components/Layout";

export default function Signup() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();
  const { refresh } = useAuth();

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api.signup(email, password, accepted, savedRef());
      await refresh();
      // The builder picks the plan from what they want to play, and pays last.
      navigate("/create");
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="centered">
      <form className="card" onSubmit={onSubmit}>
        <div className="brand auth-brand">
          <span className="brand-mark">▣</span> {BRAND}
        </div>
        <h1>Create your account</h1>
        {error && <p className="error">{error}</p>}
        <label>
          Email
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        <label>
          Password
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            minLength={8}
            required
          />
        </label>
        <label className="toggle terms-check">
          <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} required />
          <span>
            I accept the{" "}
            <Link to="/terms" target="_blank">
              terms of service
            </Link>{" "}
            and the{" "}
            <Link to="/privacy" target="_blank">
              privacy policy
            </Link>
            .
          </span>
        </label>
        <button type="submit" disabled={!accepted}>
          Create account
        </button>
        <p>
          Already have an account? <Link to="/login">Log in</Link>
        </p>
      </form>
    </div>
  );
}
