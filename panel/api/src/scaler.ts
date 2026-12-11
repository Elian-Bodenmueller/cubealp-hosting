import crypto from "node:crypto";
import type { FastifyBaseLogger, FastifyInstance } from "fastify";
import { pool } from "./db";
import * as agent from "./agentClient";
import { awakeFreeMb } from "./capacity";
import { notify } from "./monitor";
import { getNode } from "./nodes";
import { addressKey } from "./router";

// Idle servers sleep and wake when a player joins.
//  - mc-router POSTs {"action":"up"|"down"} here (AUTO_SCALE_WEBHOOK_URL) on the
//    first join to a sleeping server and after AUTO_SCALE_DOWN_AFTER without players.
//  - mc-router only tracks routes it has seen connections on since its last
//    reload, so a backstop also sleeps servers nobody joined for IDLE_MINUTES.
const TOKEN = process.env.SCALER_TOKEN || "";
const IDLE_MINUTES = Number(process.env.SLEEP_AFTER_IDLE_MINUTES || 30);
const CHECK_MS = 5 * 60 * 1000;

function authorized(header: string | undefined): boolean {
  if (!TOKEN) return false;
  const expected = Buffer.from(`Bearer ${TOKEN}`);
  const got = Buffer.from(header || "");
  return got.length === expected.length && crypto.timingSafeEqual(got, expected);
}

async function playersOnline(slug: string): Promise<number | null> {
  try {
    const out = await agent.sendCommand(slug, "list");
    const m = out.match(/There are (\d+)/);
    return m ? Number(m[1]) : null;
  } catch {
    return null;
  }
}

async function putToSleep(server: { id: string; slug: string }, log: FastifyBaseLogger, reason: string) {
  // Only a server that finished starting may sleep. A big modpack's first install/world
  // generation can take longer than mc-router's idle timer; stopping it then breaks the install.
  if ((await agent.getStatus(server.slug)) !== "running") return;
  const online = await playersOnline(server.slug);
  if (online && online > 0) return; // someone is playing after all
  await agent.stopServer(server.slug);
  await pool.query(
    "UPDATE servers SET status = 'sleeping' WHERE id = $1 AND status IN ('running', 'starting')",
    [server.id]
  );
  log.info({ slug: server.slug, reason }, "server put to sleep");
}

type ScaleBody = { action?: string; serverAddress?: string; backend?: string };

export default async function scalerRoutes(app: FastifyInstance) {
  app.post<{ Body: ScaleBody }>("/internal/scale", async (req, reply) => {
    if (!authorized(req.headers.authorization)) return reply.code(401).send({ error: "unauthorized" });
    // Players may join via the slug address, the chosen name or the server's own domain.
    const { label, host } = addressKey(req.body?.serverAddress || "");
    const server = (
      await pool.query(
        `SELECT id, slug, port, node_id, status, host_memory_mb, billing_suspended FROM servers
         WHERE status <> 'deleted' AND (slug = $1 OR address_name = $1 OR custom_domain = $2)
         ORDER BY (slug = $1) DESC NULLS LAST LIMIT 1`,
        [label, host]
      )
    ).rows[0];
    if (!server) return reply.code(404).send({ error: "unknown server" });
    const slug: string = server.slug;
    const backend = `${getNode(server.node_id).host}:${server.port}`;

    if (req.body.action === "up") {
      // Unpaid servers never wake up; the join is refused.
      if (server.billing_suspended || server.status === "suspended") return reply.code(402).send({ error: "suspended" });
      if (["running", "starting", "provisioning"].includes(server.status)) return { backend };
      // The real RAM must fit everything that's awake on this node.
      if ((await awakeFreeMb(server.node_id, server.id)) < server.host_memory_mb) {
        void notify(`🟠 Couldn't wake "${slug}": node "${server.node_id}" has no free RAM for another running server. Consider lowering NODE_OVERBOOK or adding capacity.`, req.log);
        return reply.code(503).send({ error: "node full" });
      }
      await agent.startServer(slug);
      await pool.query("UPDATE servers SET status = 'starting' WHERE id = $1 AND status <> 'deleted'", [server.id]);
      req.log.info({ slug }, "server woken by a joining player");
      return { backend };
    }

    if (req.body.action === "down") {
      // Answer right away; stopping waits for the world to save (up to ~30 s).
      if (server.status === "running" || server.status === "starting") {
        void putToSleep(server, req.log, "idle (mc-router)").catch((err) => req.log.warn({ err, slug }, "sleep failed"));
      }
      return reply.code(202).send({ ok: true });
    }
    return reply.code(400).send({ error: "unknown action" });
  });
}

// Backstop: servers nobody has joined since the last router reload.
export function startIdleSleeper(log: FastifyBaseLogger): () => void {
  const idleSince = new Map<string, number>();
  const tick = async () => {
    const servers = (
      await pool.query("SELECT id, slug FROM servers WHERE status = 'running' AND NOT billing_suspended")
    ).rows;
    const seen = new Set<string>();
    for (const s of servers) {
      seen.add(s.id);
      const online = await playersOnline(s.slug);
      if (online === null || online > 0) {
        idleSince.delete(s.id);
        continue;
      }
      const since = idleSince.get(s.id) ?? Date.now();
      idleSince.set(s.id, since);
      if (Date.now() - since >= IDLE_MINUTES * 60 * 1000) {
        idleSince.delete(s.id);
        await putToSleep(s, log, `no players for ${IDLE_MINUTES} min`).catch((err) =>
          log.warn({ err, slug: s.slug }, "sleep failed")
        );
      }
    }
    for (const id of idleSince.keys()) if (!seen.has(id)) idleSince.delete(id);
  };
  const timer = setInterval(() => void tick().catch((err) => log.warn({ err }, "idle sleeper failed")), CHECK_MS);
  return () => clearInterval(timer);
}
