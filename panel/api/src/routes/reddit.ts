import type { FastifyInstance, FastifyReply } from "fastify";
import { pool } from "../db";
import { requireUser, type AuthedRequest } from "../auth";

export async function bridge(path: string, body?: unknown): Promise<unknown> {
  const base = process.env.SCOUT_BRIDGE_URL;
  const token = process.env.SCOUT_BRIDGE_TOKEN;
  if (!base || !token) throw new Error("Scout bridge not configured");
  const url = new URL(base);
  if (url.hostname !== "100.64.0.10" || url.port !== "8788" || url.protocol !== "http:") {
    throw new Error("Scout bridge must use its private Tailscale endpoint");
  }
  const response = await fetch(new URL(path, url), {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(8000), redirect: "error",
  });
  if (!response.ok) throw new Error(`Scout bridge returned ${response.status}`);
  return response.json();
}

export default async function redditRoutes(app: FastifyInstance) {
  app.addHook("onRequest", requireUser);
  app.addHook("preHandler", async (req: AuthedRequest, reply: FastifyReply) => {
    const result = await pool.query("SELECT is_admin FROM users WHERE id = $1", [req.userId]);
    if (!result.rows[0]?.is_admin) return reply.code(403).send({ error: "admins only" });
    if (req.method !== "GET" && req.headers.origin !== process.env.PANEL_WEB_URL) {
      return reply.code(403).send({ error: "same-origin request required" });
    }
  });
  app.get("/admin/reddit/overview", async (_req, reply) => {
    reply.header("Cache-Control", "no-store");
    try { return await bridge("/overview"); }
    catch { return reply.code(503).send({ error: "Home-server scout is unavailable. Check its bridge service and Tailscale connection." }); }
  });
  app.get("/admin/packlab", async (_req, reply) => {
    reply.header("Cache-Control", "no-store");
    try { return await bridge("/packlab"); }
    catch { return reply.code(503).send({ error: "Pack lab status is unavailable (home server bridge)." }); }
  });
  app.get<{ Querystring: { view?: string; q?: string; offset?: string } }>("/admin/reddit/posts", async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    const { view = "queue", q = "", offset = "0" } = req.query;
    if (!["queue","all","responded","dismissed","excluded","duplicate","expired","new"].includes(view) || !/^\d{1,5}$/.test(offset)) {
      return reply.code(400).send({ error: "Invalid filter" });
    }
    try { return await bridge(`/posts?${new URLSearchParams({ view, q: q.slice(0,200), offset })}`); }
    catch { return reply.code(503).send({ error: "Could not load scout posts" }); }
  });
  app.post<{ Params: { id: string }; Body: { status?: string } }>("/admin/reddit/posts/:id/status", async (req, reply) => {
    if (!/^[a-z0-9]{4,12}$/.test(req.params.id) || !["responded","dismissed"].includes(req.body?.status || "")) {
      return reply.code(400).send({ error: "Invalid post or status" });
    }
    try { return await bridge(`/posts/${req.params.id}/status`, { status: req.body.status }); }
    catch { return reply.code(503).send({ error: "Could not update scout post" }); }
  });
}
