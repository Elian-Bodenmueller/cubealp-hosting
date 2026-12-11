import fs from "node:fs/promises";
import { createWriteStream } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import type { FastifyBaseLogger } from "fastify";
import { pool } from "./db";
import * as agent from "./agentClient";

// Second copy of every server backup on this (Hetzner) machine, so a dead disk
// at home doesn't take the backups with it.
const OFFSITE_DIR = process.env.OFFSITE_BACKUP_DIR || "/offsite";
const INTERVAL_MS = 6 * 60 * 60 * 1000;
const KEEP_PER_SERVER = 5;
const MIN_FREE_BYTES = 5 * 1024 ** 3;
const NAME_RE = /^[0-9TZ-]+\.tar\.gz$/;
const SLUG_RE = /^[a-z0-9-]{1,64}$/;

async function freeBytes(): Promise<number> {
  const s = await fs.statfs(OFFSITE_DIR);
  return s.bavail * s.bsize;
}

async function copyMissing(slug: string, log: FastifyBaseLogger) {
  const dir = path.join(OFFSITE_DIR, slug);
  await fs.mkdir(dir, { recursive: true });
  const have = new Set(await fs.readdir(dir));
  const { backups } = (await agent.listBackups(slug)) as { backups: { name: string }[] };

  for (const { name } of backups) {
    if (!NAME_RE.test(name) || have.has(name)) continue;
    if ((await freeBytes()) < MIN_FREE_BYTES) {
      log.warn("offsite backups paused: less than 5 GB free on this machine");
      return;
    }
    const res = await agent.downloadBackup(slug, name);
    const tmp = path.join(dir, `.${name}.part`);
    try {
      await pipeline(Readable.fromWeb(res.body as unknown as WebReadableStream), createWriteStream(tmp));
      await fs.rename(tmp, path.join(dir, name));
      log.info({ slug, name }, "offsite backup copied");
    } catch (err) {
      await fs.rm(tmp, { force: true });
      throw err;
    }
  }

  // Keep the newest few. Names are timestamps, so sorting by name = by age.
  const copies = (await fs.readdir(dir)).filter((n) => NAME_RE.test(n)).sort().reverse();
  for (const old of copies.slice(KEEP_PER_SERVER)) await fs.rm(path.join(dir, old), { force: true });
}

async function runOnce(log: FastifyBaseLogger) {
  const servers = await pool.query("SELECT slug, status FROM servers");
  for (const { slug, status } of servers.rows) {
    if (!SLUG_RE.test(slug)) continue;
    if (status === "deleted") {
      // The customer deleted the server - their offsite copies go with it.
      await fs.rm(path.join(OFFSITE_DIR, slug), { recursive: true, force: true });
      continue;
    }
    await copyMissing(slug, log).catch((err) => log.warn({ err, slug }, "offsite backup copy failed"));
  }
}

export function startOffsiteBackups(log: FastifyBaseLogger): () => void {
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    runOnce(log)
      .catch((err) => log.warn({ err }, "offsite backup run failed"))
      .finally(() => (running = false));
  };
  const first = setTimeout(tick, 60 * 1000);
  const timer = setInterval(tick, INTERVAL_MS);
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
