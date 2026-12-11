import type { FastifyInstance } from "fastify";
import { pool } from "../db";
import { joinInfo } from "../joinInfo";
import { searchModrinth } from "./modpacks";
import rateLimit from "@fastify/rate-limit";
import { PLANS } from "@mc-hosting/shared";
import { availability } from "../capacity";

const SLUG_RE = /^[a-z0-9-]{1,64}$/;

// Public, no login: the shareable "how to join" page owners send to friends.
// Only exposes what a player needs anyway - never owner, plan or files.
// Fixed query, cached - the public site only ever needs the top packs, so this
// can't be used to proxy arbitrary searches through our IP.
const POPULAR_TTL_MS = 60 * 60 * 1000;
let popularCache: { at: number; results: unknown[] } | null = null;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default async function publicRoutes(app: FastifyInstance) {
  await app.register(rateLimit, {
    global: false,
    errorResponseBuilder: () => ({ statusCode: 429, error: "too many requests - please try again later" }),
  });

  app.get("/public/availability", async () => ({ plans: await availability() }));

  app.post<{ Body: { email: string; planId?: string } }>(
    "/public/waitlist",
    { config: { rateLimit: { max: 5, timeWindow: 60 * 60 * 1000 } } },
    async (req, reply) => {
      const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
      if (!EMAIL_RE.test(email) || email.length > 254) return reply.code(400).send({ error: "please enter a valid email" });
      const planId = PLANS.some((p) => p.id === req.body?.planId) ? req.body.planId : null;
      // Re-joining just updates the wished plan; never reveals whether the email was already on it.
      await pool.query(
        `INSERT INTO waitlist (email, plan_id) VALUES ($1, $2)
         ON CONFLICT (lower(email)) DO UPDATE SET plan_id = COALESCE(EXCLUDED.plan_id, waitlist.plan_id)`,
        [email, planId]
      );
      return { ok: true };
    }
  );

  app.get("/public/modpacks/popular", async (_req, reply) => {
    if (popularCache && Date.now() - popularCache.at < POPULAR_TTL_MS) {
      return { results: popularCache.results };
    }
    try {
      const results = (await searchModrinth("")).filter((p) => p.mcVersion).slice(0, 12);
      popularCache = { at: Date.now(), results };
      return { results };
    } catch (err) {
      app.log.warn(err, "popular modpacks fetch failed");
      if (popularCache) return { results: popularCache.results };
      return reply.code(502).send({ error: "unavailable" });
    }
  });

  app.get<{ Params: { slug: string } }>("/public/join/:slug", async (req, reply) => {
    if (!SLUG_RE.test(req.params.slug)) return reply.code(404).send({ error: "not found" });
    const result = await pool.query(
      `SELECT name, slug, hostname, type, version, modpack_source, modpack_slug, modpack_name
       FROM servers WHERE slug = $1 AND status != 'deleted'`,
      [req.params.slug]
    );
    if (!result.rowCount) return reply.code(404).send({ error: "not found" });
    return joinInfo(result.rows[0]);
  });
}
