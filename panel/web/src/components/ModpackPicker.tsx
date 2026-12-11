import { useEffect, useRef, useState } from "react";
import { packRule, type ModpackSearchResult, type ModpackVersion } from "@mc-hosting/shared";
import { api, MC_VERSIONS, type ModpackFilters, type SelectedModpack } from "../api";

function compact(n: number): string {
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}k`;
  return String(n);
}

const CATEGORY_LABELS: Record<string, string> = {
  adventure: "Adventure",
  challenging: "Challenging",
  combat: "Combat",
  "kitchen-sink": "Kitchen sink (a bit of everything)",
  lightweight: "Lightweight",
  magic: "Magic",
  multiplayer: "Multiplayer",
  optimization: "Performance / optimization",
  quests: "Quests",
  technology: "Technology",
};
const LOADER_LABELS: Record<string, string> = { fabric: "Fabric", forge: "Forge", neoforge: "NeoForge", quilt: "Quilt" };

// The pack lab (tools/pack-lab) boots most popular packs comfortably on 4 GB; untested packs get
// that as advice. Tested packs carry their own result in the rulebook (shared/src/packRules.ts).
const RECOMMENDED_MB = 4096;
const PLAN_FOR_RULE = { standard: { name: "Standard", mb: 4096 }, pro: { name: "Pro", mb: 8192 } } as const;

// Packs the lab verified, offered as one-click searches before the customer types anything.
const FEATURED = [
  { slug: "christmas-dreams", label: "🎄 Christmas Dreams" },
  { slug: "cobblemon-fabric", label: "Cobblemon" },
  { slug: "cobbleverse", label: "COBBLEVERSE" },
  { slug: "create_plus", label: "Create+" },
  { slug: "homestead", label: "Homestead" },
  { slug: "prominence-2-fabric", label: "Prominence II" },
].filter((f) => packRule("modrinth", f.slug)?.measuredMb);

// The search answer carries the lab's live result; the rulebook covers packs tested before a deploy.
function tested(p: ModpackSearchResult) {
  if (p.tested) return PLAN_FOR_RULE[p.tested.plan];
  const rule = packRule(p.source, p.slug);
  return rule?.measuredMb && !rule.unsupported ? PLAN_FOR_RULE[rule.plan || "standard"] : null;
}

const gb = (mb: number) => `${(mb / 1024).toFixed(1)} GB`;
type Source = "tested" | "modrinth" | "curseforge";

function pageUrl(p: ModpackSearchResult) {
  return p.source === "modrinth"
    ? `https://modrinth.com/modpack/${p.slug}`
    : `https://www.curseforge.com/minecraft/modpacks/${p.slug}`;
}

export default function ModpackPicker({
  selected,
  onSelect,
  planMb,
  initialQuery,
  fitsPlan,
}: {
  selected: SelectedModpack | null;
  onSelect: (pack: SelectedModpack | null) => void;
  planMb?: number;
  /** Prefilled search, e.g. the pack a pack page linked to. */
  initialQuery?: string;
  /** Only list tested packs that run on this plan (the builder shows what the chosen plan can do). */
  fitsPlan?: string;
}) {
  // Packs we verified come first; everything else on Modrinth is one click away.
  const [source, setSource] = useState<Source>("tested");
  const [meta, setMeta] = useState({ curseforge: false, loaders: [] as string[], categories: [] as string[], tested: 0 });
  const [filters, setFilters] = useState<ModpackFilters>({ sort: "popular" });
  const [query, setQuery] = useState(initialQuery || "");
  const [results, setResults] = useState<ModpackSearchResult[] | null>(null);
  const [total, setTotal] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [versions, setVersions] = useState<ModpackVersion[] | null>(null);
  const searchId = useRef(0);

  useEffect(() => {
    api
      .modpackSources()
      .then((m) => {
        setMeta({ curseforge: m.curseforge, loaders: m.loaders, categories: m.categories, tested: m.tested || 0 });
        if (!m.tested) setSource((s) => (s === "tested" ? "modrinth" : s));
      })
      .catch(() => undefined);
  }, []);

  // Debounced search; ignore answers from outdated searches.
  useEffect(() => {
    const id = ++searchId.current;
    setResults(null);
    setError(null);
    const timer = setTimeout(() => {
      api
        .searchModpacks(source, { ...filters, q: query })
        .then((r) => {
          if (id !== searchId.current) return;
          setResults(r.results);
          setTotal(r.total);
        })
        .catch((err) => id === searchId.current && setError(err.message));
    }, 300);
    return () => clearTimeout(timer);
  }, [source, query, filters]);

  async function loadMore() {
    if (!results) return;
    setLoadingMore(true);
    try {
      const r = await api.searchModpacks(source, { ...filters, q: query }, results.length);
      setResults([...results, ...r.results.filter((p) => !results.some((x) => x.slug === p.slug))]);
      setTotal(r.total);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoadingMore(false);
    }
  }

  function chooseVersion(pack: ModpackSearchResult, v: ModpackVersion) {
    const mc = filters.version && v.gameVersions.includes(filters.version) ? filters.version : v.gameVersions[0];
    onSelect({ ...pack, mcVersion: mc, versionId: v.id, versionLabel: v.versionNumber });
  }

  async function pick(pack: ModpackSearchResult) {
    if (selected?.slug === pack.slug && selected.source === pack.source) {
      onSelect(null);
      setVersions(null);
      return;
    }
    onSelect({ ...pack });
    setVersions(null);
    try {
      const { versions } = await api.modpackVersions(pack.source, pack.slug);
      setVersions(versions);
      // Default: the exact version our lab verified, else the newest one matching the filters.
      const match =
        versions.find((v) => pack.tested?.versionId && v.id === pack.tested.versionId) ||
        versions.find(
          (v) =>
            (!filters.version || v.gameVersions.includes(filters.version)) &&
            (!filters.loader || v.loaders.includes(filters.loader))
        ) || versions[0];
      if (match) chooseVersion(pack, match);
    } catch {
      setVersions([]);
    }
  }

  // On the builder, the tested tab shows only what the chosen plan can run (Pro runs everything).
  const rank: Record<string, number> = { starter: 0, standard: 1, pro: 2 };
  const fits = (p: ModpackSearchResult) => !fitsPlan || !p.tested || rank[p.tested.plan] <= (rank[fitsPlan] ?? 2);
  const visible = results && source === "tested" ? results.filter(fits) : results;
  const planName = fitsPlan ? fitsPlan[0].toUpperCase() + fitsPlan.slice(1) : "";

  const set = (key: keyof ModpackFilters, value: string) => setFilters((f) => ({ ...f, [key]: value || undefined }));
  const sameSlug = (p: ModpackSearchResult) => selected?.slug === p.slug && selected.source === p.source;

  return (
    <div className="modpack-picker">
      <div className="row-between">
        <div className="button-row">
          {meta.tested > 0 && (
            <button type="button" className={source === "tested" ? "" : "secondary"} onClick={() => setSource("tested")}>
              ✓ Tested on CubeAlp ({meta.tested})
            </button>
          )}
          <button type="button" className={source === "modrinth" ? "" : "secondary"} onClick={() => setSource("modrinth")}>
            All Modrinth packs
          </button>
          <button
            type="button"
            className={source === "curseforge" ? "" : "secondary"}
            onClick={() => setSource("curseforge")}
            disabled={!meta.curseforge}
            title={meta.curseforge ? undefined : "Coming soon"}
          >
            CurseForge{meta.curseforge ? "" : " (soon)"}
          </button>
        </div>
        <input
          className="modpack-search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={source === "tested" ? "Search tested packs, e.g. cobblemon, create, horror…" : "Search modpacks…"}
        />
      </div>
      <p className="muted small">
        {source === "tested"
          ? "Our test lab installed and started each of these packs on our servers, so they work out of the box. Want something else? Most other Modrinth packs work too - see All Modrinth packs."
          : "Any server-capable pack on Modrinth. Packs marked ✓ Tested were checked by our lab; others usually work and are fixed automatically when a known problem shows up."}
      </p>

      <div className="modpack-filters">
        <label>
          Loader
          <select value={filters.loader || ""} onChange={(e) => set("loader", e.target.value)}>
            <option value="">Any</option>
            {meta.loaders.map((l) => (
              <option key={l} value={l}>
                {LOADER_LABELS[l] || l}
              </option>
            ))}
          </select>
        </label>
        <label>
          Minecraft version
          <select value={filters.version || ""} onChange={(e) => set("version", e.target.value)}>
            <option value="">Any</option>
            {MC_VERSIONS.filter((v) => v !== "LATEST").map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
        {source !== "curseforge" && (
          <label>
            Category
            <select value={filters.category || ""} onChange={(e) => set("category", e.target.value)}>
              <option value="">Any</option>
              {meta.categories.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABELS[c] || c}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Sort by
          <select value={filters.sort || "popular"} onChange={(e) => set("sort", e.target.value)}>
            <option value="popular">Most downloaded</option>
            <option value="relevance">Best match</option>
            <option value="updated">{source === "tested" ? "Recently tested" : "Recently updated"}</option>
            {source !== "tested" && <option value="newest">Newest</option>}
          </select>
        </label>
      </div>

      {source !== "curseforge" && !query && FEATURED.length > 0 && (
        <div className="button-row modpack-featured">
          <span className="muted small">Popular picks:</span>
          {FEATURED.map((f) => (
            <button type="button" key={f.slug} className="secondary small" onClick={() => setQuery(f.label.replace(/^\W+\s*/, ""))}>
              {f.label}
            </button>
          ))}
        </div>
      )}

      {selected && (
        <div className="modpack-selected">
          <div className="row-between">
            <div>
              <strong>{selected.name}</strong>{" "}
              <a href={pageUrl(selected)} target="_blank" rel="noopener noreferrer" className="small">
                details ↗
              </a>
            </div>
            {versions === null && <span className="muted small">Loading versions…</span>}
          </div>
          {versions && versions.length > 0 && (
            <label>
              Pack version
              <select
                value={selected.versionId || ""}
                onChange={(e) => {
                  const v = versions.find((x) => x.id === e.target.value);
                  if (v) chooseVersion(selected, v);
                }}
              >
                {versions.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.versionNumber} · Minecraft {v.gameVersions[0]}
                    {v.loaders.length ? ` · ${v.loaders.map((l) => LOADER_LABELS[l] || l).join("/")}` : ""}
                    {selected.tested?.versionId === v.id ? " · ✓ tested" : ""}
                  </option>
                ))}
              </select>
            </label>
          )}
          {versions && versions.length === 0 && (
            <p className="muted small">Couldn't load versions - the newest one will be installed.</p>
          )}
          <p className="muted small">
            Installs {selected.versionLabel ? `version ${selected.versionLabel}` : "the newest version"} for Minecraft{" "}
            {selected.mcVersion}. Your friends need the same version - your server's share page shows them exactly
            which one.
          </p>
          {(() => {
            const fit = tested(selected);
            if (fit) {
              const t = selected.tested;
              const otherVersion = t?.versionId && selected.versionId && t.versionId !== selected.versionId;
              return (
                <p className={`small ${planMb !== undefined && planMb < fit.mb ? "error" : "muted"}`}>
                  ✓ Tested on CubeAlp{t ? <> (version {t.version}, Minecraft {t.mcVersion}{t.memoryMb ? `, used about ${gb(t.memoryMb)} RAM` : ""})</> : null}:
                  {" "}it installs and starts on our servers and fits the {fit.name} plan ({fit.mb / 1024} GB).
                  {otherVersion && <> You picked a different version, which we haven't checked.</>}
                  {planMb !== undefined && planMb < fit.mb && <> Your plan has {planMb / 1024} GB, so it may not start - pick {fit.name} or a lighter pack.</>}
                </p>
              );
            }
            return (
              <p className="muted small">
                We haven't tested this pack yet - most packs run well with {RECOMMENDED_MB / 1024} GB.
                {planMb !== undefined && planMb < RECOMMENDED_MB && <> Your plan has {planMb / 1024} GB, so lightweight packs work best.</>}
              </p>
            );
          })()}
        </div>
      )}

      {error && <p className="error">{error}</p>}
      {!results && !error && <p className="muted small">Loading modpacks…</p>}
      {fitsPlan && source === "tested" && visible && !query && (
        <p className="small modpack-fit-count">✓ {visible.length} tested modpacks run on {planName}{results && results.length > visible.length ? ` (${results.length - visible.length} more need a bigger plan)` : ""}.</p>
      )}

      <div className="modpack-grid">
        {visible?.map((p) => {
          const usable = !!p.mcVersion;
          return (
            <button
              type="button"
              key={`${p.source}:${p.slug}`}
              className={`modpack ${sameSlug(p) ? "active" : ""}`}
              disabled={!usable}
              onClick={() => pick(p)}
              title={usable ? p.summary : "No supported Minecraft version listed"}
            >
              {p.iconUrl ? <img src={p.iconUrl} alt="" loading="lazy" /> : <span className="modpack-noicon" />}
              <span className="modpack-text">
                <span className="modpack-name">{p.name}</span>
                <span className="modpack-summary">{p.summary}</span>
                <span className="modpack-meta">
                  ⬇ {compact(p.downloads)} · {p.mcVersion || "?"}
                  {p.loaders.length ? ` · ${p.loaders.map((l) => LOADER_LABELS[l] || l).join(", ")}` : ""}
                  {tested(p) && <> · <span className="modpack-tested">✓ Works · {tested(p)!.name}</span></>}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      {visible?.length === 0 && <p className="muted">No modpacks match these filters{fitsPlan ? " on this plan" : ""}.</p>}
      {results && results.length < total && (
        <div className="center-cta">
          <button type="button" className="secondary" onClick={loadMore} disabled={loadingMore}>
            {loadingMore ? "Loading…" : `Load more (${total - results.length} more)`}
          </button>
        </div>
      )}
    </div>
  );
}
