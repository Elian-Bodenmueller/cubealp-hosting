import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../AuthContext";
import { BRAND } from "../components/Layout";

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { refresh } = useAuth();

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api.login(email, password);
      await refresh();
      // Only our own builder page as a return target (no open redirects).
      navigate(params.get("next") === "/create" ? "/create" : "/dashboard");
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
        <h1>Log in</h1>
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
            required
          />
        </label>
        <button type="submit">Log in</button>
        <p className="small">
          <Link to="/forgot-password">Forgot your password?</Link>
        </p>
        <p>
          No account? <Link to="/signup">Sign up</Link>
        </p>
      </form>
    </div>
  );
}
