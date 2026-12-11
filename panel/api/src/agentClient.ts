import type { AgentCreateServerRequest, ServerStatus } from "@mc-hosting/shared";
import { pool } from "./db";
import { DEFAULT_NODE, getNode } from "./nodes";

const AGENT_SHARED_SECRET = process.env.AGENT_SHARED_SECRET;

if (!AGENT_SHARED_SECRET) {
  throw new Error("AGENT_SHARED_SECRET env var is required");
}

// Every server lives on one node; requests about a server go to that node's
// agent. Servers never move, so the lookup is cached.
const slugNode = new Map<string, string>();

export async function nodeIdForSlug(slug: string): Promise<string> {
  const cached = slugNode.get(slug);
  if (cached) return cached;
  const row = (await pool.query("SELECT node_id FROM servers WHERE slug = $1 LIMIT 1", [slug])).rows[0];
  const id = getNode(row?.node_id).id;
  if (row) slugNode.set(slug, id);
  return id;
}

async function agentUrlFor(path: string, nodeId?: string): Promise<string> {
  if (nodeId) return getNode(nodeId).agentUrl;
  const slug = path.match(/^\/servers\/([a-z0-9-]+)/)?.[1];
  return slug ? getNode(await nodeIdForSlug(slug)).agentUrl : DEFAULT_NODE.agentUrl;
}

// Carries the agent's HTTP status so client errors (bad path, file not found,
// backup already running) reach the browser as 4xx instead of a generic 500.
export class AgentError extends Error {
  constructor(public statusCode: number, message: string) {
    super(message);
  }
}

async function agentFetch(path: string, init?: RequestInit, timeoutMs = 45000, nodeId?: string): Promise<Response> {
  let res: Response;
  const base = await agentUrlFor(path, nodeId);
  try {
    res = await fetch(`${base}${path}`, {
      ...init,
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        // Only default to JSON when a body is actually present - the agent's JSON
        // body parser rejects an empty body sent with this content-type (as happens
        // on bodyless calls like start/stop/delete). Explicit headers win (uploads).
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...((init?.headers as Record<string, string>) || {}),
        Authorization: `Bearer ${AGENT_SHARED_SECRET}`,
      },
    });
  } catch {
    throw new AgentError(503, "the host node is unreachable right now");
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
    const message = body.message || body.error || `host node error ${res.status}`;
    throw new AgentError(res.status >= 500 ? 502 : res.status, message);
  }
  return res;
}

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  return (await agentFetch(path, init)).json() as Promise<T>;
}

const q = (p: string) => `?path=${encodeURIComponent(p)}`;

export async function diskUsage(slug: string, fresh = false): Promise<number> {
  return (await json<{ usedBytes: number }>(`/servers/${slug}/disk${fresh ? "?fresh=1" : ""}`)).usedBytes;
}

// Raw response so callers can stream the archive (customer download, offsite copy).
export const downloadBackup = (slug: string, name: string) =>
  agentFetch(`/servers/${slug}/backups/${encodeURIComponent(name)}/download`, undefined, 30 * 60 * 1000);

// Streams the browser's multipart upload straight through to the agent, so a
// 200 MB plugin/world never sits in panel-api's memory.
export async function uploadFiles(
  slug: string,
  path: string,
  body: NodeJS.ReadableStream,
  contentType: string,
  contentLength: number | undefined,
  diskLimitBytes: number
): Promise<{ uploaded: { name: string; size: number }[] }> {
  const res = await agentFetch(
    `/servers/${slug}/files/upload${q(path)}&diskLimit=${diskLimitBytes}`,
    {
      method: "POST",
      body: body as unknown as RequestInit["body"],
      headers: {
        "Content-Type": contentType,
        ...(contentLength ? { "Content-Length": String(contentLength) } : {}),
      },
      duplex: "half",
    } as RequestInit,
    10 * 60 * 1000
  );
  return res.json() as Promise<{ uploaded: { name: string; size: number }[] }>;
}

export const createServer = (req: AgentCreateServerRequest, nodeId: string) =>
  agentFetch("/servers", { method: "POST", body: JSON.stringify(req) }, 45000, nodeId).then(() => undefined);
export const recreateServer = async (req: AgentCreateServerRequest): Promise<{ archivePath: string }> =>
  (await agentFetch(`/servers/${req.slug}/recreate`, { method: "POST", body: JSON.stringify(req) }, 180000)).json() as Promise<{ archivePath: string }>;
export const startServer = (slug: string) =>
  agentFetch(`/servers/${slug}/start`, { method: "POST" }).then(() => undefined);
export const stopServer = (slug: string) =>
  agentFetch(`/servers/${slug}/stop`, { method: "POST" }).then(() => undefined);
export const restartServer = (slug: string) =>
  agentFetch(`/servers/${slug}/restart`, { method: "POST" }).then(() => undefined);
export const deleteServer = (slug: string) =>
  agentFetch(`/servers/${slug}`, { method: "DELETE" }).then(() => undefined);

export async function getStatus(slug: string): Promise<ServerStatus> {
  return (await json<{ status: ServerStatus }>(`/servers/${slug}/status`)).status;
}

export const getStats = (slug: string) => json<Record<string, unknown>>(`/servers/${slug}/stats`);
export const nodeStats = async (nodeId: string) =>
  (await agentFetch("/node/stats", undefined, 15000, nodeId)).json() as Promise<Record<string, number | number[]>>;

export async function sendCommand(slug: string, command: string): Promise<string> {
  const body = await json<{ output: string }>(`/servers/${slug}/command`, {
    method: "POST",
    body: JSON.stringify({ command }),
  });
  return body.output;
}

export const listFiles = (slug: string, path: string) =>
  json<{ entries: unknown[] }>(`/servers/${slug}/files${q(path)}`);
export const readFile = (slug: string, path: string) =>
  json<{ content: string }>(`/servers/${slug}/files/content${q(path)}`);
export const writeFile = (slug: string, path: string, content: string) =>
  json(`/servers/${slug}/files/content`, { method: "PUT", body: JSON.stringify({ path, content }) });
export const makeDir = (slug: string, path: string) =>
  json(`/servers/${slug}/files/mkdir`, { method: "POST", body: JSON.stringify({ path }) });
export const deleteFile = (slug: string, path: string) =>
  json(`/servers/${slug}/files${q(path)}`, { method: "DELETE" });

export interface InstalledModpack {
  installed: boolean;
  source?: "modrinth" | "curseforge";
  name?: string | null;
  version?: string | null;
  versionId?: string | null;
  loader?: string | null;
  mcVersion?: string | null;
}
export const modpackInfo = (slug: string) => json<InstalledModpack>(`/servers/${slug}/modpack-info`);

export const listBackups =(slug: string) => json<{ backups: unknown[] }>(`/servers/${slug}/backups`);
export const createBackup = (slug: string) => json(`/servers/${slug}/backups`, { method: "POST" });
export const restoreBackup = (slug: string, name: string) =>
  json(`/servers/${slug}/backups/${encodeURIComponent(name)}/restore`, { method: "POST" });
export const deleteBackup = (slug: string, name: string) =>
  json(`/servers/${slug}/backups/${encodeURIComponent(name)}`, { method: "DELETE" });

export async function agentLogsWsUrl(slug: string): Promise<string> {
  const base = getNode(await nodeIdForSlug(slug)).agentUrl.replace(/^http/, "ws");
  return `${base}/servers/${slug}/logs?token=${encodeURIComponent(AGENT_SHARED_SECRET!)}`;
}
