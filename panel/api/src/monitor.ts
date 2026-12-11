import fs from "node:fs/promises";
import Docker from "dockerode";
import type { FastifyBaseLogger } from "fastify";
import { pool } from "./db";
import * as agent from "./agentClient";
import { sendMail } from "./mailer";
import { PLANS, getPlan } from "@mc-hosting/shared";
import { NODES, getNode } from "./nodes";
import { TOTAL_BUDGET_MB, committedMb } from "./capacity";

const docker = new Docker({ socketPath: "/var/run/docker.sock" });
const DISCORD_WEBHOOK = process.env.ALERT_DISCORD_WEBHOOK_URL || "";
const ALERT_EMAIL = process.env.ALERT_EMAIL || "";
const ROUTER = process.env.ROUTER_CONTAINER_NAME || "mc-router";
const LOCAL_DISK_PATH = process.env.OFFSITE_BACKUP_DIR || "/offsite";
const CHECK_MS = 60 * 1000;
// Brief blips (Tailscale reconnects, container restarts) shouldn't page anyone.
const FAILURES_BEFORE_ALERT = 3;

interface Check {
  key: string;
  problem: string | null; // null = healthy
}

export async function notify(text: string, log: FastifyBaseLogger) {
  log.warn({ alert: text }, "monitoring alert");
  const jobs: Promise<unknown>[] = [];
  if (DISCORD_WEBHOOK) {
    jobs.push(
      fetch(DISCORD_WEBHOOK, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: text.slice(0, 1900) }),
      })
    );
  }
  if (ALERT_EMAIL) jobs.push(sendMail({ to: ALERT_EMAIL, subject: `Cubealp alert`, text }));
  const results = await Promise.allSettled(jobs);
  for (const r of results) if (r.status === "rejected") log.error(r.reason, "sending alert failed");
}

async function runChecks(): Promise<Check[]> {
  const checks: Check[] = [];

  const reachable = new Set<string>();
  for (const node of NODES) {
    const stats = await agent.nodeStats(node.id).catch(() => null);
    checks.push({
      key: `agent-${node.id}`,
      problem: stats ? null : `Node "${node.id}" (${node.host}) is unreachable (Tailscale down, machine off, or mc-agent crashed). Its customer servers are probably offline.`,
    });
    if (!stats) continue;
    reachable.add(node.id);
    const total = Number(stats.diskTotalGb);
    const pct = total ? Math.round(((total - Number(stats.diskFreeGb)) / total) * 100) : 0;
    checks.push({ key: `disk-${node.id}`, problem: pct > 85 ? `Node "${node.id}" disk is ${pct}% full (${stats.diskFreeGb} GB free).` : null });
  }

  const router = await docker.getContainer(ROUTER).inspect().catch(() => null);
  checks.push({ key: "router", problem: router?.State.Running ? null : "mc-router (the Minecraft entry point on :25565) is not running - nobody can join any server." });

  const local = await fs.statfs(LOCAL_DISK_PATH).catch(() => null);
  if (local) {
    const pct = Math.round(((local.blocks - local.bavail) / local.blocks) * 100);
    checks.push({ key: "panel-disk", problem: pct > 85 ? `Panel server (Hetzner) disk is ${pct}% full.` : null });
  }

  const servers = (await pool.query("SELECT slug, plan_id, node_id FROM servers WHERE status != 'deleted'")).rows;
  const over: string[] = [];
  for (const s of servers) {
    if (!reachable.has(getNode(s.node_id).id)) continue;
    const used = await agent.diskUsage(s.slug).catch(() => 0);
    let limitGb = PLANS[0].diskGb;
    try {
      limitGb = getPlan(s.plan_id).diskGb;
    } catch {
      // legacy plan id - smallest limit
    }
    if (used > limitGb * 1024 ** 3) over.push(`${s.slug} (${(used / 1024 ** 3).toFixed(1)} of ${limitGb} GB)`);
  }
  checks.push({ key: "server-disk", problem: over.length ? `Servers over their disk limit: ${over.join(", ")}.` : null });

  const committed = await committedMb();
  const pct = Math.round((committed / TOTAL_BUDGET_MB) * 100);
  checks.push({
    key: "ram-cap",
    problem: pct >= 90 ? `Minecraft capacity is ${pct}% committed (${committed} of ${TOTAL_BUDGET_MB} MB across all nodes) - plans will show as sold out.` : null,
  });

  return checks;
}

export function startMonitoring(log: FastifyBaseLogger): () => void {
  const failures = new Map<string, number>();
  const alerting = new Set<string>();

  const tick = async () => {
    let checks: Check[];
    try {
      checks = await runChecks();
    } catch (err) {
      log.error(err, "monitoring checks failed");
      return;
    }
    for (const { key, problem } of checks) {
      if (problem) {
        const n = (failures.get(key) || 0) + 1;
        failures.set(key, n);
        if (n >= FAILURES_BEFORE_ALERT && !alerting.has(key)) {
          alerting.add(key);
          await notify(`🔴 ${problem}`, log);
        }
      } else {
        failures.delete(key);
        if (alerting.delete(key)) await notify(`🟢 Resolved: ${key} is healthy again.`, log);
      }
    }
  };

  if (!DISCORD_WEBHOOK && !ALERT_EMAIL) {
    log.warn("monitoring runs but has nowhere to send alerts (set ALERT_DISCORD_WEBHOOK_URL or ALERT_EMAIL)");
  }
  const timer = setInterval(() => void tick(), CHECK_MS);
  return () => clearInterval(timer);
}
