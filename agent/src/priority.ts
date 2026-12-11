// Customer servers always win RAM over our own background jobs on this node: the pack lab's
// test servers (mc-lab-*) and the opportunity scout's local AI model. Before a customer server
// is created or started and RAM is short, test servers are removed and a flag file tells the
// background jobs (outside this container) to free memory and stay paused.
import fs from "node:fs/promises";
import path from "node:path";
import Docker from "dockerode";

const docker = new Docker({ socketPath: "/var/run/docker.sock" });
const MANAGED_LABEL = "mc-panel.managed";
// ${HOME}/mc-backups on the host; the pack lab and scout watch this file.
export const PRIORITY_FLAG = path.join(process.env.BACKUPS_ROOT || "/backups", ".customer-priority");
const HEADROOM_MB = 512;

async function memAvailableMb(): Promise<number> {
  const info = await fs.readFile("/proc/meminfo", "utf8");
  const match = info.match(/^MemAvailable:\s+(\d+)/m);
  return match ? Math.round(Number(match[1]) / 1024) : 0;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function makeRoomForCustomer(slug: string, neededMb: number): Promise<void> {
  if (slug.startsWith("lab-")) return; // a test server never evicts anything
  if ((await memAvailableMb()) >= neededMb + HEADROOM_MB) return;

  await fs.writeFile(PRIORITY_FLAG, `${Date.now()} ${slug}\n`).catch(() => undefined);
  const list = await docker.listContainers({ all: true, filters: { label: [`${MANAGED_LABEL}=true`] } });
  for (const c of list) {
    const name = c.Names.find((n) => n.startsWith("/mc-lab-"));
    if (!name) continue;
    const container = docker.getContainer(c.Id);
    await container.remove({ force: true }).catch(() => undefined);
    await docker.getVolume(`mc-data-${name.slice("/mc-".length)}`).remove().catch(() => undefined);
  }
  // The pack lab's watcher unloads the AI model within ~10 s; wait briefly for the RAM.
  for (let i = 0; i < 6 && (await memAvailableMb()) < neededMb + HEADROOM_MB; i++) await sleep(5000);
}
