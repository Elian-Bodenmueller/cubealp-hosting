import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

// The host's Docker volume directory is mounted here (see docker-compose.agent.yml),
// so server files are read/written directly instead of via `docker exec`, which
// also works while a server is stopped.
const VOLUMES_ROOT = process.env.VOLUMES_ROOT || "/volumes";
const MC_UID = 1000;
const MC_GID = 1000;
const MAX_EDIT_BYTES = 2 * 1024 * 1024;

const SLUG_RE = /^[a-z0-9-]{1,64}$/;

export class FileError extends Error {
  constructor(public statusCode: number, message: string) {
    super(message);
  }
}

export function serverDataRoot(slug: string): string {
  if (!SLUG_RE.test(slug)) throw new FileError(400, "invalid server");
  return path.join(VOLUMES_ROOT, `mc-data-${slug}`, "_data");
}

export async function archiveInstallation(slug: string, archiveId: string): Promise<string> {
  if (!/^[a-z0-9-]+$/.test(archiveId)) throw new FileError(400, "invalid archive");
  const root = serverDataRoot(slug);
  const archives = path.join(root, ".previous-installations");
  const info = await fs.lstat(archives).catch(() => null);
  if (info && (!info.isDirectory() || info.isSymbolicLink())) throw new FileError(409, "invalid archive directory");
  const space = await fs.statfs(root);
  if (space.bavail * space.bsize < 2 * 1024 ** 3 || 1 - space.bavail / space.blocks > 0.85) {
    throw new FileError(507, "not enough free disk space to preserve the previous installation and install another pack");
  }
  const archive = path.join(archives, archiveId);
  await fs.mkdir(archive, { recursive: true, mode: 0o700 });
  const moved: string[] = [];
  try {
    for (const entry of await fs.readdir(root)) {
      if (entry === ".previous-installations") continue;
      await fs.rename(path.join(root, entry), path.join(archive, entry));
      moved.push(entry);
    }
  } catch (err) {
    for (const entry of moved.reverse()) await fs.rename(path.join(archive, entry), path.join(root, entry));
    throw err;
  }
  return `.previous-installations/${archiveId}`;
}

export async function undoArchive(slug: string, archiveId: string): Promise<void> {
  const root = serverDataRoot(slug);
  const archive = path.join(root, ".previous-installations", archiveId);
  // Preserve any partially installed replacement as a separate archive too.
  const failed = path.join(root, ".previous-installations", `${archiveId}-failed`);
  await fs.mkdir(failed, { recursive: true, mode: 0o700 });
  for (const entry of await fs.readdir(root)) {
    if (entry !== ".previous-installations") await fs.rename(path.join(root, entry), path.join(failed, entry));
  }
  for (const entry of await fs.readdir(archive)) await fs.rename(path.join(archive, entry), path.join(root, entry));
}

// Resolves a user-supplied relative path inside the server's data folder and
// refuses anything that escapes it (../, absolute paths, symlinks out).
async function resolveSafe(slug: string, relPath: string): Promise<string> {
  const root = serverDataRoot(slug);
  const target = path.resolve(root, "." + path.posix.normalize("/" + (relPath || "")));
  if (target !== root && !target.startsWith(root + path.sep)) {
    throw new FileError(400, "path outside server folder");
  }
  try {
    const real = await fs.realpath(target);
    const realRoot = await fs.realpath(root);
    if (real !== realRoot && !real.startsWith(realRoot + path.sep)) {
      throw new FileError(400, "path outside server folder");
    }
  } catch (err) {
    if (err instanceof FileError) throw err;
    // Path doesn't exist yet (e.g. new file) - the lexical check above suffices.
  }
  return target;
}

// `du` over a big world takes seconds, so usage is cached briefly and adjusted
// by our own uploads in between.
const USAGE_TTL_MS = 5 * 60 * 1000;
const usageCache = new Map<string, { at: number; bytes: number }>();

export async function diskUsage(slug: string, fresh = false): Promise<number> {
  const cached = usageCache.get(slug);
  if (!fresh && cached && Date.now() - cached.at < USAGE_TTL_MS) return cached.bytes;
  const root = serverDataRoot(slug);
  const stat = await fs.stat(root).catch(() => null);
  if (!stat) throw new FileError(404, "server folder not found");
  const { stdout } = await run("du", ["-sb", root], { maxBuffer: 1024 * 1024 });
  const bytes = Number(stdout.split(/\s/)[0]) || 0;
  usageCache.set(slug, { at: Date.now(), bytes });
  return bytes;
}

function addUsage(slug: string, bytes: number) {
  const cached = usageCache.get(slug);
  if (cached) cached.bytes += bytes;
}

export const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;
const UPLOAD_NAME_RE = /^[^/\\\0]{1,255}$/;

// Streams an upload into a folder of the server. Writes to a temp file first so
// a cancelled or oversized upload never leaves a half-written plugin/world.
export async function uploadFile(
  slug: string,
  relDir: string,
  fileName: string,
  stream: NodeJS.ReadableStream & { truncated?: boolean },
  diskLimitBytes?: number
): Promise<{ name: string; size: number }> {
  const usedBefore = diskLimitBytes ? await diskUsage(slug) : 0;
  if (diskLimitBytes && usedBefore >= diskLimitBytes) {
    throw new FileError(413, "this server has used up its disk space - delete files or upgrade your plan");
  }
  const name = path.basename(fileName || "");
  if (!UPLOAD_NAME_RE.test(name) || name === "." || name === "..") {
    throw new FileError(400, "invalid file name");
  }
  const dir = await resolveSafe(slug, relDir);
  const stat = await fs.stat(dir).catch(() => null);
  if (!stat?.isDirectory()) throw new FileError(404, "folder not found");
  // Resolve symlinks on the folder itself so the file can't land outside the server.
  const realDir = await fs.realpath(dir);
  const realRoot = await fs.realpath(serverDataRoot(slug));
  if (realDir !== realRoot && !realDir.startsWith(realRoot + path.sep)) {
    throw new FileError(400, "path outside server folder");
  }

  const target = path.join(realDir, name);
  const tmp = path.join(realDir, `.upload-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const handle = await fs.open(tmp, "wx");
  let size = 0;
  try {
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (diskLimitBytes && usedBefore + size > diskLimitBytes) {
        throw new FileError(413, "this upload doesn't fit in the server's remaining disk space");
      }
      await handle.write(chunk);
    }
    await handle.close();
    if (stream.truncated || size > MAX_UPLOAD_BYTES) {
      throw new FileError(413, `file is larger than ${MAX_UPLOAD_BYTES / 1024 / 1024} MB`);
    }
    await fs.chown(tmp, MC_UID, MC_GID).catch(() => undefined);
    // rename replaces a symlink at the target itself instead of following it.
    await fs.rename(tmp, target);
    addUsage(slug, size);
    return { name, size };
  } catch (err) {
    await handle.close().catch(() => undefined);
    await fs.rm(tmp, { force: true });
    throw err;
  }
}

export interface FileEntry {
  name: string;
  isDir: boolean;
  size: number;
  modified: string;
}

export async function listDir(slug: string, relPath: string): Promise<FileEntry[]> {
  const dir = await resolveSafe(slug, relPath);
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    throw new FileError(404, "folder not found");
  }
  const result = await Promise.all(
    entries.map(async (e) => {
      const stat = await fs.lstat(path.join(dir, e.name)).catch(() => null);
      return {
        name: e.name,
        isDir: e.isDirectory(),
        size: stat?.size ?? 0,
        modified: stat?.mtime.toISOString() ?? "",
      };
    })
  );
  return result.sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name));
}

export async function readText(slug: string, relPath: string): Promise<string> {
  const file = await resolveSafe(slug, relPath);
  const stat = await fs.stat(file).catch(() => null);
  if (!stat || !stat.isFile()) throw new FileError(404, "file not found");
  if (stat.size > MAX_EDIT_BYTES) throw new FileError(413, "file too large to edit in the browser");
  const buf = await fs.readFile(file);
  if (buf.includes(0)) throw new FileError(415, "binary file - can't be edited as text");
  return buf.toString("utf8");
}

export async function writeText(slug: string, relPath: string, content: string): Promise<void> {
  if (Buffer.byteLength(content) > MAX_EDIT_BYTES) throw new FileError(413, "file too large");
  const file = await resolveSafe(slug, relPath);
  if (file === serverDataRoot(slug)) throw new FileError(400, "invalid file path");
  await fs.writeFile(file, content, "utf8");
  // Files written as root would become unwritable for the Minecraft process.
  await fs.chown(file, MC_UID, MC_GID).catch(() => undefined);
}

export async function makeDir(slug: string, relPath: string): Promise<void> {
  const dir = await resolveSafe(slug, relPath);
  await fs.mkdir(dir, { recursive: true });
  await fs.chown(dir, MC_UID, MC_GID).catch(() => undefined);
}

export async function remove(slug: string, relPath: string): Promise<void> {
  const target = await resolveSafe(slug, relPath);
  if (target === serverDataRoot(slug)) throw new FileError(400, "can't delete the server root");
  await fs.rm(target, { recursive: true, force: true });
}
