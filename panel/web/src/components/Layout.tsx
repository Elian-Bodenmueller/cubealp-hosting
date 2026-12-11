import { Link, NavLink, useNavigate } from "react-router-dom";
import type { ReactNode } from "react";
import { api } from "../api";
import { useAuth } from "../AuthContext";

export const BRAND = "Cubealp";

export default function Layout({ children }: { children: ReactNode }) {
  const { user, refresh } = useAuth();
  const navigate = useNavigate();

  async function logout() {
    await api.logout();
    await refresh();
    navigate("/");
  }

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">▣</span> {BRAND}
        </div>
        <nav>
          <NavLink to="/dashboard">Servers</NavLink>
          <NavLink to="/plans">Plans &amp; billing</NavLink>
          {user?.is_admin && <NavLink to="/admin">Admin overview</NavLink>}
          {user?.is_admin && <NavLink to="/admin/reddit">Opportunity scout</NavLink>}
        </nav>
        <div className="sidebar-footer">
          <div className="muted small">{user?.email}</div>
          <button className="ghost" onClick={logout}>
            Log out
          </button>
          <span className="sidebar-legal small">
            <Link to="/terms">Terms</Link> · <Link to="/privacy">Privacy</Link> · <Link to="/impressum">Impressum</Link>
          </span>
        </div>
      </aside>
      <main className="content">{children}</main>
    </div>
  );
}

export function StatusBadge({ status }: { status: string }) {
  return <span className={`status status-${status}`}>{status}</span>;
}

export function Meter({ value, max, label }: { value: number; max: number; label: string }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  const tone = pct > 90 ? "bad" : pct > 70 ? "warn" : "ok";
  return (
    <div className="meter">
      <div className="meter-head">
        <span>{label}</span>
        <span className="muted">{Math.round(pct)}%</span>
      </div>
      <div className="meter-track">
        <div className={`meter-fill ${tone}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
