import { Link } from "react-router-dom";
import { DRAFTS, LEGAL } from "../legal/content";
import { BRAND } from "../components/Layout";
import "./landing.css";

export function LegalLinks() {
  return (
    <nav className="legal-links">
      <Link to="/impressum">Impressum</Link>
      <Link to="/terms">Terms</Link>
      <Link to="/privacy">Privacy</Link>
    </nav>
  );
}

export default function Legal({ page }: { page: keyof typeof LEGAL }) {
  const doc = LEGAL[page];
  const preview = !doc.body && new URLSearchParams(window.location.search).has("draft");
  return (
    <div className="landing">
      <header className="l-nav">
        <div className="l-wrap l-nav-inner">
          <Link to="/" className="brand">
            <span className="brand-mark">▣</span> {BRAND}
          </Link>
        </div>
      </header>
      <section className="l-section">
        <div className="l-wrap legal-wrap">
          <div className="card legal-doc">
            <h1>{doc.title}</h1>
            {preview && <p className="error">Draft preview - not published. Replace every [[PLACEHOLDER]] first.</p>}
            {doc.body ?? (preview ? DRAFTS[page] : <p>This document is being prepared and will be published here before {BRAND} accepts paying customers.</p>)}
          </div>
        </div>
      </section>
      <footer className="l-footer">
        <div className="l-wrap l-footer-inner">
          <LegalLinks />
          <span className="muted small">
            Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft.
          </span>
        </div>
      </footer>
    </div>
  );
}
