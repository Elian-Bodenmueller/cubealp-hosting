// Self-repair for two common modpack packaging bugs that make a server crash-loop:
// 1. the pack marks a library as "client only", the installer leaves it out, and a
//    server mod depends on it (Prominence II / Homestead ship athena that way)
//    -> recreate with that mod force-included;
// 2. the pack marks a client-only mod as server-compatible and Forge refuses to load
//    it on a dedicated server (Create+ 5.2.1b ships "Barista") -> exclude that jar.
import Docker from "dockerode";
import type { FastifyBaseLogger } from "fastify";
import { recreating } from "./maintenance";

const docker = new Docker({ socketPath: "/var/run/docker.sock" });
const MANAGED_LABEL = "mc-panel.managed";
const REPAIRS_LABEL = "mc-panel.pack-repairs";
const MAX_REPAIRS = 5; // packs with several client-only mods need one round each
const CHECK_EVERY_MS = 60_000;

// Fabric: "Mod 'Chipped' (chipped) 3.0.7 requires version 3.1.1 or later of athena, which is missing!"
const FABRIC_MISSING = /requires [^\n]*? of ([a-z0-9_.-]+), which is missing/gi;
// (Neo)Forge: "Mod ID: 'athena', Requested by: 'chipped', Expected range: ..."
const FORGE_MISSING = /Mod ID: '([a-z0-9_.-]+)', Requested by:/gi;
// Forge/NeoForge: "Attempted to load class com/ewyboy/barista/cleint/Keybindings for invalid dist DEDICATED_SERVER"
const CLIENT_CLASS = /Attempted to load class ([A-Za-z0-9_$/]+) for invalid dist DEDICATED_SERVER/g;
const NOT_A_MOD = new Set(["minecraft", "java", "fabricloader", "forge", "neoforge", "fml", "javafml"]);
const MOD_ID_RE = /^[a-z0-9][a-z0-9_.-]{1,63}$/;

// Non-TTY container logs come in 8-byte-header frames.
function demux(buf: Buffer): string {
  let out = "";
  let i = 0;
  while (i + 8 <= buf.length) {
    const len = buf.readUInt32BE(i + 4);
    out += buf.subarray(i + 8, i + 8 + len).toString("utf8");
    i += 8 + len;
  }
  return out;
}

export function missingMods(log: string): string[] {
  const ids = new Set<string>();
  for (const re of [FABRIC_MISSING, FORGE_MISSING]) {
    for (const m of log.matchAll(re)) {
      const id = m[1].toLowerCase();
      if (MOD_ID_RE.test(id) && !NOT_A_MOD.has(id)) ids.add(id);
    }
  }
  return [...ids];
}

// Vanilla, loader and library code: never the culprit, never excluded.
const PLATFORM = /^(java|javax|jdk|sun|net\/minecraft|com\/mojang|net\/minecraftforge|net\/neoforged|cpw|org\/spongepowered|net\/fabricmc|org\/quiltmc|org\/lwjgl|org\/apache|com\/google|io\/netty|it\/unimi|org\/slf4j|kotlin|scala|com\/llamalad7)\//;
const CLIENT_ONLY_CLASS = /NoClassDefFoundError: (?:org\/lwjgl|net\/minecraft\/client|com\/mojang\/blaze3d|net\/fabricmc\/fabric\/api\/client)|ClassNotFoundException: (?:org\.lwjgl|net\.minecraft\.client|net\.fabricmc\.fabric\.api\.client)|Attempted to load class \S+ for invalid dist DEDICATED_SERVER/;

const pkg = (path: string) => {
  const parts = path.split("/");
  return parts.length >= 4 && !PLATFORM.test(path) ? parts.slice(0, 3).join("/") + "/" : "";
};

// Loader/runtime jars that show up in stack traces but are never the culprit.
const PLATFORM_JAR = /^(fabric-loader|fabric-server|forge-|fmlcore|fmlloader|javafmllanguage|lowcodelanguage|mclanguage|neoforge|minecraft|server-|mixin|sponge-mixin|modlauncher|bootstraplauncher|securejarhandler|quilt-loader|eventbus|coremods|accesstransformers|mergetool|jarjar|spi-)/;

// Jars named in Fabric-style frames: "at net.fabricmc.telepistons.Telepistons.onInitialize(...) ~[telepistons-1.1.3-1.20.jar:?]"
export function clientFrameJars(log: string): string[] {
  const jars = new Set<string>();
  const lines = log.split("\n");
  lines.forEach((line, i) => {
    if (!CLIENT_ONLY_CLASS.test(line)) return;
    for (const frame of lines.slice(i + 1, i + 40)) {
      const jar = frame.match(/^\s*at .*~\[([\w.+-]+\.jar)[:%]/)?.[1];
      if (jar && !PLATFORM_JAR.test(jar)) { jars.add(jar); break; }
    }
  });
  return [...jars];
}

// Package prefixes of mod code that made a dedicated server touch client-only classes:
// the class named in the error (when it is mod code) and the first mod frame of the stack trace.
export function clientPackages(log: string): string[] {
  const packages = new Set<string>();
  for (const m of log.matchAll(CLIENT_CLASS)) {
    const p = pkg(m[1]);
    if (p) packages.add(p);
  }
  const lines = log.split("\n");
  lines.forEach((line, i) => {
    if (!CLIENT_ONLY_CLASS.test(line)) return;
    for (const frame of lines.slice(i + 1, i + 40)) {
      const at = frame.match(/^\s*at (?:.*\/)?([a-zA-Z_][\w$]*(?:\.[\w$]+)+)\.[\w$<>]+\(/);
      if (!at) continue;
      const p = pkg(at[1].replace(/\./g, "/"));
      if (p) { packages.add(p); break; }
    }
  });
  return [...packages];
}

// Client mods that bundle LWJGL (graphics) libraries name themselves as the jar-in-jar parent:
// Found library file "lwjgl-tinyexr-3.3.1.jar" [parent: reforgedplaymod-1.21.1-0.3.jar, locator: jarinjar]
export function lwjglParents(log: string): string[] {
  const jars = new Set<string>();
  for (const m of log.matchAll(/Found library file "lwjgl[^"]*\.jar" \[parent: ([\w.+-]+\.jar), locator: jarinjar\]/g)) jars.add(m[1]);
  return [...jars];
}

// Fabric names the culprit by mod id, a few lines before the client-only symptom:
// "... entrypoint 'main' provided by 'lilac'" / "Caused by: ... Cannot load class ...ClientTickEvents in environment type SERVER"
// "Mixin prepare for mod holdmyitems failed ... in environment type SERVER", "Attach error for x.mixins.json:... from mod spb-revamped"
const MOD_REF = /entrypoint (?:stage )?'[^']+' (?:due to errors, )?provided by '([a-z0-9_-]+)'|Mixin prepare for mod ([a-z0-9_-]+) failed|Attach error for \S+ from mod ([a-z0-9_-]+)/g;
// On a dedicated server every missing intermediary class (net.minecraft.class_310) is a client class.
const CLIENT_SIGNAL = /in environment type SERVER|HeadlessException|(?:ClassNotFoundException: |NoClassDefFoundError: )net[./]minecraft[./](?:class_\d+|client)\b/;
const NOT_CLIENT_MOD = new Set([...NOT_A_MOD, "fabric-api", "fabric", "c2me", "libjf-base", "lithium", "modernfix"]);

export function clientModIds(log: string): string[] {
  const ids = new Set<string>();
  const lines = log.split("\n");
  lines.forEach((line, i) => {
    const refs = [...line.matchAll(MOD_REF)];
    if (!refs.length) return;
    const m = refs[refs.length - 1];
    const id = m[1] || m[2] || m[3];
    if (NOT_CLIENT_MOD.has(id)) return;
    // A mixin that cannot attach because a class is missing: the cause follows the stack trace.
    const attach = Boolean(m[3]);
    for (let j = i; j < Math.min(lines.length, i + (attach ? 60 : 15)); j++) {
      if (j > i && lines[j].search(MOD_REF) >= 0) break;
      if (CLIENT_SIGNAL.test(lines[j]) || (attach && /^Caused by: .*ClassNotFoundException/.test(lines[j]))) { ids.add(id); break; }
    }
  });
  return [...ids];
}

// Forge crash reports name the jar directly: "Mod File: /data/mods/combatsense-1.0.1.jar" ... "Exception message: ... invalid dist DEDICATED_SERVER"
export function crashReportJars(log: string): string[] {
  const jars = new Set<string>();
  const lines = log.split("\n");
  lines.forEach((line, i) => {
    const file = line.match(/^\s*Mod File: \/data\/(mods\/[^\n]+?\.jar)\s*$/)?.[1];
    if (!file) return;
    const block = lines.slice(i + 1, i + 7).join("\n");
    if (/Exception message: [^\n]*(invalid dist DEDICATED_SERVER|net[./]minecraft[./]client|ConfigGui)|Caused by \d+: [^\n]*net[./]minecraft[./]client/.test(block)) jars.add(file);
  });
  return [...jars];
}

// Forge 1.12: "Found a duplicate mod craftstudioapi at [./mods/1.12.2/CraftStudio-1.0.0.93.jar, ./mods/CraftStudioAPI-universal-1.0.1.95.jar]"
// Drop the top-level copy: the one in a version subfolder is a contained dependency Forge
// re-extracts on every start (Supernova Empires 2), so removing it never sticks.
export function duplicateJars(log: string): string[] {
  const jars = new Set<string>();
  for (const m of log.matchAll(/Found a duplicate mod \S+ at \[([^\]]+)\]/g)) {
    const paths = m[1].split(",").map((p) => p.trim().replace(/^(\/data\/)?\.\//, ""));
    jars.add(paths.find((p) => /^mods\/[^/]+$/.test(p)) || paths[0]);
  }
  return [...jars];
}

// Performance mods a server runs fine without. Another mod's preLaunch code can load a class
// before their mixin applies ("... from mod modernfix target net.minecraft.class_2960 was
// loaded too early", Hollow Knight: c2me; Undertale: libjf) - then dropping them is the fix.
const OPTIONAL_PERF = new Set(["modernfix", "lithium", "ferritecore", "c2me", "krypton", "memoryleakfix", "smoothboot", "noisium", "vmp", "starlight"]);

export function tooEarlyPerfMods(log: string): string[] {
  const ids = new Set<string>();
  for (const m of log.matchAll(/MixinTargetAlreadyLoadedException: Critical problem: \S+ from mod ([a-z0-9_-]+) target \S+ was loaded too early/g)) {
    if (OPTIONAL_PERF.has(m[1])) ids.add(m[1]);
  }
  return [...ids];
}

// MODRINTH_EXCLUDE_FILES takes partial names; pick a part without spaces, brackets or commas.
// A part that is little more than ".jar" would match every mod (Chocolate Modpack lost all of
// them): such a jar can't be targeted safely, so it gets no token and is left alone.
const safeToken = (path: string) => {
  const part = (path.split("/").pop() || "").split(/[^\w.+-]/).filter(Boolean).pop() || "";
  return part.endsWith(".jar") && /[A-Za-z0-9]{3}/.test(part.slice(0, -4)) ? part : "";
};

// The overrides matcher is pattern based; "+" in "Fastquit-3.0.2+1.18.2forge.jar" made it miss.
// Wildcard every character outside [\w.-] and match the jar in mods/ or a version subfolder.
const overridesPatterns = (token: string) => {
  const glob = token.replace(/[^\w.-]/g, "*");
  // Leading "*": pack files may carry a prefix ("[钌] ruok-forge_….jar" in NRG).
  return [`mods/*${glob}`, `mods/*/*${glob}`];
};

async function execOutput(container: Docker.Container, cmd: string[]): Promise<string> {
  const exec = await container.exec({ Cmd: cmd, AttachStdout: true, AttachStderr: true });
  const stream = await exec.start({});
  const chunks: Buffer[] = [];
  await new Promise<void>((resolve) => {
    stream.on("data", (c: Buffer) => chunks.push(c));
    stream.on("end", () => resolve());
    setTimeout(resolve, 60_000);
  });
  return demux(Buffer.concat(chunks));
}

type Shell = (script: string) => Promise<string>;

// Runs a shell script against the server's /data. A crash-looping container is only up for
// ~30 s per attempt and Docker's restart backoff keeps growing, so waiting for it to be running
// often missed every window (Chocolate Modpack, bmc3). When it is down, a short-lived helper from
// the same image mounts the same volume instead: no network, small memory cap, no panel label.
function serverShell(container: Docker.Container, info: Docker.ContainerInspectInfo, writable = false): Shell {
  return async (script) => {
    if (info.State.Running) return execOutput(container, ["sh", "-c", script]);
    const data = (info.Mounts || []).find((m) => m.Destination === "/data");
    if (!data) return "";
    const helper = await docker.createContainer({
      Image: info.Config.Image,
      Entrypoint: ["sh", "-c", script],
      HostConfig: {
        Mounts: [{ Type: data.Type === "volume" ? "volume" : "bind", Source: data.Name || data.Source, Target: "/data", ReadOnly: !writable }],
        NetworkMode: "none",
        Memory: 256 * 1024 * 1024,
      },
    });
    try {
      await helper.start();
      await Promise.race([helper.wait(), new Promise((r) => setTimeout(r, 60_000))]);
      return demux((await helper.logs({ stdout: true, stderr: true })) as unknown as Buffer);
    } finally {
      await helper.remove({ force: true }).catch(() => undefined);
    }
  };
}

// Jar file names (in /data/mods) that contain one of the given class packages.
async function jarsContaining(shell: Shell, packages: string[]): Promise<string[]> {
  if (!packages.length) return [];
  const pattern = packages.map((p) => p.replace(/[^A-Za-z0-9_/$]/g, "")).join("|");
  const out = await shell(`for f in /data/mods/*.jar; do unzip -l "$f" 2>/dev/null | grep -qE "(${pattern})" && basename "$f"; done; true`);
  return out.split("\n").map((l) => l.trim()).filter((l) => /^[\w.+-]+\.jar$/.test(l));
}

// Jar file names whose own mod metadata declares one of the given mod ids.
async function jarsWithModId(shell: Shell, ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const alt = ids.join("|");
  const out = await shell(`for f in /data/mods/*.jar; do unzip -p "$f" fabric.mod.json quilt.mod.json META-INF/mods.toml META-INF/neoforge.mods.toml 2>/dev/null | grep -qE '"id"[[:space:]]*:[[:space:]]*"(${alt})"|modId[[:space:]]*=[[:space:]]*"(${alt})"' && basename "$f"; done; true`);
  return out.split("\n").map((l) => l.trim()).filter((l) => l.endsWith(".jar") && !l.includes("/"));
}

// A big Forge pack prints thousands of loading lines per start. After a crash the container restarts
// at once, so the crash report soon scrolls out of a short log tail and the culprit was never seen
// (CIT Resewn in A Very Frank Christmas, Better Clouds in Alaskan Wilderness Reimagined). Read a long
// tail and look at the last start attempt that actually failed, not the restart now loading.
const FAILED_ATTEMPT = /Crash report saved|Mod Loading has failed|has failed to load correctly|A mod crashed on startup|Failed to start the minecraft server|Exception in thread "main"|which is missing|Missing or unsupported mandatory dependencies/;

export function lastFailedAttempt(log: string): string {
  const attempts = log.split("[init] Running as uid");
  for (let i = attempts.length - 1; i >= 0; i--) if (FAILED_ATTEMPT.test(attempts[i])) return attempts[i];
  return log;
}

const envValue =(env: string[], key: string) => env.find((e) => e.startsWith(`${key}=`))?.slice(key.length + 1);

async function repair(id: string, log: FastifyBaseLogger) {
  const container = docker.getContainer(id);
  const info = await container.inspect();
  const name = info.Name.replace(/^\//, "");
  const slug = name.replace(/^mc-/, "");
  if (recreating.has(slug)) return;
  const env = info.Config.Env || [];
  if (envValue(env, "TYPE") !== "MODRINTH") return;
  // Only servers that keep crashing; a healthy restart has nothing to fix.
  if (info.State.Running && info.RestartCount < 1) return;
  // Stopped cleanly (owner or idle sleeper): nothing is crashing.
  if (!info.State.Running && !info.State.Restarting && info.State.ExitCode === 0 && info.RestartCount < 1) return;
  const repairs = Number(info.Config.Labels?.[REPAIRS_LABEL] || 0);
  if (repairs >= MAX_REPAIRS) return;

  const logs = lastFailedAttempt(demux((await container.logs({ stdout: true, stderr: true, tail: 8000 })) as unknown as Buffer));
  const already = (envValue(env, "MODRINTH_FORCE_INCLUDE_FILES") || "").split(",").filter(Boolean);
  const add = missingMods(logs).filter((m) => !already.includes(m));
  // Folder entries ("resourcepacks/") and rulebook name parts ("atlas-client-") stay; a token an
  // older repair made too broad (".jar") goes.
  const excluded = (envValue(env, "MODRINTH_EXCLUDE_FILES") || "").split(",")
    .filter((t) => t.endsWith("/") || (/^[\w.+-]{4,120}$/.test(t) && /[A-Za-z0-9]{3}/.test(t.replace(/\.jar$/, ""))));
  const shell = serverShell(container, info);
  const found = await jarsContaining(shell, clientPackages(logs)).catch(() => []);
  const byId = await jarsWithModId(shell, [...clientModIds(logs), ...tooEarlyPerfMods(logs)]).catch(() => []);
  // Paths relative to /data; the exclusion is a filename part the installer matches.
  const paths = [
    ...[...found, ...byId, ...lwjglParents(logs), ...clientFrameJars(logs)].map((j) => `mods/${j}`),
    ...crashReportJars(logs),
    ...duplicateJars(logs),
  ];
  const removals = [...new Map(paths.map((p) => [safeToken(p), p] as const)).entries()]
    .filter(([token]) => token.endsWith(".jar") && !excluded.includes(token));
  const clientJars = removals.map(([token]) => token);
  if (!add.length && !clientJars.length) return;

  const newEnv = env
    .filter((e) => !/^MODRINTH_(FORCE_INCLUDE_FILES|FORCE_SYNCHRONIZE|EXCLUDE_FILES|OVERRIDES_EXCLUSIONS)=/.test(e))
    .concat([
      ...(already.length || add.length ? [`MODRINTH_FORCE_INCLUDE_FILES=${[...already, ...add].join(",")}`] : []),
      ...(excluded.length || clientJars.length ? [`MODRINTH_EXCLUDE_FILES=${[...excluded, ...clientJars].join(",")}`] : []),
      ...(clientJars.length || envValue(env, "MODRINTH_OVERRIDES_EXCLUSIONS")
        ? [`MODRINTH_OVERRIDES_EXCLUSIONS=${[envValue(env, "MODRINTH_OVERRIDES_EXCLUSIONS"), ...clientJars.flatMap(overridesPatterns)].filter(Boolean).join(",")}`]
        : []),
      "MODRINTH_FORCE_SYNCHRONIZE=true",
    ]);
  // An excluded jar that is already installed must go too; it is client-only, so nothing is lost.
  const quoted = removals.map(([, path]) => path).filter((p) => /^mods\//.test(p) && !p.includes(".."))
    .map((p) => `'/data/${p.replace(/'/g, "'\\''")}'`);
  if (quoted.length) await serverShell(container, info, true)(`rm -f ${quoted.join(" ")}`).catch(() => undefined);

  recreating.add(slug);
  const backupName = `${name}-repair-${Date.now()}`;
  try {
    await container.stop({ t: 20 }).catch(() => undefined);
    await container.rename({ name: backupName });
    try {
      const replacement = await docker.createContainer({
        name,
        Image: info.Config.Image,
        Env: newEnv,
        Labels: { ...info.Config.Labels, [REPAIRS_LABEL]: String(repairs + 1) },
        ExposedPorts: info.Config.ExposedPorts,
        HostConfig: info.HostConfig,
      });
      await replacement.start();
    } catch (err) {
      await docker.getContainer(name).remove({ force: true }).catch(() => undefined);
      await container.rename({ name });
      await container.start().catch(() => undefined);
      throw err;
    }
    // The data volume is shared by name, so removing the old container keeps all files.
    await container.remove({ force: true }).catch(() => undefined);
    log.warn({ slug, added: add, excludedClientJars: clientJars }, "modpack repair: fixed pack's client/server mod flags");
  } finally {
    recreating.delete(slug);
  }
}

export function startPackRepair(log: FastifyBaseLogger): void {
  setInterval(async () => {
    try {
      const list = await docker.listContainers({ all: true, filters: { label: [`${MANAGED_LABEL}=true`] } });
      for (const c of list) {
        if (!c.Names.some((n) => /^\/mc-[a-z0-9-]+$/.test(n))) continue;
        // Retained copies (…-rollback-<ts>, …-repair-<ts>, …-recreate-<uuid>) stay stopped; repairing
        // one recreated and started it, and the deleted pack then crash-looped for hours.
        if (c.Names.some((n) => /-(rollback|repair|recreate)-/.test(n))) continue;
        await repair(c.Id, log).catch((err) => log.error({ err, id: c.Id }, "modpack repair failed"));
      }
    } catch (err) {
      log.error({ err }, "modpack repair scan failed");
    }
  }, CHECK_EVERY_MS);
}
