import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { serverDataRoot, FileError } from "./files";
import * as mc from "./docker";

const run = promisify(execFile);

const BACKUPS_ROOT = process.env.BACKUPS_ROOT || "/backups";
const MAX_BACKUPS_PER_SERVER = Number(process.env.MAX_BACKUPS_PER_SERVER || 5);
const NAME_RE = /^[0-9TZ-]+\.tar\.gz$/;

function backupDir(slug: string): string {
  serverDataRoot(slug); // validates slug
  return path.join(BACKUPS_ROOT, slug);
}

function backupFile(slug: string, name: string): string {
  if (!NAME_RE.test(name)) throw new FileError(400, "invalid backup name");
  return path.join(backupDir(slug), name);
}

export interface BackupInfo {
  name: string;
  size: number;
  created: string;
}

export async function listBackups(slug: string): Promise<BackupInfo[]> {
  const dir = backupDir(slug);
  const names = await fs.readdir(dir).catch(() => [] as string[]);
  const infos = await Promise.all(
    names
      .filter((n) => NAME_RE.test(n))
      .map(async (name) => {
        const stat = await fs.stat(path.join(dir, name));
        return { name, size: stat.size, created: stat.mtime.toISOString() };
      })
  );
  return infos.sort((a, b) => b.created.localeCompare(a.created));
}

const inProgress = new Set<string>();
export const backupBusy = (slug: string) => inProgress.has(slug);

export async function createBackup(slug: string): Promise<BackupInfo> {
  if (inProgress.has(slug)) throw new FileError(409, "a backup or restore is already running");
  inProgress.add(slug);
  const running = (await mc.getStatus(slug)) === "running";
  try {
    const dir = backupDir(slug);
    await fs.mkdir(dir, { recursive: true });
    const name = new Date().toISOString().replace(/[:.]/g, "-") + ".tar.gz";

    // Flush the world to disk and pause autosave so the archive is consistent.
    if (running) {
      await mc.sendCommand(slug, "save-off").catch(() => undefined);
      await mc.sendCommand(slug, "save-all flush").catch(() => undefined);
    }
    // Skip what the server re-downloads on start (server jar libraries, caches)
    // - it's most of the size and nothing a customer would lose.
    const excludes = ["./libraries", "./cache", "./.cache", "./versions", "./bundler", "./.paper-*", "./.previous-installations"]
      .flatMap((p) => ["--exclude", p]);
    await run("tar", ["-czf", path.join(dir, name), ...excludes, "-C", serverDataRoot(slug), "."], {
      maxBuffer: 1024 * 1024,
    });

    const existing = await listBackups(slug);
    for (const old of existing.slice(MAX_BACKUPS_PER_SERVER)) {
      await fs.rm(path.join(dir, old.name), { force: true });
    }
    const stat = await fs.stat(path.join(dir, name));
    return { name, size: stat.size, created: stat.mtime.toISOString() };
  } finally {
    if (running) await mc.sendCommand(slug, "save-on").catch(() => undefined);
    inProgress.delete(slug);
  }
}

export async function restoreBackup(slug: string, name: string): Promise<void> {
  const file = backupFile(slug, name);
  await fs.access(file).catch(() => {
    throw new FileError(404, "backup not found");
  });
  if (inProgress.has(slug)) throw new FileError(409, "a backup or restore is already running");
  inProgress.add(slug);
  try {
    const wasRunning = (await mc.getStatus(slug)) === "running";
    await mc.stopServer(slug);

    const root = serverDataRoot(slug);
    for (const entry of await fs.readdir(root)) {
      if (entry === ".previous-installations") continue;
      await fs.rm(path.join(root, entry), { recursive: true, force: true });
    }
    await run("tar", ["-xzf", file, "-C", root]);
    await run("chown", ["-R", "1000:1000", root]);

    if (wasRunning) await mc.startServer(slug);
  } finally {
    inProgress.delete(slug);
  }
}

export async function deleteBackup(slug: string, name: string): Promise<void> {
  await fs.rm(backupFile(slug, name), { force: true });
}

// For customer downloads and the panel's offsite copy.
export async function openBackup(slug: string, name: string) {
  const file = backupFile(slug, name);
  const stat = await fs.stat(file).catch(() => null);
  if (!stat?.isFile()) throw new FileError(404, "backup not found");
  return { stream: createReadStream(file), size: stat.size };
}

export async function deleteAllBackups(slug: string): Promise<void> {
  await fs.rm(backupDir(slug), { recursive: true, force: true });
}
