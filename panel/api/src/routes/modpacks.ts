import type { FastifyInstance } from "fastify";
import type { ModpackSearchResult, ModpackSource, ModpackVersion, TestedPack } from "@mc-hosting/shared";
import { MC_VERSION_RE, PACK_RULES, packRule } from "@mc-hosting/shared";
import { bridge } from "./reddit";

const CF_API_KEY = process.env.CF_API_KEY || "";
const USER_AGENT = "cubealp-panel/0.2 (support@cubealp.com)";
const CF_MINECRAFT_GAME_ID = 432;
const CF_MODPACK_CLASS_ID = 4471;
const PAGE_SIZE = 24;

export const LOADERS = ["fabric", "forge", "neoforge", "quilt"] as const;
// Modrinth's modpack categories (also used as our filter list).
export const CATEGORIES = [
  "adventure", "challenging", "combat", "kitchen-sink", "lightweight",
  "magic", "multiplayer", "optimization", "quests", "technology",
] as const;
const SORTS = { popular: "downloads", relevance: "relevance", newest: "newest", updated: "updated" } as const;
type Sort = keyof typeof SORTS;

// CurseForge mod loader ids <-> names.
const CF_LOADER_IDS: Record<string, number> = { forge: 1, fabric: 4, quilt: 5, neoforge: 6 };
const CF_LOADER_NAMES: Record<number, string> = { 1: "forge", 4: "fabric", 5: "quilt", 6: "neoforge" };
const CF_SORT: Record<Sort, string> = { popular: "2", relevance: "1", newest: "11", updated: "3" };

function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

// Release versions only (no snapshots), newest last.
function releases(versions: string[]): string[] {
  return versions.filter((v) => MC_VERSION_RE.test(v)).sort(compareVersions);
}

function pickVersion(versions: string[], wanted?: string): string | null {
  const list = releases(versions);
  if (wanted && list.includes(wanted)) return wanted;
  return list.pop() || null;
}

export interface SearchOptions {
  query?: string;
  loader?: string;
  gameVersion?: string;
  category?: string;
  sort?: Sort;
  offset?: number;
}

// ---- Tested catalog: packs the pack lab (tools/pack-lab) installed and started on our servers ----
// Built from the lab's live results via the home bridge, falling back to the rulebook when the
// bridge is unreachable, plus Modrinth's title/icon/downloads. Refreshed every 10 minutes.
interface LabRow { slug: string; status: string; version: string; versionId?: string; mc: string; loaders?: string[];
  memoryMb?: number; plan?: string; testedAt: string }
interface CatalogEntry extends ModpackSearchResult { tested: TestedPack; categories: string[]; words: string[]; text: string }

const CATALOG_TTL_MS = 10 * 60 * 1000;
let catalog: { at: number; entries: CatalogEntry[] } | null = null;
let catalogLoading: Promise<CatalogEntry[]> | null = null;

async function testedPacks(): Promise<Map<string, TestedPack & { loaders: string[] }>> {
  const out = new Map<string, TestedPack & { loaders: string[] }>();
  try {
    const lab = (await bridge("/packlab")) as { results: LabRow[] };
    const seen = new Set<string>();
    // Newest first: a pack's latest result decides, so a version that broke drops out.
    for (const r of lab.results) {
      if (seen.has(r.slug)) continue;
      seen.add(r.slug);
      if (r.status !== "ok" || packRule("modrinth", r.slug)?.unsupported) continue;
      out.set(r.slug, { plan: r.plan === "pro" ? "pro" : "standard", memoryMb: r.memoryMb || 0, version: r.version,
        versionId: r.versionId, mcVersion: r.mc, testedAt: r.testedAt, loaders: r.loaders || [] });
    }
  } catch {
    for (const [slug, rule] of Object.entries(PACK_RULES)) {
      const m = rule.verified?.match(/^(.*) \/ MC (\S+) on (\S+)$/);
      if (!rule.measuredMb || rule.unsupported || !m) continue;
      out.set(slug, { plan: rule.plan || "standard", memoryMb: rule.measuredMb, version: m[1], mcVersion: m[2], testedAt: m[3], loaders: [] });
    }
  }
  return out;
}

async function buildCatalog(): Promise<CatalogEntry[]> {
  const tested = await testedPacks();
  const slugs = [...tested.keys()];
  const entries: CatalogEntry[] = [];
  for (let i = 0; i < slugs.length; i += 100) {
    const ids = JSON.stringify(slugs.slice(i, i + 100));
    const res = await fetch(`https://api.modrinth.com/v2/projects?ids=${encodeURIComponent(ids)}`, { headers: { "User-Agent": USER_AGENT } });
    if (!res.ok) throw new Error(`Modrinth projects failed (${res.status})`);
    for (const p of (await res.json()) as any[]) {
      const t = tested.get(p.slug);
      if (!t) continue;
      const { loaders, ...info } = t;
      const text = `${p.title} ${p.slug.replace(/[-_]/g, " ")} ${p.description || ""} ${(p.categories || []).join(" ")}`.toLowerCase();
      entries.push({
        source: "modrinth", slug: p.slug, name: p.title, summary: p.description || "", iconUrl: p.icon_url || null,
        downloads: p.downloads || 0, mcVersion: t.mcVersion,
        loaders: loaders.length ? loaders : (p.loaders || []).filter((l: string) => (LOADERS as readonly string[]).includes(l)),
        tested: info, categories: p.categories || [], words: text.split(/[^a-z0-9]+/).filter(Boolean), text,
      });
    }
  }
  return entries;
}

async function testedCatalog(): Promise<CatalogEntry[]> {
  if (catalog && Date.now() - catalog.at < CATALOG_TTL_MS) return catalog.entries;
  catalogLoading ??= buildCatalog()
    .then((entries) => { catalog = { at: Date.now(), entries }; return entries; })
    .catch((err) => { if (catalog) return catalog.entries; throw err; }) // keep serving the last good one
    .finally(() => { catalogLoading = null; });
  return catalogLoading;
}

// One edit apart ("cobblemom" ~ "cobblemon"): forgiving for typos without a search service.
function nearlyEqual(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

function tokenScore(e: CatalogEntry, token: string): number {
  const title = e.name.toLowerCase();
  if (title === token || e.slug === token) return 10;
  if (title.split(/[^a-z0-9]+/).some((w) => w.startsWith(token))) return 5;
  if (title.includes(token) || e.slug.includes(token)) return 4;
  if (e.words.some((w) => w.startsWith(token))) return 2;
  if (e.text.includes(token)) return 1;
  if (token.length >= 5 && e.words.some((w) => nearlyEqual(w, token))) return 1;
  return 0;
}

// Words players search with that pack pages rarely use.
const SYNONYMS: Record<string, string[]> = {
  xmas: ["christmas", "holiday", "winter"], christmas: ["xmas", "holiday"], pokemon: ["cobblemon", "pixelmon"],
  tech: ["technology", "create", "industrial"], scary: ["horror"], horror: ["scary"], skyblock: ["oneblock", "skyblock"],
  rpg: ["adventure", "quests"], magic: ["magic", "spells"], lightweight: ["lightweight", "performance", "optimization"],
  vanilla: ["vanilla", "fabulously", "optimized"], guns: ["guns", "tacz", "weapons"],
};
const scoreWithSynonyms = (e: CatalogEntry, token: string) =>
  Math.max(tokenScore(e, token), ...(SYNONYMS[token] || []).map((s) => tokenScore(e, s) && 1));

export function searchTested(entries: CatalogEntry[], opts: SearchOptions): ModpackSearchResult[] {
  const tokens = (opts.query || "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const scored = entries
    .filter((e) => (!opts.loader || e.loaders.includes(opts.loader))
      && (!opts.gameVersion || e.tested.mcVersion === opts.gameVersion)
      && (!opts.category || e.categories.includes(opts.category)))
    .map((e) => {
      const per = tokens.map((t) => scoreWithSynonyms(e, t));
      return { e, score: per.every((s) => s > 0) ? per.reduce((a, b) => a + b, 0) : -1 };
    })
    .filter((x) => x.score >= 0);
  const byDownloads = (a: { e: CatalogEntry }, b: { e: CatalogEntry }) => b.e.downloads - a.e.downloads;
  scored.sort(tokens.length && opts.sort !== "popular" ? (a, b) => b.score - a.score || byDownloads(a, b) : byDownloads);
  if (opts.sort === "updated" || opts.sort === "newest") scored.sort((a, b) => b.e.tested.testedAt.localeCompare(a.e.tested.testedAt));
  return scored.map(({ e }) => {
    const { categories, words, text, ...result } = e;
    return result;
  });
}

export async function searchModrinth(query: string, opts: SearchOptions = {}): Promise<ModpackSearchResult[]> {
  return (await searchModrinthPage({ ...opts, query })).results;
}

export async function searchModrinthPage(opts: SearchOptions): Promise<{ results: ModpackSearchResult[]; total: number }> {
  const facets: string[][] = [["project_type:modpack"], ["server_side:required", "server_side:optional"]];
  if (opts.loader) facets.push([`categories:${opts.loader}`]);
  if (opts.category) facets.push([`categories:${opts.category}`]);
  if (opts.gameVersion) facets.push([`versions:${opts.gameVersion}`]);
  const sort = opts.sort || (opts.query ? "relevance" : "popular");
  const params = new URLSearchParams({
    query: opts.query || "",
    facets: JSON.stringify(facets),
    index: SORTS[sort],
    limit: String(PAGE_SIZE),
    offset: String(opts.offset || 0),
  });
  const res = await fetch(`https://api.modrinth.com/v2/search?${params}`, {
    headers: { "User-Agent": USER_AGENT },
  });
  if (!res.ok) throw new Error(`Modrinth search failed (${res.status})`);
  const body = (await res.json()) as { hits: any[]; total_hits: number };
  // Mark packs the lab verified; a missing catalog only means no badges.
  const tested = new Map((await testedCatalog().catch(() => [] as CatalogEntry[])).map((e) => [e.slug, e.tested]));
  return {
    total: body.total_hits,
    // Packs the rulebook (shared/src/packRules.ts) marks as unable to run on a server are hidden.
    results: body.hits.filter((h) => !packRule("modrinth", h.slug)?.unsupported).map((h) => ({
      source: "modrinth",
      slug: h.slug,
      name: h.title,
      summary: h.description,
      iconUrl: h.icon_url || null,
      downloads: h.downloads,
      mcVersion: pickVersion(h.versions || [], opts.gameVersion),
      loaders: (h.categories || []).filter((c: string) => (LOADERS as readonly string[]).includes(c)),
      ...(tested.has(h.slug) ? { tested: tested.get(h.slug) } : {}),
    })),
  };
}

async function searchCurseForge(opts: SearchOptions): Promise<{ results: ModpackSearchResult[]; total: number }> {
  const params = new URLSearchParams({
    gameId: String(CF_MINECRAFT_GAME_ID),
    classId: String(CF_MODPACK_CLASS_ID),
    searchFilter: opts.query || "",
    sortField: CF_SORT[opts.sort || (opts.query ? "relevance" : "popular")],
    sortOrder: "desc",
    pageSize: String(PAGE_SIZE),
    index: String(opts.offset || 0),
  });
  if (opts.gameVersion) params.set("gameVersion", opts.gameVersion);
  if (opts.loader && CF_LOADER_IDS[opts.loader]) params.set("modLoaderType", String(CF_LOADER_IDS[opts.loader]));
  const res = await fetch(`https://api.curseforge.com/v1/mods/search?${params}`, {
    headers: { "x-api-key": CF_API_KEY, Accept: "application/json", "User-Agent": USER_AGENT },
  });
  if (!res.ok) throw new Error(`CurseForge search failed (${res.status})`);
  const body = (await res.json()) as { data: any[]; pagination?: { totalCount: number } };
  return {
    total: body.pagination?.totalCount ?? body.data.length,
    results: body.data
      // Packs whose authors forbid third-party downloads can't be installed automatically.
      .filter((m) => m.allowModDistribution !== false)
      .map((m) => {
        const files = m.latestFilesIndexes || [];
        return {
          source: "curseforge" as const,
          slug: m.slug,
          name: m.name,
          summary: m.summary,
          iconUrl: m.logo?.thumbnailUrl || null,
          downloads: m.downloadCount,
          mcVersion: pickVersion(files.map((f: any) => f.gameVersion), opts.gameVersion),
          loaders: [...new Set(files.map((f: any) => CF_LOADER_NAMES[f.modLoader]).filter(Boolean))] as string[],
        };
      }),
  };
}

async function modrinthVersions(slug: string): Promise<ModpackVersion[]> {
  const res = await fetch(`https://api.modrinth.com/v2/project/${encodeURIComponent(slug)}/version`, {
    headers: { "User-Agent": USER_AGENT },
  });
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`Modrinth versions failed (${res.status})`);
  const body = (await res.json()) as any[];
  return body
    .filter((v) => v.version_type === "release" || v.version_type === "beta")
    .map((v) => ({
      id: v.id,
      name: v.name,
      versionNumber: v.version_number,
      gameVersions: releases(v.game_versions || []).reverse(),
      loaders: v.loaders || [],
      published: v.date_published,
    }))
    .filter((v) => v.gameVersions.length > 0)
    .slice(0, 50);
}

async function curseForgeVersions(slug: string): Promise<ModpackVersion[]> {
  const search = await fetch(
    `https://api.curseforge.com/v1/mods/search?gameId=${CF_MINECRAFT_GAME_ID}&classId=${CF_MODPACK_CLASS_ID}&slug=${encodeURIComponent(slug)}`,
    { headers: { "x-api-key": CF_API_KEY, Accept: "application/json" } }
  );
  if (!search.ok) throw new Error(`CurseForge lookup failed (${search.status})`);
  const mod = ((await search.json()) as { data: any[] }).data[0];
  if (!mod) return [];
  const res = await fetch(`https://api.curseforge.com/v1/mods/${mod.id}/files?pageSize=50`, {
    headers: { "x-api-key": CF_API_KEY, Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`CurseForge files failed (${res.status})`);
  const body = (await res.json()) as { data: any[] };
  return body.data
    .filter((f) => f.releaseType === 1 || f.releaseType === 2)
    .map((f) => {
      const gv: string[] = f.gameVersions || [];
      return {
        id: String(f.id),
        name: f.displayName,
        versionNumber: f.displayName,
        gameVersions: releases(gv).reverse(),
        loaders: gv.map((x) => x.toLowerCase()).filter((x) => (LOADERS as readonly string[]).includes(x)),
        published: f.fileDate,
      };
    })
    .filter((v) => v.gameVersions.length > 0);
}

type SearchQuery = {
  source?: ModpackSource | "tested"; q?: string; loader?: string; version?: string; category?: string; sort?: string; offset?: string;
};

// The public server builder (/create) searches before the visitor has an account. These routes only
// read public Modrinth data, so they're open, with a per-IP budget so nobody can drain our Modrinth quota.
const PUBLIC_LIMIT = 300;            // requests per IP ...
const PUBLIC_WINDOW_MS = 10 * 60_000; // ... per 10 minutes (typing a search fires a few)
const publicHits = new Map<string, { count: number; reset: number }>();

export default async function modpackRoutes(app: FastifyInstance) {
  app.addHook("onRequest", async (req, reply) => {
    const now = Date.now();
    if (publicHits.size > 10_000) for (const [ip, h] of publicHits) if (h.reset < now) publicHits.delete(ip);
    const hit = publicHits.get(req.ip);
    if (!hit || hit.reset < now) publicHits.set(req.ip, { count: 1, reset: now + PUBLIC_WINDOW_MS });
    else if (++hit.count > PUBLIC_LIMIT) return reply.code(429).send({ error: "too many searches - try again in a few minutes" });
  });

  app.get("/modpacks/sources", async () => ({
    modrinth: true,
    curseforge: !!CF_API_KEY,
    loaders: LOADERS,
    categories: CATEGORIES,
    tested: (await testedCatalog().catch(() => [])).length,
  }));

  app.get<{ Querystring: SearchQuery }>("/modpacks/search", async (req, reply) => {
    const q = req.query;
    // Only pass known values into the upstream facets.
    const opts: SearchOptions = {
      query: (q.q || "").slice(0, 100),
      loader: (LOADERS as readonly string[]).includes(q.loader || "") ? q.loader : undefined,
      category: (CATEGORIES as readonly string[]).includes(q.category || "") ? q.category : undefined,
      gameVersion: MC_VERSION_RE.test(q.version || "") ? q.version : undefined,
      sort: q.sort && q.sort in SORTS ? (q.sort as Sort) : undefined,
      offset: Math.min(Math.max(Number(q.offset) || 0, 0), 1000),
    };
    try {
      if (q.source === "tested") {
        // The whole tested catalog is small (hundreds), so it's returned in one page.
        const results = searchTested(await testedCatalog(), opts);
        return { results, total: results.length };
      }
      if (q.source === "curseforge") {
        if (!CF_API_KEY) return reply.code(503).send({ error: "CurseForge isn't enabled yet" });
        return await searchCurseForge(opts);
      }
      return await searchModrinthPage(opts);
    } catch (err) {
      app.log.warn(err, "modpack search failed");
      return reply.code(502).send({ error: "modpack search is unavailable right now" });
    }
  });

  app.get<{ Params: { source: string; slug: string } }>("/modpacks/:source/:slug/versions", async (req, reply) => {
    const { source, slug } = req.params;
    if (!/^[a-z0-9][a-z0-9._-]{0,99}$/i.test(slug)) return reply.code(400).send({ error: "invalid modpack" });
    try {
      if (source === "curseforge") {
        if (!CF_API_KEY) return reply.code(503).send({ error: "CurseForge isn't enabled yet" });
        return { versions: await curseForgeVersions(slug) };
      }
      if (source !== "modrinth") return reply.code(400).send({ error: "unknown source" });
      return { versions: await modrinthVersions(slug) };
    } catch (err) {
      app.log.warn(err, "modpack versions failed");
      return reply.code(502).send({ error: "couldn't load this modpack's versions right now" });
    }
  });
}
