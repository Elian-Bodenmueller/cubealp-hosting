import type { FastifyInstance, FastifyReply } from "fastify";
import { PLANS } from "@mc-hosting/shared";
import { pool } from "../db";
import { requireUser } from "../auth";
import type { AuthedRequest } from "../auth";
import * as agent from "../agentClient";
import { OVERBOOK, TOTAL_BUDGET_MB, availability, awakeFreeMb, committedMb, nodeRoom } from "../capacity";
import { NODES } from "../nodes";

async function requireAdmin(req: AuthedRequest, reply: FastifyReply) {
  const result = await pool.query("SELECT is_admin FROM users WHERE id = $1", [req.userId]);
  if (!result.rows[0]?.is_admin) {
    return reply.code(403).send({ error: "admins only" });
  }
}

export default async function adminRoutes(app: FastifyInstance) {
  app.addHook("onRequest", requireUser);
  app.addHook("preHandler", requireAdmin);

  app.get("/admin/overview", async () => {
    const [nodeStats, servers, users, used, rooms] = await Promise.all([
      Promise.all(NODES.map((n) => agent.nodeStats(n.id).catch(() => null))),
      pool.query(
        `SELECT s.id, s.name, s.slug, s.type, s.version, s.plan_id, s.status, s.hostname,
                s.host_memory_mb, s.created_at, s.node_id, u.email AS owner_email
         FROM servers s JOIN users u ON u.id = s.owner_id
         WHERE s.status != 'deleted' ORDER BY s.created_at DESC`
      ),
      pool.query(
        `SELECT u.id, u.email, u.plan_id, u.is_admin, u.created_at,
                COUNT(s.id) FILTER (WHERE s.status != 'deleted') AS server_count
         FROM users u LEFT JOIN servers s ON s.owner_id = u.id
         GROUP BY u.id ORDER BY u.created_at DESC`
      ),
      pool.query(
        "SELECT COALESCE(SUM(host_memory_mb), 0) AS used FROM servers WHERE status != 'deleted'"
      ),
      nodeRoom(),
    ]);

    // Monthly recurring revenue from customers' plans (admins excluded).
    const mrrChfCents = users.rows
      .filter((u) => !u.is_admin)
      .reduce((sum, u) => sum + (PLANS.find((p) => p.id === u.plan_id)?.priceChfCents || 0), 0);

    const waitlist = await pool.query(
      "SELECT email, plan_id, created_at, notified_at FROM waitlist ORDER BY created_at ASC"
    );

    // Signups per marketing source, and how many of them started a trial or pay.
    const sources = await pool.query(
      `SELECT COALESCE(u.signup_ref, 'direct') AS ref,
              COUNT(*) AS signups,
              COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM subscriptions s WHERE s.user_id = u.id AND s.status = 'trialing')) AS trialing,
              COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM subscriptions s WHERE s.user_id = u.id AND s.status = 'active')) AS paying
       FROM users u WHERE NOT u.is_admin
       GROUP BY 1 ORDER BY signups DESC`
    );

    return {
      nodes: await Promise.all(rooms.map(async (r, i) => {
        const bookableMb = Math.floor(r.node.budgetMb * OVERBOOK);
        return {
          id: r.node.id,
          budgetMb: r.node.budgetMb,
          bookableMb,
          allocatedMb: r.allocatedMb,
          committedMb: bookableMb - r.freeMb,
          awakeMb: r.node.budgetMb - (await awakeFreeMb(r.node.id)),
          stats: nodeStats[i],
        };
      })),
      capacity: {
        budgetMb: TOTAL_BUDGET_MB,
        allocatedMb: Number(used.rows[0].used),
        committedMb: await committedMb(),
      },
      availability: await availability(),
      waitlist: waitlist.rows,
      sources: sources.rows.map((r) => ({
        ref: r.ref as string,
        signups: Number(r.signups),
        trialing: Number(r.trialing),
        paying: Number(r.paying),
      })),
      mrrChfCents,
      servers: servers.rows,
      users: users.rows.map((u) => ({ ...u, server_count: Number(u.server_count) })),
    };
  });

  app.patch<{ Params: { id: string }; Body: { plan_id: string } }>(
    "/admin/users/:id",
    async (req, reply) => {
      const planId = req.body?.plan_id;
      if (planId !== "none" && !PLANS.some((p) => p.id === planId)) {
        return reply.code(400).send({ error: "unknown plan" });
      }
      const result = await pool.query(
        "UPDATE users SET plan_id = $1 WHERE id = $2 RETURNING id, email, plan_id",
        [planId, req.params.id]
      );
      if (!result.rowCount) return reply.code(404).send({ error: "user not found" });
      return { user: result.rows[0] };
    }
  );
}
