import { PLANS, containerMemoryMb, getPlan } from "@mc-hosting/shared";
import { pool } from "./db";
import { NODES, type NodeConfig } from "./nodes";

// Idle servers sleep, so not all booked servers run at once. Sales may book up
// to OVERBOOK x the RAM cap; servers that are actually awake must still fit the
// real cap (awakeFreeMb), which wake-ups and new servers are checked against.
export const OVERBOOK = Math.max(1, Number(process.env.NODE_OVERBOOK || 1));
const bookable = (node: NodeConfig) => Math.floor(node.budgetMb * OVERBOOK);

export const TOTAL_BUDGET_MB = NODES.reduce((sum, n) => sum + bookable(n), 0);

function planContainerMb(planId: string): number {
  try {
    return containerMemoryMb(getPlan(planId).memoryMb);
  } catch {
    return 0;
  }
}

export interface NodeRoom {
  node: NodeConfig;
  allocatedMb: number; // existing servers
  freeMb: number; // after existing servers AND paid-but-unused slots
}

// Free RAM per node. Existing servers count where they run. Every paying
// customer without a server yet also holds a slot for their first server; those
// are placed best-fit (largest first), so a paid slot can't be sold twice.
// `excludeUserId` leaves out that user's own pending slot (they're about to use it).
export async function nodeRoom(excludeUserId?: string): Promise<NodeRoom[]> {
  const used = await pool.query(
    "SELECT node_id, COALESCE(SUM(host_memory_mb), 0) AS used FROM servers WHERE status != 'deleted' GROUP BY node_id"
  );
  const rooms: NodeRoom[] = NODES.map((node) => {
    const allocated = Number(used.rows.find((r) => r.node_id === node.id)?.used || 0);
    return { node, allocatedMb: allocated, freeMb: bookable(node) - allocated };
  });

  const pending = await pool.query(
    `SELECT u.id, u.plan_id FROM users u
     WHERE u.plan_id <> 'none' AND NOT u.is_admin
       AND NOT EXISTS (SELECT 1 FROM servers s WHERE s.owner_id = u.id AND s.status != 'deleted')`
  );
  const sizes = pending.rows
    .filter((u) => u.id !== excludeUserId)
    .map((u) => planContainerMb(u.plan_id))
    .filter((mb) => mb > 0)
    .sort((a, b) => b - a);
  for (const mb of sizes) {
    const fit = rooms.filter((r) => r.freeMb >= mb).sort((a, b) => a.freeMb - b.freeMb)[0];
    if (fit) fit.freeMb -= mb;
    // No fit = already oversold; the RAM-cap alert in monitoring will flag it.
  }
  return rooms;
}

// Best fit: the node with the least free room that still fits, so big gaps stay
// available for big plans.
export async function pickNode(sizeMb: number, excludeUserId?: string): Promise<NodeConfig | null> {
  const rooms = await nodeRoom(excludeUserId);
  const fit = rooms.filter((r) => r.freeMb >= sizeMb).sort((a, b) => a.freeMb - b.freeMb)[0];
  return fit?.node || null;
}

// Plans switched off until a node can really run them (DISABLED_PLANS=pro while no node has room for an
// awake 10.5 GB Pro server). Disabled plans show as sold out and checkout refuses them.
const DISABLED_PLANS = new Set((process.env.DISABLED_PLANS || "").split(",").map((s) => s.trim()).filter(Boolean));

// A plan can only be sold if some node could also run it awake (its real cap, not the overbooked one).
const runnable = (mb: number) => NODES.some((n) => n.budgetMb >= mb);

export async function planAvailable(planId: string, excludeUserId?: string): Promise<boolean> {
  const mb = planContainerMb(planId);
  return mb > 0 && !DISABLED_PLANS.has(planId) && runnable(mb) && (await pickNode(mb, excludeUserId)) !== null;
}

export async function availability(): Promise<Record<string, boolean>> {
  const rooms = await nodeRoom();
  return Object.fromEntries(
    PLANS.map((p) => {
      const mb = containerMemoryMb(p.memoryMb);
      return [p.id, !DISABLED_PLANS.has(p.id) && runnable(mb) && rooms.some((r) => r.freeMb >= mb)];
    })
  );
}

// Total RAM spoken for across all nodes (servers + paid-but-unused slots).
export async function committedMb(): Promise<number> {
  const rooms = await nodeRoom();
  return rooms.reduce((sum, r) => sum + (bookable(r.node) - r.freeMb), 0);
}

export const AWAKE_STATUSES = ["running", "starting", "provisioning", "stopping"];

// Real RAM left on a node for servers that are actually running right now.
export async function awakeFreeMb(nodeId: string, excludeServerId?: string): Promise<number> {
  const node = NODES.find((n) => n.id === nodeId);
  if (!node) return 0;
  const used = await pool.query(
    `SELECT COALESCE(SUM(host_memory_mb), 0) AS used FROM servers
     WHERE node_id = $1 AND status = ANY($2) AND ($3::uuid IS NULL OR id <> $3)`,
    [nodeId, AWAKE_STATUSES, excludeServerId || null]
  );
  return node.budgetMb - Number(used.rows[0].used);
}
