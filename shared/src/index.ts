export type ServerStatus =
  | "provisioning"
  | "running"
  | "stopped"
  | "starting"
  | "stopping"
  | "error"
  | "suspended"
  | "sleeping"
  | "deleted";

// Free trial: card required, converts to a paid subscription unless cancelled.
// Switched off 2026-10-29 (owner): the trial plan (Starter) can't run modpacks, so it set the wrong
// expectation. 0 = no trial anywhere; subscriptions already trialing simply run out as before.
export const TRIAL_PLAN_ID = "starter";
export const TRIAL_DAYS = 0;

export type MinecraftType = "VANILLA" | "PAPER" | "PURPUR" | "FABRIC" | "QUILT" | "FORGE" | "NEOFORGE";

export const PLAIN_SERVER_TYPES: MinecraftType[] = ["VANILLA", "PAPER", "PURPUR", "FABRIC", "QUILT", "FORGE", "NEOFORGE"];

// Accepts the classic 1.x.y scheme and the year-based scheme Mojang uses since
// 2026 (e.g. 26.1, 26.1.2), plus LATEST for plain servers.
export const MC_VERSION_RE = /^(1\.\d{1,2}(\.\d{1,2})?|\d{2}\.\d{1,2}(\.\d{1,2})?)$/;

export interface PlanDefinition {
  id: string;
  name: string;
  priceChfCents: number;
  /** Java heap the customer gets. The container reserves more - see containerMemoryMb. */
  memoryMb: number;
  cpuCores: number;
  maxServers: number;
  description: string;
  /** What kind of modpacks this plan handles - shown on plan cards. */
  modpacks: string;
  /** False: modpacks can't be installed on this plan (the panel and API refuse them). */
  modpacksSupported: boolean;
  /** Disk space per server (world, mods, uploads). Backups don't count. */
  diskGb: number;
}

export const PLANS: PlanDefinition[] = [
  {
    id: "starter",
    name: "Starter",
    priceChfCents: 600,
    memoryMb: 2048,
    cpuCores: 1,
    maxServers: 1,
    description: "1-5 players, vanilla or Paper",
    // Pack lab, 180+ working packs: median 2.5 GB, 9 in 10 need up to 3.5 GB - more than 2 GB.
    modpacks: "No modpacks: they need 2.5-3.5 GB of RAM, more than Starter's 2 GB. Great for vanilla, Paper and plugins.",
    modpacksSupported: false,
    diskGb: 10,
  },
  {
    id: "standard",
    name: "Standard",
    priceChfCents: 1200,
    memoryMb: 4096,
    cpuCores: 2,
    maxServers: 2,
    description: "Modpacks or plugins, 5-15 players",
    modpacks: "Yes: almost every modpack runs on 4 GB - e.g. Cobblemon, Create, Christmas Dreams. Each tested pack shows the plan it needs.",
    modpacksSupported: true,
    diskGb: 20,
  },
  {
    id: "pro",
    name: "Pro",
    priceChfCents: 2400,
    memoryMb: 8192,
    cpuCores: 3,
    maxServers: 3,
    description: "Big modpacks, 20+ players",
    modpacks: "Yes, including the biggest packs (e.g. Prominence II) and large groups - 8 GB of RAM.",
    modpacksSupported: true,
    diskGb: 40,
  },
];

// The JVM uses noticeably more than its heap (metaspace, threads, GC, native
// buffers). A container limit equal to the heap gets OOM-killed under load.
export function containerMemoryMb(heapMb: number): number {
  return Math.ceil(heapMb * 1.25 + 256);
}

export function getPlan(planId: string): PlanDefinition {
  const plan = PLANS.find((p) => p.id === planId);
  if (!plan) throw new Error(`Unknown plan: ${planId}`);
  return plan;
}

// Shape returned by the panel API (snake_case, straight from Postgres).
export interface ServerRecord {
  id: string;
  name: string;
  slug: string;
  type: MinecraftType;
  version: string;
  plan_id: string;
  port: number;
  status: ServerStatus;
  /** The address to show players: own domain, else chosen name, else <slug>.<BASE_DOMAIN>. */
  hostname: string;
  /** Owner-chosen <address_name>.<BASE_DOMAIN>; the slug address keeps working too. */
  address_name?: string | null;
  /** Owner's own domain, saved only after DNS shows it points at this server. */
  custom_domain?: string | null;
  created_at: string;
  modpack_source: ModpackSource | null;
  modpack_slug: string | null;
  modpack_name: string | null;
}

// ---- Agent API contract (control panel <-> home-node agent) ----

export type ModpackSource = "modrinth" | "curseforge";

export interface ModpackRef {
  source: ModpackSource;
  slug: string;
  /** Exact pack version (Modrinth version id / CurseForge file id); newest if omitted. */
  versionId?: string;
}

export interface ModpackVersion {
  id: string;
  name: string;
  versionNumber: string;
  gameVersions: string[];
  loaders: string[];
  published: string;
}

export interface ModpackSearchResult {
  source: ModpackSource;
  slug: string;
  name: string;
  summary: string;
  iconUrl: string | null;
  downloads: number;
  mcVersion: string | null;
  loaders: string[];
  /** Set when the pack lab installed and started this pack on our servers. */
  tested?: TestedPack;
}

export interface TestedPack {
  plan: "standard" | "pro";
  /** Container memory measured at a 4 GB heap. */
  memoryMb: number;
  /** The pack version / Minecraft version that was verified. */
  version: string;
  versionId?: string;
  mcVersion: string;
  testedAt: string;
}

export interface AgentCreateServerRequest {
  serverId: string;
  slug: string;
  type: MinecraftType;
  version: string;
  port: number;
  memoryMb: number;
  cpuCores: number;
  /** When set, the server installs this modpack instead of plain `type`. */
  modpack?: ModpackRef;
}

export interface AgentServerStatusResponse {
  serverId: string;
  status: ServerStatus;
  cpuPercent?: number;
  memoryMb?: number;
}

export * from "./packRules";
