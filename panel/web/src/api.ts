import type { ModpackSearchResult, ModpackVersion, PlanDefinition, ServerRecord } from "@mc-hosting/shared";

export interface ModpackFilters {
  q?: string;
  loader?: string;
  version?: string;
  category?: string;
  sort?: string;
}

// What the picker hands back: the pack plus the exact version the user chose
// (mcVersion is that version's Minecraft version).
export type SelectedModpack = ModpackSearchResult & { versionId?: string; versionLabel?: string };

export interface PackPayload {
  source: string;
  slug: string;
  name: string;
  mcVersion: string;
  versionId?: string;
}

export function packPayload(pack: SelectedModpack): PackPayload {
  return { source: pack.source, slug: pack.slug, name: pack.name, mcVersion: pack.mcVersion!, versionId: pack.versionId };
}

export const SOFTWARE_OPTIONS: { value: string; label: string }[] = [
  { value: "PAPER", label: "Paper - plugins, fast (recommended)" },
  { value: "PURPUR", label: "Purpur - Paper with extra settings" },
  { value: "VANILLA", label: "Vanilla - official server" },
  { value: "FABRIC", label: "Fabric - lightweight mods" },
  { value: "QUILT", label: "Quilt - Fabric-compatible mods" },
  { value: "FORGE", label: "Forge - classic mods" },
  { value: "NEOFORGE", label: "NeoForge - modern Forge mods (1.20.2+)" },
];

export const MC_VERSIONS = [
  "LATEST", "1.21.4", "1.21.3", "1.21.1", "1.20.6", "1.20.4", "1.20.1",
  "1.19.4", "1.19.2", "1.18.2", "1.17.1", "1.16.5", "1.12.2", "1.8.8",
];

export const versionLabel = (v: string) => (v === "LATEST" ? "Latest release" : v);

const API_BASE = import.meta.env.VITE_API_BASE || "/api";

export interface ScoutPost {
  id: string; url: string | null; subreddit: string | null; title: string | null;
  body: string | null; created: number | null; status: string; reason: string | null;
  score: number; category: string | null; draft: string | null;
  platform?: string; opportunity_type?: string; next_action?: string;
  source_kind?: string; verified_at?: number;
  intent?: string; evidence_quote?: string; compat?: string; uncertainty?: string;
  date_source?: string; query?: string; lane?: string; model_note?: string;
  thread_check?: { checked_at: number; assessment: string; reason: string; comments_seen: number;
    comment_count: number; comments_complete: boolean; rules_verified: boolean;
    comments: {op: boolean; bot: boolean; text: string}[] } | null;
}
export interface PackLabResult {
  slug: string; version: string; mc: string; loaders?: string[]; status: string; reason?: string; detail?: string;
  bootSeconds?: number; memoryMb?: number; repairs?: number; plan?: string; testedAt: string;
}
export interface PackLab {
  current: { slug: string; version: string; mc: string; phase: string; since: number } | null;
  tested: number; ok: number; causes: Record<string, number>; results: PackLabResult[];
}
export interface ScoutLearning {
  lanes: Record<string,{found:number;open:number;answered:number;dismissed:number;excluded:number}>;
  queries: {query:string;lane:string;engine:string;runs:number;fresh:number;useful:number;dismissed:number;lastRun:number}[];
  followups: string[]; plannerNote: string; learnedDateAnchors: number;
}
export interface ScoutOverview {
  readerFleet?: {active:string;paused:string;pendingImports:number;nodes:Array<{id:string;seen:number;ready:number;status:string;online:boolean}>};
  status: string; counts: Record<string,number>; model: string; subreddits: string[];
  queries: string[]; limits: { modelCalls: number; searches: number; feeds: number; maxAgeDays: number };
  updatedUtc: string; sourceConfigured: boolean; approvedCommunities: string[]; worker: string; postingEnabled: false;
  discoveryMode?: string; lastWebRunUtc?: string;
  redditHtml?: { status?: string; checked_at?: number; search_urls: string[]; results?: number; threads?: number;
    pages?: {url?: string; state: string; error?: string; results?: number; scrolls?: number;
      coverage_complete?: boolean; coverage_reason?: string}[] };
  researchStatus?: { searches?: number; fresh?: number; stale?: number; added?: number; sponsored?: number;
    errors?: string[]; engines?: Record<string,string> };
  learning?: ScoutLearning;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: "include",
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(body.error || body.message || `request failed: ${res.status}`);
  }
  return res.json() as Promise<T>;
}

const post = <T>(path: string, body?: unknown) =>
  request<T>(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });
const q = (p: string) => `?path=${encodeURIComponent(p)}`;

export interface User {
  id: string;
  email: string;
  plan_id: string;
  is_admin: boolean;
}

export interface ServerStats {
  status: string;
  cpuPercent: number;
  memoryMb: number;
  memoryLimitMb: number;
  startedAt: string | null;
}

export interface FileEntry {
  name: string;
  isDir: boolean;
  size: number;
  modified: string;
}

export interface Backup {
  name: string;
  size: number;
  created: string;
}

export interface AdminOverview {
  nodes: {
    id: string;
    budgetMb: number;
    allocatedMb: number;
    committedMb: number;
    stats: {
      memoryTotalMb: number;
      memoryAvailableMb: number;
      cpuCores: number;
      loadAverage: number[];
      diskTotalGb: number;
      diskFreeGb: number;
      uptimeSeconds: number;
    } | null;
  }[];
  capacity: { budgetMb: number; allocatedMb: number; committedMb: number };
  availability: Record<string, boolean>;
  waitlist: { email: string; plan_id: string | null; created_at: string; notified_at: string | null }[];
  sources: { ref: string; signups: number; trialing: number; paying: number }[];
  mrrChfCents: number;
  servers: (ServerRecord & { owner_email: string; host_memory_mb: number; node_id: string })[];
  users: (User & { created_at: string; server_count: number })[];
}

export interface AddressResult {
  hostname: string;
  address_name: string | null;
  custom_domain: string | null;
}

export interface JoinInfo {
  name: string;
  hostname: string;
  type: string;
  version: string;
  modpack: {
    source: "modrinth" | "curseforge";
    name: string | null;
    version: string | null;
    installed: boolean;
    loader: string | null;
    pageUrl: string;
    versionUrl: string;
    downloadUrl: string | null;
  } | null;
}

export const api = {
  joinInfo: (id: string) => request<JoinInfo>(`/servers/${id}/join`),
  availability: () => request<{ plans: Record<string, boolean> }>("/public/availability"),
  joinWaitlist: (email: string, planId?: string) => post<{ ok: boolean }>("/public/waitlist", { email, planId }),
  disk: (id: string) => request<{ usedBytes: number; limitBytes: number }>(`/servers/${id}/disk`),
  popularModpacks: () => request<{ results: ModpackSearchResult[] }>("/public/modpacks/popular"),
  publicJoin: (slug: string) => request<JoinInfo>(`/public/join/${encodeURIComponent(slug)}`),

  signup: (email: string, password: string, acceptTerms: boolean, ref?: string) =>
    post<{ user: User }>("/auth/signup", { email, password, acceptTerms, ref }),
  login: (email: string, password: string) => post<{ user: User }>("/auth/login", { email, password }),
  forgotPassword: (email: string) => post<{ ok: boolean; message: string }>("/auth/forgot-password", { email }),
  resetPassword: (token: string, password: string) => post<{ ok: boolean }>("/auth/reset-password", { token, password }),
  logout: () => post<{ ok: boolean }>("/auth/logout"),
  me: () => request<{ user: User }>("/auth/me"),

  plans: () => request<{ plans: PlanDefinition[] }>("/plans"),
  checkout: (planId: string, returnTo?: "create") =>
    post<{ ok: boolean; redirectUrl: string }>("/billing/checkout", { planId, returnTo }),
  billingStatus: () => request<{ configured: boolean; status: string | null; suspendedAt: string | null;
    hasCustomer: boolean; unavailablePlans: string[]; trialEligible: boolean; trialDays: number;
    trialPlanId: string; trialEndsAt: string | null }>("/billing/status"),
  billingPortal: () => post<{ redirectUrl: string }>("/billing/portal"),
  changePlan: (planId: string) => post<{ ok: boolean }>("/billing/change-plan", { planId }),

  listServers: () => request<{ servers: ServerRecord[] }>("/servers"),
  getServer: (id: string) => request<{ server: ServerRecord }>(`/servers/${id}`),
  setAddressName: (id: string, name: string | null) =>
    request<AddressResult>(`/servers/${id}/address`, { method: "PUT", body: JSON.stringify({ name }) }),
  setCustomDomain: (id: string, domain: string | null) =>
    request<AddressResult>(`/servers/${id}/domain`, { method: "PUT", body: JSON.stringify({ domain }) }),
  createServer: (input: {
    name: string;
    type?: string;
    version?: string;
    planId?: string;
    modpack?: PackPayload;
  }) => post<{ server: ServerRecord }>("/servers", input),

  modpackSources: () =>
    request<{ modrinth: boolean; curseforge: boolean; loaders: string[]; categories: string[]; tested?: number }>("/modpacks/sources"),
  searchModpacks: (source: string, filters: ModpackFilters, offset = 0) => {
    const params = new URLSearchParams({ source, offset: String(offset) });
    for (const [k, v] of Object.entries(filters)) if (v) params.set(k, v);
    return request<{ results: ModpackSearchResult[]; total: number }>(`/modpacks/search?${params}`);
  },
  modpackVersions: (source: string, slug: string) =>
    request<{ versions: ModpackVersion[] }>(`/modpacks/${source}/${encodeURIComponent(slug)}/versions`),
  startServer: (id: string) => post(`/servers/${id}/start`),
  stopServer: (id: string) => post(`/servers/${id}/stop`),
  restartServer: (id: string) => post(`/servers/${id}/restart`),
  recreateServer: (id: string, input: { confirmName: string; type?: string; version?: string;
    modpack?: PackPayload }) =>
    post<{ ok: boolean; archivePath: string }>(`/servers/${id}/recreate`, input),
  deleteServer: (id: string) => request(`/servers/${id}`, { method: "DELETE" }),
  stats: (id: string) => request<ServerStats>(`/servers/${id}/stats`),
  sendCommand: (id: string, command: string) => post<{ output: string }>(`/servers/${id}/command`, { command }),

  listFiles: (id: string, path: string) => request<{ entries: FileEntry[] }>(`/servers/${id}/files${q(path)}`),
  readFile: (id: string, path: string) => request<{ content: string }>(`/servers/${id}/files/content${q(path)}`),
  writeFile: (id: string, path: string, content: string) =>
    request(`/servers/${id}/files/content`, { method: "PUT", body: JSON.stringify({ path, content }) }),
  makeDir: (id: string, path: string) => post(`/servers/${id}/files/mkdir`, { path }),
  deleteFile: (id: string, path: string) => request(`/servers/${id}/files${q(path)}`, { method: "DELETE" }),

  listBackups: (id: string) => request<{ backups: Backup[] }>(`/servers/${id}/backups`),
  createBackup: (id: string) => post<{ backup: Backup }>(`/servers/${id}/backups`),
  restoreBackup: (id: string, name: string) => post(`/servers/${id}/backups/${encodeURIComponent(name)}/restore`),
  deleteBackup: (id: string, name: string) =>
    request(`/servers/${id}/backups/${encodeURIComponent(name)}`, { method: "DELETE" }),

  adminOverview: () => request<AdminOverview>("/admin/overview"),
  scoutOverview: () => request<ScoutOverview>("/admin/reddit/overview"),
  packLab: () => request<PackLab>("/admin/packlab"),
  scoutPosts: (params: Record<string,string>) => request<{posts:ScoutPost[];total:number;offset:number}>(`/admin/reddit/posts?${new URLSearchParams(params)}`),
  scoutSetStatus: (id: string, status: "responded" | "dismissed") => post<{ok:boolean}>(`/admin/reddit/posts/${id}/status`,{status}),
  adminSetPlan: (userId: string, planId: string) =>
    request(`/admin/users/${userId}`, { method: "PATCH", body: JSON.stringify({ plan_id: planId }) }),
};

export function logsSocketUrl(serverId: string): string {
  // The browser attaches the httpOnly session cookie to the WS handshake
  // automatically, so no token needs to be passed here.
  const base = API_BASE.startsWith("http")
    ? API_BASE.replace(/^http/, "ws")
    : `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${API_BASE}`;
  return `${base}/servers/${serverId}/logs`;
}

export function backupDownloadUrl(serverId: string, name: string): string {
  return `${API_BASE}/servers/${serverId}/backups/${encodeURIComponent(name)}/download`;
}

export function uploadUrl(serverId: string, path: string): string {
  return `${API_BASE}/servers/${serverId}/files/upload?path=${encodeURIComponent(path)}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

export function formatChf(cents: number): string {
  return `CHF ${(cents / 100).toFixed(2)}`;
}
