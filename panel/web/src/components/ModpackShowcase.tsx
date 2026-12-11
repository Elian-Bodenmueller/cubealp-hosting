import { useEffect, useState } from "react";
import type { ModpackSearchResult } from "@mc-hosting/shared";
import { api } from "../api";

function compact(n: number): string {
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}k`;
  return String(n);
}

// Live list of popular packs, shown before signup/plan choice so visitors see
// exactly what they can install.
export default function ModpackShowcase({ limit = 8 }: { limit?: number }) {
  const [packs, setPacks] = useState<ModpackSearchResult[] | null>(null);

  useEffect(() => {
    api
      .popularModpacks()
      .then((r) => setPacks(r.results.slice(0, limit)))
      .catch(() => setPacks([]));
  }, [limit]);

  if (packs && packs.length === 0) return null;

  return (
    <div className="showcase">
      <div className="showcase-grid">
        {(packs || Array.from({ length: limit }, () => null)).map((p, i) =>
          p ? (
            <div key={p.slug} className="showcase-tile" title={p.summary}>
              {p.iconUrl ? <img src={p.iconUrl} alt="" loading="lazy" /> : <span className="modpack-noicon" />}
              <div className="showcase-text">
                <span className="showcase-name">{p.name}</span>
                <span className="showcase-meta">
                  ⬇ {compact(p.downloads)} · MC {p.mcVersion}
                </span>
              </div>
            </div>
          ) : (
            <div key={i} className="showcase-tile skeleton" />
          )
        )}
      </div>
      <p className="showcase-note">
        …and thousands more from Modrinth. Pick one when you create your server - it installs itself.
      </p>
    </div>
  );
}
