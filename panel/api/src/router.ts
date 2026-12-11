import fs from "node:fs/promises";
import Docker from "dockerode";
import { pool } from "./db";
import { getNode } from "./nodes";

// Players connect to mc-router on :25565. It reads only the hostname from the
// handshake and passes the raw connection to that server's backend, so each
// Minecraft server does its own Microsoft login check (real UUIDs, skins, chat
// signatures) - unlike a full proxy such as Velocity.
const docker = new Docker({ socketPath: "/var/run/docker.sock" });

const ROUTES_PATH = process.env.ROUTER_CONFIG_PATH || "/router-config/routes.json";
const ROUTER_CONTAINER = process.env.ROUTER_CONTAINER_NAME || "mc-router";
const BASE_DOMAIN = process.env.BASE_DOMAIN;
const LEGACY_BASE_DOMAINS = (process.env.LEGACY_BASE_DOMAINS || "")
  .split(",")
  .map((d) => d.trim())
  .filter((d) => d && d !== BASE_DOMAIN);

if (!BASE_DOMAIN) throw new Error("BASE_DOMAIN env var is required");

export interface RouteEntry {
  slug: string;
  port: number;
  node_id: string;
  address_name?: string | null;
  custom_domain?: string | null;
}

/** BASE_DOMAIN first, then legacy domains that keep old server-list entries working. */
export const OUR_DOMAINS: string[] = [BASE_DOMAIN!, ...LEGACY_BASE_DOMAINS];

function render(servers: RouteEntry[]): string {
  const mappings: Record<string, string> = {};
  for (const s of servers) {
    const backend = `${getNode(s.node_id).host}:${s.port}`;
    // The permanent slug address always works, so a renamed server's saved entries don't break.
    for (const domain of OUR_DOMAINS) {
      mappings[`${s.slug}.${domain}`] = backend;
      if (s.address_name) mappings[`${s.address_name}.${domain}`] = backend;
    }
    if (s.custom_domain) mappings[s.custom_domain] = backend;
  }
  return JSON.stringify({ "default-server": null, mappings }, null, 2) + "\n";
}

/** The address shown to players: own domain, else the chosen name, else the slug. */
export function displayHostname(s: { slug: string; address_name?: string | null; custom_domain?: string | null }): string {
  return s.custom_domain || `${s.address_name || s.slug}.${BASE_DOMAIN}`;
}

/** What a player typed, as a lookup key: a label under one of our domains, or an own domain. */
export function addressKey(address: string): { label: string | null; host: string } {
  const host = address.toLowerCase().split(":")[0].replace(/\.$/, "");
  for (const domain of OUR_DOMAINS) {
    if (host.endsWith("." + domain)) {
      const label = host.slice(0, -(domain.length + 1));
      return { label: /^[a-z0-9-]{1,64}$/.test(label) ? label : null, host };
    }
  }
  return { label: null, host };
}

export async function writeRoutes(servers: RouteEntry[]): Promise<void> {
  const config = render(servers);
  const current = await fs.readFile(ROUTES_PATH, "utf8").catch(() => "");
  if (current === config) return;
  await fs.writeFile(ROUTES_PATH, config, "utf8");
  // Reload without a restart - connected players stay online.
  await docker
    .getContainer(ROUTER_CONTAINER)
    .kill({ signal: "SIGHUP" })
    .catch(() => undefined); // not running yet: it reads the file on start
}

export async function syncRoutesFromDb(): Promise<void> {
  const result = await pool.query(
    "SELECT slug, port, node_id, address_name, custom_domain FROM servers WHERE status != 'deleted' ORDER BY slug"
  );
  await writeRoutes(result.rows);
}

export function hostnameFor(slug: string): string {
  return `${slug}.${BASE_DOMAIN}`;
}
