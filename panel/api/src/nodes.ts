// Machines that run customer Minecraft servers. Configured with NODES in .env:
//   NODES=[{"id":"home","host":"100.64.0.10","budgetMb":8448},
//          {"id":"hetzner","host":"100.64.0.11","budgetMb":2816}]
// `host` is the node's Tailscale IP: the agent listens on host:7700 and the
// Minecraft containers on host:<port>, both reachable only over Tailscale.
// `budgetMb` caps the RAM (container limits incl. JVM overhead) Minecraft may
// use there, leaving the rest for whatever else runs on that machine.
// Without NODES, the older single-node settings are used.

export interface NodeConfig {
  id: string;
  host: string;
  agentUrl: string;
  budgetMb: number;
}

function load(): NodeConfig[] {
  if (process.env.NODES) {
    const raw = JSON.parse(process.env.NODES) as { id: string; host: string; budgetMb: number; agentPort?: number }[];
    if (!Array.isArray(raw) || !raw.length) throw new Error("NODES must be a non-empty JSON array");
    return raw.map((n) => {
      if (!/^[a-z0-9-]{1,32}$/.test(n.id) || !n.host || !(n.budgetMb > 0)) throw new Error(`invalid node in NODES: ${JSON.stringify(n)}`);
      return { id: n.id, host: n.host, budgetMb: n.budgetMb, agentUrl: `http://${n.host}:${n.agentPort || 7700}` };
    });
  }
  const host = process.env.AGENT_TAILSCALE_IP;
  const agentUrl = process.env.AGENT_BASE_URL;
  if (!host || !agentUrl) throw new Error("set NODES (or AGENT_BASE_URL + AGENT_TAILSCALE_IP)");
  return [{ id: "home", host, agentUrl, budgetMb: Number(process.env.NODE_MEMORY_BUDGET_MB || 6144) }];
}

export const NODES = load();
export const DEFAULT_NODE = NODES[0];

export function getNode(id: string | null | undefined): NodeConfig {
  return NODES.find((n) => n.id === id) || DEFAULT_NODE;
}

export const LARGEST_NODE_BUDGET_MB = Math.max(...NODES.map((n) => n.budgetMb));
