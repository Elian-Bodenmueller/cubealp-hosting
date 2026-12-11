import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, type JoinInfo } from "../api";
import JoinGuide from "../components/JoinGuide";
import { BRAND } from "../components/Layout";
import { LegalLinks } from "./Legal";
import "./landing.css";

// Public page owners share with friends. Doubles as advertising for the host.
export default function JoinPage() {
  const { slug } = useParams<{ slug: string }>();
  const [info, setInfo] = useState<JoinInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!slug) return;
    api
      .publicJoin(slug)
      .then(setInfo)
      .catch(() => setError("This server doesn't exist (anymore)."));
  }, [slug]);

  return (
    <div className="landing join-page">
      <header className="l-nav">
        <div className="l-wrap l-nav-inner">
          <Link to="/" className="brand">
            <span className="brand-mark">▣</span> {BRAND}
          </Link>
          <div className="l-nav-cta">
            <Link to="/" className="button">
              Get your own server
            </Link>
          </div>
        </div>
      </header>

      <section className="hero join-hero">
        <div className="l-wrap">
          <div className="eyebrow">You're invited</div>
          <h1 className="hero-title">{info ? info.name : error ? "Server not found" : "Loading…"}</h1>
          {info && (
            <p className="hero-sub">
              {info.modpack
                ? `A ${info.modpack.name} server on Minecraft ${info.version}. Follow the steps below to join.`
                : `A Minecraft ${info.version} server. Follow the steps below to join.`}
            </p>
          )}
          {error && <p className="hero-sub">{error}</p>}
        </div>
      </section>

      {info && (
        <section className="l-section">
          <div className="l-wrap join-wrap">
            <JoinGuide info={info} />
          </div>
        </section>
      )}

      <section className="final-cta">
        <div className="l-wrap">
          <h2>Want a server like this?</h2>
          <p>Modpacks in one click, live console, backups. Ready in about two minutes.</p>
          <Link to="/" className="button big">
            See plans
          </Link>
        </div>
      </section>

      <footer className="l-footer">
        <div className="l-wrap l-footer-inner">
          <span className="brand">
            <span className="brand-mark">▣</span> {BRAND}
          </span>
          <LegalLinks />
          <span className="muted small">
            Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft.
          </span>
        </div>
      </footer>
    </div>
  );
}
