import os from "node:os";
import fs from "node:fs/promises";

const VOLUMES_ROOT = process.env.VOLUMES_ROOT || "/volumes";

// Containers see the host's /proc/meminfo and load average, so these are
// whole-machine numbers, including everything else running on the home server.
export async function nodeStats() {
  const disk = await fs.statfs(VOLUMES_ROOT);
  return {
    memoryTotalMb: Math.round(os.totalmem() / 1024 / 1024),
    memoryAvailableMb: Math.round(os.freemem() / 1024 / 1024),
    cpuCores: os.cpus().length,
    loadAverage: os.loadavg().map((l) => Math.round(l * 100) / 100),
    diskTotalGb: Math.round((disk.blocks * disk.bsize) / 1e9),
    diskFreeGb: Math.round((disk.bavail * disk.bsize) / 1e9),
    uptimeSeconds: Math.round(os.uptime()),
  };
}
