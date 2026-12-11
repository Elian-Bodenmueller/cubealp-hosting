import type { FastifyBaseLogger } from "fastify";
import { pool } from "./db";
import * as agent from "./agentClient";

// The servers table is what the dashboard, admin page and idle sleeper read. Before this loop
// it was only corrected while someone had that server's detail page open, so a server could
// show "starting" long after it had booted (or crashed). Poll each node's agent instead.
const CHECK_MS = 20_000;

export function startStatusSync(log: FastifyBaseLogger): () => void {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const servers = (await pool.query(
        `SELECT id, slug, status FROM servers
         WHERE status NOT IN ('deleted', 'provisioning') AND NOT billing_suspended`
      )).rows as { id: string; slug: string; status: string }[];
      for (const s of servers) {
        let live: string;
        try {
          live = await agent.getStatus(s.slug);
        } catch {
          continue; // node unreachable: keep the last known status
        }
        // A sleeping server's container is simply stopped.
        if (s.status === "sleeping" && live === "stopped") continue;
        if (live === s.status) continue;
        // Only overwrite the status we read, so a concurrent start/stop/delete wins.
        await pool.query(
          `UPDATE servers SET status = $3 WHERE id = $1 AND status = $2 AND NOT billing_suspended`,
          [s.id, s.status, live]
        );
      }
    } catch (err) {
      log.warn({ err }, "status sync failed");
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(() => void tick(), CHECK_MS);
  void tick();
  return () => clearInterval(timer);
}
