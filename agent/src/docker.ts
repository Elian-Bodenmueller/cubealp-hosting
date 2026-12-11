import Docker from "dockerode";
import { PassThrough } from "node:stream";
import crypto from "node:crypto";
import { archiveInstallation, undoArchive, FileError } from "./files";
import { recreating } from "./maintenance";
import { makeRoomForCustomer } from "./priority";
import { containerMemoryMb, packRule } from "@mc-hosting/shared";
import type { AgentCreateServerRequest, ServerStatus } from "@mc-hosting/shared";

const docker = new Docker({ socketPath: "/var/run/docker.sock" });

const BIND_ADDRESS = process.env.BIND_ADDRESS || "0.0.0.0";
const MANAGED_LABEL = "mc-panel.managed";
const SERVER_ID_LABEL = "mc-panel.server-id";
// Old Minecraft versions don't run on new Java (and vice versa), so pick the
// image's Java variant from the requested version.
function imageFor(version: string): string {
  const [major = 0, minor = 0, patch = 0] = version.split(".").map(Number);
  // LATEST and the year-based versions (26.1+) need the newest Java the image ships.
  if (version === "LATEST" || major !== 1) return "itzg/minecraft-server:latest";
  if (minor < 17) return "itzg/minecraft-server:java8";
  if (minor < 20 || (minor === 20 && patch < 5)) return "itzg/minecraft-server:java17";
  return "itzg/minecraft-server:java21";
}

function containerName(slug: string) {
  return `mc-${slug}`;
}

function volumeName(slug: string) {
  return `mc-data-${slug}`;
}

// Modrinth slugs may contain dots ("create.ultimate", "minecraft-1.30-update"); the first character
// being alphanumeric keeps a slug from ever being "." or "..".
const MODPACK_SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,99}$/i;

// itzg/minecraft-server installs modpacks itself (loader, mods, configs) from
// these variables; VERSION narrows to the pack release for that Minecraft version.
function serverTypeEnv(req: AgentCreateServerRequest): string[] {
  const version = `VERSION=${req.version}`;
  if (!req.modpack) return [`TYPE=${req.type}`, version];
  if (!MODPACK_SLUG_RE.test(req.modpack.slug)) throw new Error("invalid modpack slug");
  const versionId = req.modpack.versionId;
  if (versionId && !/^[A-Za-z0-9]{1,32}$/.test(versionId)) throw new Error("invalid modpack version");
  if (req.modpack.source === "modrinth") {
    const env = ["TYPE=MODRINTH", `MODRINTH_MODPACK=${req.modpack.slug}`, version];
    // Pins the exact pack version the customer picked (otherwise: newest for VERSION).
    if (versionId) env.push(`MODRINTH_VERSION=${versionId}`);
    // Servers never use resource/shader packs; skipping them saves disk and avoids broken
    // downloads (Pokemon Elysium's CreateMon zip failed and stopped the whole install).
    // The rulebook (shared/src/packRules.ts) knows which client-only jars a tested pack wrongly
    // ships and which libraries it wrongly leaves out; apply that now instead of after a crash.
    // Pack-shipped jars come from the index and from overrides, so both get filtered.
    const rule = packRule("modrinth", req.modpack.slug);
    if (rule?.unsupported) throw new Error(`this modpack can't run on a server: ${rule.unsupported}`);
    const clientMods = (rule?.exclude || []).filter((name) => /^[\w.+-]{4,120}$/.test(name));
    const overrides = clientMods.flatMap((name) => {
      const glob = name.replace(/[^\w.-]/g, "*");
      // Leading "*" too: pack files may carry a prefix ("[钌] ruok-forge_….jar").
      return [`mods/*${glob}*`, `mods/*/*${glob}*`];
    });
    env.push(`MODRINTH_OVERRIDES_EXCLUSIONS=${["resourcepacks/**", "shaderpacks/**", ...overrides].join(",")}`);
    env.push(`MODRINTH_EXCLUDE_FILES=${["resourcepacks/", "shaderpacks/", ...clientMods].join(",")}`);
    const include = (rule?.forceInclude || []).filter((name) => /^[\w.+-]{2,120}$/.test(name));
    if (include.length) env.push(`MODRINTH_FORCE_INCLUDE_FILES=${include.join(",")}`);
    return env;
  }
  const key = process.env.CF_API_KEY;
  if (!key) throw new Error("CurseForge isn't configured on this node (CF_API_KEY missing)");
  const cf = ["TYPE=AUTO_CURSEFORGE", `CF_SLUG=${req.modpack.slug}`, `CF_API_KEY=${key}`, version];
  if (versionId) cf.push(`CF_FILE_ID=${versionId}`);
  return cf;
}

export async function createServer(req: AgentCreateServerRequest): Promise<void> {
  const image = imageFor(req.version);
  await docker.pull(image).then(
    (stream) =>
      new Promise((resolve, reject) => {
        docker.modem.followProgress(stream, (err: Error | null, res: unknown) =>
          err ? reject(err) : resolve(res)
        );
      })
  );

  await makeRoomForCustomer(req.slug, containerMemoryMb(req.memoryMb));
  const memoryBytes = containerMemoryMb(req.memoryMb) * 1024 * 1024;
  const nanoCpus = Math.round(req.cpuCores * 1e9);

  const container = await docker.createContainer({
    name: containerName(req.slug),
    Image: image,
    Env: [
      "EULA=TRUE",
      ...serverTypeEnv(req),
      // Start with half the heap and grow on demand, so idle servers hold less RAM.
      `INIT_MEMORY=${Math.round(req.memoryMb / 2)}M`,
      `MAX_MEMORY=${req.memoryMb}M`,
      "USE_AIKAR_FLAGS=true",
      "ENABLE_RCON=true",
      "RCON_PASSWORD=mcpanel-internal",
      // mc-router passes connections through untouched, so each server checks the
      // Microsoft login itself: real UUIDs, skins and chat signatures all work.
      "ONLINE_MODE=TRUE",
    ],
    Labels: {
      [MANAGED_LABEL]: "true",
      [SERVER_ID_LABEL]: req.serverId,
    },
    HostConfig: {
      Memory: memoryBytes,
      MemorySwap: memoryBytes,
      NanoCpus: nanoCpus,
      // On nodes shared with other services (the panel box), the kernel should
      // kill a Minecraft server before the website/database if RAM runs out.
      OomScoreAdj: Number(process.env.MC_OOM_SCORE_ADJ || 0),
      RestartPolicy: { Name: "unless-stopped" },
      Binds: [`${volumeName(req.slug)}:/data`],
      PortBindings: {
        "25565/tcp": [{ HostIp: BIND_ADDRESS, HostPort: String(req.port) }],
      },
    },
    ExposedPorts: { "25565/tcp": {} },
  });

  await container.start();
}

export async function startServer(slug: string): Promise<void> {
  const container = docker.getContainer(containerName(slug));
  const info = await container.inspect().catch(() => null);
  if (info && !info.State.Running) {
    await makeRoomForCustomer(slug, Math.round((info.HostConfig.Memory || 0) / 1024 / 1024));
  }
  await container.start().catch(ignoreIfState("already started"));
}

export async function recreateServer(req: AgentCreateServerRequest): Promise<{ archivePath: string }> {
  if (recreating.has(req.slug)) throw new FileError(409, "server recreation is already running");
  // Validate before stopping anything or moving customer files.
  serverTypeEnv(req);
  recreating.add(req.slug);
  const original = docker.getContainer(containerName(req.slug));
  const archiveId = `recreate-${crypto.randomUUID()}`;
  let archived = false;
  let renamed = false;
  let wasRunning = false;
  try {
    const info = await original.inspect();
    if (info.Config.Labels?.[MANAGED_LABEL] !== "true" || info.Config.Labels?.[SERVER_ID_LABEL] !== req.serverId) {
      throw new FileError(409, "server container identity mismatch");
    }
    if (info.HostConfig.Memory !== containerMemoryMb(req.memoryMb) * 1024 * 1024) {
      throw new FileError(409, "recreation must preserve the current RAM allocation");
    }
    wasRunning = info.State.Running;
    await stopServer(req.slug);
    const archivePath = await archiveInstallation(req.slug, archiveId);
    archived = true;
    await original.rename({ name: `${containerName(req.slug)}-${archiveId}` });
    renamed = true;
    await createServer(req);
    // Keep the stopped original container and every file for manual recovery.
    return { archivePath };
  } catch (err) {
    if (renamed) {
      // Removing only the replacement container never removes its data volume.
      await docker.getContainer(containerName(req.slug)).remove({ force: true }).catch(() => undefined);
    }
    if (archived) await undoArchive(req.slug, archiveId);
    if (renamed) await original.rename({ name: containerName(req.slug) });
    if (wasRunning) await original.start().catch(() => undefined);
    throw err;
  } finally { recreating.delete(req.slug); }
}

export async function stopServer(slug: string): Promise<void> {
  const container = docker.getContainer(containerName(slug));
  await container.stop({ t: 30 }).catch(ignoreIfState("already stopped"));
}

// Only "already gone" (404) or "already stopped" (304) are fine. Swallowing every error let a
// failed delete report success: the panel marked the server deleted while it kept running.
const ignoreGone = (codes: number[]) => (err: { statusCode?: number }) => {
  if (!codes.includes(err.statusCode ?? 0)) throw err;
};

export async function deleteServer(slug: string): Promise<void> {
  const container = docker.getContainer(containerName(slug));
  await container.stop({ t: 30 }).catch(ignoreGone([304, 404]));
  await container.remove({ force: true }).catch(ignoreGone([404]));
  await docker.getVolume(volumeName(slug)).remove().catch(ignoreGone([404]));
}

export async function sendCommand(slug: string, command: string): Promise<string> {
  const container = docker.getContainer(containerName(slug));
  const exec = await container.exec({
    Cmd: ["rcon-cli", command],
    AttachStdout: true,
    AttachStderr: true,
  });
  const stream = await exec.start({});
  return new Promise((resolve) => {
    let output = "";
    const out = new PassThrough();
    out.on("data", (chunk: Buffer) => (output += chunk.toString("utf8")));
    docker.modem.demuxStream(stream, out, out);
    stream.on("end", () => resolve(output.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").trim()));
  });
}

export async function restartServer(slug: string): Promise<void> {
  const container = docker.getContainer(containerName(slug));
  await container.restart({ t: 30 });
}

export interface ServerStats {
  status: ServerStatus;
  cpuPercent: number;
  memoryMb: number;
  memoryLimitMb: number;
  startedAt: string | null;
}

// Big modpacks need well over the image's health-check grace period for their first start
// (download, install, world generation). Until then "unhealthy" just means "not ready yet".
const FIRST_START_GRACE_MS = 30 * 60 * 1000;

export function containerStateStatus(
  state: { Running: boolean; Restarting?: boolean; StartedAt?: string; Health?: { Status: string } },
  restartCount = 0
): ServerStatus {
  // Several crashes in a row is a crash loop, not a slow start.
  if (restartCount >= 3 && state.Health?.Status !== "healthy") return "error";
  if (state.Restarting) return "starting";
  if (!state.Running) return "stopped";
  if (state.Health?.Status === "starting") return "starting";
  if (state.Health?.Status === "unhealthy") {
    const startedMs = state.StartedAt ? Date.parse(state.StartedAt) : 0;
    return startedMs && Date.now() - startedMs < FIRST_START_GRACE_MS ? "starting" : "error";
  }
  return "running";
}

export async function getStats(slug: string): Promise<ServerStats> {
  const container = docker.getContainer(containerName(slug));
  let info;
  try {
    info = await container.inspect();
  } catch {
    return { status: "deleted", cpuPercent: 0, memoryMb: 0, memoryLimitMb: 0, startedAt: null };
  }
  const limitMb = Math.round((info.HostConfig.Memory || 0) / 1024 / 1024);
  if (!info.State.Running) {
    return { status: "stopped", cpuPercent: 0, memoryMb: 0, memoryLimitMb: limitMb, startedAt: null };
  }

  const s = (await container.stats({ stream: false })) as any;
  const cpuDelta = s.cpu_stats.cpu_usage.total_usage - (s.precpu_stats.cpu_usage?.total_usage || 0);
  const sysDelta = s.cpu_stats.system_cpu_usage - (s.precpu_stats.system_cpu_usage || 0);
  const cpus = s.cpu_stats.online_cpus || 1;
  const cpuPercent = sysDelta > 0 ? (cpuDelta / sysDelta) * cpus * 100 : 0;
  // Page cache counts toward "usage" but is reclaimable; subtract it like `docker stats` does.
  const cache = s.memory_stats.stats?.inactive_file ?? s.memory_stats.stats?.total_inactive_file ?? 0;
  const memoryMb = Math.round(((s.memory_stats.usage || 0) - cache) / 1024 / 1024);

  return {
    status: containerStateStatus(info.State, info.RestartCount),
    cpuPercent: Math.round(cpuPercent * 10) / 10,
    memoryMb,
    memoryLimitMb: limitMb,
    startedAt: info.State.StartedAt,
  };
}

export async function getStatus(slug: string): Promise<ServerStatus> {
  if (recreating.has(slug)) return "provisioning";
  try {
    const container = docker.getContainer(containerName(slug));
    const info = await container.inspect();
    return containerStateStatus(info.State, info.RestartCount);
  } catch {
    return "deleted";
  }
}

export function streamLogs(slug: string, onData: (line: string) => void): () => void {
  const container = docker.getContainer(containerName(slug));
  let destroyed = false;
  let activeStream: NodeJS.ReadableStream & { destroy?: () => void } = undefined as never;

  container
    .logs({ follow: true, stdout: true, stderr: true, tail: 100 })
    .then((stream) => {
      const readable = stream as NodeJS.ReadableStream & { destroy?: () => void };
      if (destroyed) {
        readable.destroy?.();
        return;
      }
      activeStream = readable;
      // Non-TTY container logs are multiplexed (8-byte frame header per chunk);
      // demux into plain text before forwarding.
      const out = new PassThrough();
      out.on("data", (chunk: Buffer) => onData(chunk.toString("utf8")));
      docker.modem.demuxStream(readable, out, out);
    })
    .catch(() => undefined);

  return () => {
    destroyed = true;
    activeStream?.destroy?.();
  };
}

function ignoreIfState(_reason: string) {
  return (err: Error & { statusCode?: number }) => {
    if (err.statusCode === 304) return; // already in desired state
    throw err;
  };
}
