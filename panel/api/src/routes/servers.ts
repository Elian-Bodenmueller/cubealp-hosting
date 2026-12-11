import type { FastifyInstance, FastifyReply } from "fastify";
import crypto from "node:crypto";
import { Readable } from "node:stream";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import WebSocket from "ws";
import { getPlan, containerMemoryMb, PLANS, PLAIN_SERVER_TYPES, MC_VERSION_RE } from "@mc-hosting/shared";
import type { MinecraftType, ModpackSource } from "@mc-hosting/shared";
import { pool } from "../db";
import { requireUser, userIdFromCookieHeader } from "../auth";
import type { AuthedRequest } from "../auth";
import * as agent from "../agentClient";
import dns from "node:dns/promises";
import { syncRoutesFromDb, hostnameFor, displayHostname, OUR_DOMAINS } from "../router";
import { joinInfo } from "../joinInfo";
import { withBillingLock } from "../billing";
import { awakeFreeMb, pickNode } from "../capacity";
import { packRule } from "@mc-hosting/shared";

// Modpacks need 2.5-3.5 GB (pack lab); Starter's 2 GB can't run them, so it never installs one.
const MODPACK_PLAN_ERROR = (planName: string) =>
  `Modpacks need at least the Standard plan (4 GB RAM) - ${planName} has too little memory for them. Upgrade under Plans & billing, or install a plain server.`;

const unsupportedPack = (pack: { source: string; slug: string }) => {
  const reason = packRule(pack.source, pack.slug)?.unsupported;
  return reason ? `This modpack can't run on a server: ${reason}` : "";
};

const GB = 1024 ** 3;
// Servers from removed legacy plans get the smallest current limit.
function diskLimitBytes(planId: string): number {
  try {
    return getPlan(planId).diskGb * GB;
  } catch {
    return PLANS[0].diskGb * GB;
  }
}

const PORT_RANGE_START = 30000;
const PORT_RANGE_END = 30999;

function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  const suffix = crypto.randomBytes(3).toString("hex");
  return `${base || "server"}-${suffix}`;
}

async function allocatePort(): Promise<number> {
  const result = await pool.query("SELECT port FROM servers ORDER BY port ASC");
  const used = new Set(result.rows.map((r) => r.port as number));
  for (let port = PORT_RANGE_START; port <= PORT_RANGE_END; port++) {
    if (!used.has(port)) return port;
  }
  throw new Error("no free ports available");
}

async function syncVelocity(): Promise<void> {
  await syncRoutesFromDb();
}

export default async function serverRoutes(app: FastifyInstance) {
  app.addHook("onRequest", requireUser);
  app.addHook("preHandler", async (req: AuthedRequest, reply) => {
    if (req.method === "GET" || req.method === "DELETE") return;
    const id = (req.params as { id?: string })?.id;
    const result = id ? await pool.query(
      `SELECT s.billing_suspended, u.billing_suspended_at FROM servers s
       JOIN users u ON u.id = s.owner_id WHERE s.id = $1`, [id]
    ) : await pool.query("SELECT billing_suspended_at FROM users WHERE id = $1", [req.userId]);
    if (result.rows[0]?.billing_suspended || result.rows[0]?.billing_suspended_at) {
      return reply.code(402).send({ error: "server suspended for billing; manage your subscription on the plans page" });
    }
  });

  app.get("/servers", async (req: AuthedRequest) => {
    const result = await pool.query(
      "SELECT id, name, slug, type, version, plan_id, port, status, hostname, address_name, custom_domain, created_at, modpack_source, modpack_slug, modpack_name FROM servers WHERE owner_id = $1 AND status != 'deleted' ORDER BY created_at DESC",
      [req.userId]
    );
    return { servers: result.rows };
  });

  app.get<{ Params: { id: string } }>(
    "/servers/:id",
    async (req: AuthedRequest<{ Params: { id: string } }>, reply) => {
      const server = await loadOwnedServer(req.userId!, req.params.id);
      if (!server) return reply.code(404).send({ error: "not found" });
      return { server };
    }
  );

  type PackInput = { source: ModpackSource; slug: string; name: string; mcVersion: string; versionId?: string };

  type CreateServerBody = {
    name: string;
    type?: MinecraftType;
    version?: string;
    planId?: string;
    modpack?: PackInput;
  };

  const PLAIN_TYPES = new Set<string>(PLAIN_SERVER_TYPES);
  const VERSION_RE = MC_VERSION_RE;
  const PACK_VERSION_RE = /^[A-Za-z0-9]{1,32}$/;
  // Plain servers may also ask for whatever the newest release is.
  const plainVersionOk = (v?: string) => v === "LATEST" || VERSION_RE.test(v || "");
  // Modrinth slugs may contain dots; an alphanumeric first character rules out "." and "..".
  const MODPACK_SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,99}$/i;

  app.post<{ Body: CreateServerBody }>("/servers", async (req: AuthedRequest<{ Body: CreateServerBody }>, reply) => {
    return withBillingLock(req.userId!, async db => {
      const reservation = await db.query("SELECT pg_try_advisory_lock(6144, 1) AS acquired");
      if (!reservation.rows[0].acquired) return reply.code(409).send({ error: "another server is provisioning; retry shortly" });
      try {
      const { name, modpack } = req.body;
      if (!name || name.length > 64) {
        return reply.code(400).send({ error: "a server name (max 64 characters) is required" });
      }

      let type: string;
      let version: string;
      if (modpack) {
        if (!["modrinth", "curseforge"].includes(modpack.source) || !MODPACK_SLUG_RE.test(modpack.slug || "")) {
          return reply.code(400).send({ error: "invalid modpack" });
        }
        if (!VERSION_RE.test(modpack.mcVersion || "")) {
          return reply.code(400).send({ error: "this modpack doesn't list a supported Minecraft version" });
        }
        if (modpack.versionId && !PACK_VERSION_RE.test(modpack.versionId)) {
          return reply.code(400).send({ error: "invalid modpack version" });
        }
        if (unsupportedPack(modpack)) return reply.code(400).send({ error: unsupportedPack(modpack) });
        type = modpack.source === "modrinth" ? "MODRINTH" : "CURSEFORGE";
        version = modpack.mcVersion;
      } else {
        if (!PLAIN_TYPES.has(req.body.type || "") || !plainVersionOk(req.body.version)) {
          return reply.code(400).send({ error: "choose a valid server type and Minecraft version" });
        }
        type = req.body.type!;
        version = req.body.version!;
      }

      const userResult = await db.query("SELECT plan_id, is_admin, billing_suspended_at FROM users WHERE id = $1", [
        req.userId,
      ]);
      const user = userResult.rows[0];
      if (user?.billing_suspended_at) return reply.code(402).send({ error: "account suspended for billing" });
      // Customers get the plan they paid for (or were granted); admins may pick any.
      const planId = user?.is_admin && req.body.planId ? req.body.planId : user?.plan_id;
      let plan;
      try {
        plan = getPlan(planId);
      } catch {
        return reply.code(402).send({ error: "you don't have an active plan yet" });
      }
      if (modpack && !plan.modpacksSupported) return reply.code(400).send({ error: MODPACK_PLAN_ERROR(plan.name) });

      const countResult = await db.query(
        "SELECT COUNT(*) FROM servers WHERE owner_id = $1 AND status != 'deleted'",
        [req.userId]
      );
      const currentCount = Number(countResult.rows[0].count);
      if (!user.is_admin && currentCount >= plan.maxServers) {
        return reply.code(403).send({ error: `plan '${plan.name}' allows at most ${plan.maxServers} server(s)` });
      }

      const hostMemoryMb = containerMemoryMb(plan.memoryMb);
      // Counts other customers' paid-but-unused slots too, but not this user's own.
      const node = await pickNode(hostMemoryMb, req.userId);
      if (!node) {
        return reply.code(503).send({
          error: "all our servers are full right now - please try again later or contact support",
        });
      }
      // A new server starts immediately, so it must also fit the RAM of what's awake.
      if ((await awakeFreeMb(node.id)) < hostMemoryMb) {
        return reply.code(503).send({
          error: "our servers are busy right now - please try again in a few minutes",
        });
      }

      const slug = slugify(name);
      const port = await allocatePort();
      const hostname = hostnameFor(slug);

      const insertResult = await db.query(
        `INSERT INTO servers (owner_id, name, slug, type, version, plan_id, port, status, hostname, host_memory_mb,
                              modpack_source, modpack_slug, modpack_name, node_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'provisioning', $8, $9, $10, $11, $12, $13)
         RETURNING id, name, slug, type, version, plan_id, port, status, hostname, created_at,
                   modpack_source, modpack_slug, modpack_name`,
        [
          req.userId, name, slug, type, version, plan.id, port, hostname, hostMemoryMb,
          modpack?.source ?? null, modpack?.slug ?? null, modpack?.name?.slice(0, 120) ?? null, node.id,
        ]
      );
      const server = insertResult.rows[0];

      try {
        await agent.createServer({
          serverId: server.id,
          slug,
          type: (modpack ? "FABRIC" : type) as MinecraftType,
          version,
          port,
          memoryMb: plan.memoryMb,
          cpuCores: plan.cpuCores,
          modpack: modpack ? { source: modpack.source, slug: modpack.slug, versionId: modpack.versionId } : undefined,
        }, node.id);
        // Booting (and a modpack install) takes minutes; the status sync marks it running when ready.
        await db.query("UPDATE servers SET status = 'starting' WHERE id = $1", [server.id]);
        server.status = "starting";
        await syncVelocity();
      } catch (err) {
        await db.query("UPDATE servers SET status = 'error' WHERE id = $1", [server.id]);
        app.log.error(err, "failed to provision server");
        return reply.code(502).send({ error: "failed to provision server on host node" });
      }

      return reply.code(201).send({ server });
      } finally { await db.query("SELECT pg_advisory_unlock(6144, 1)"); }
    });
  });

  // Owners can manage their own servers; admins can manage any (support).
  async function loadOwnedServer(userId: string, id: string) {
    const result = await pool.query(
      `SELECT s.* FROM servers s, users u
       WHERE s.id = $1 AND u.id = $2 AND s.status != 'deleted' AND (s.owner_id = u.id OR u.is_admin)`,
      [id, userId]
    );
    return result.rows[0];
  }

  type IdParams = { Params: { id: string } };
  type FileReq = { Params: { id: string }; Querystring: { path?: string } };

  type RecreateReq = { Params: { id: string }; Body: {
    confirmName: string; type?: MinecraftType; version?: string;
    modpack?: PackInput;
  } };
  app.post<RecreateReq>("/servers/:id/recreate", async (req: AuthedRequest<RecreateReq>, reply) => {
    const server = await loadOwnedServer(req.userId!, req.params.id);
    if (!server) return reply.code(404).send({ error: "not found" });
    if (req.body?.confirmName !== server.name) return reply.code(400).send({ error: "type the server name to confirm recreation" });
    const pack = req.body.modpack;
    const version = pack ? pack.mcVersion : req.body.version;
    if (!(pack ? VERSION_RE.test(version || "") : plainVersionOk(version)) || (pack
      ? !["modrinth", "curseforge"].includes(pack.source) || !MODPACK_SLUG_RE.test(pack.slug || "")
        || (pack.versionId !== undefined && !PACK_VERSION_RE.test(pack.versionId))
      : !PLAIN_TYPES.has(req.body.type || ""))) {
      return reply.code(400).send({ error: "choose a valid Minecraft version and server software or modpack" });
    }
    if (pack && unsupportedPack(pack)) return reply.code(400).send({ error: unsupportedPack(pack) });
    return withBillingLock(server.owner_id, async db => {
      const current = (await db.query(
        `SELECT s.status, s.billing_suspended, u.plan_id AS user_plan, u.billing_suspended_at
         FROM servers s JOIN users u ON u.id = s.owner_id WHERE s.id = $1`, [server.id]
      )).rows[0];
      if (current.billing_suspended || current.billing_suspended_at || current.user_plan === "none") {
        return reply.code(402).send({ error: "an active plan is required to recreate a server" });
      }
      if (current.status === "provisioning" || current.status === "deleted") {
        return reply.code(409).send({ error: "server is not ready for recreation" });
      }
      const plan = getPlan(server.plan_id);
      if (pack && !plan.modpacksSupported) return reply.code(400).send({ error: MODPACK_PLAN_ERROR(plan.name) });
      const type = pack ? pack.source === "modrinth" ? "MODRINTH" : "CURSEFORGE" : req.body.type!;
      await db.query("UPDATE servers SET status = 'provisioning' WHERE id = $1", [server.id]);
      try {
        const result = await agent.recreateServer({
          serverId: server.id, slug: server.slug, port: server.port,
          type: (pack ? "FABRIC" : type) as MinecraftType, version: version!,
          memoryMb: plan.memoryMb, cpuCores: plan.cpuCores,
          modpack: pack ? { source: pack.source, slug: pack.slug, versionId: pack.versionId } : undefined,
        });
        await db.query(
          `UPDATE servers SET type=$2, version=$3, modpack_source=$4, modpack_slug=$5,
           modpack_name=$6, status='starting' WHERE id=$1`,
          [server.id, type, version, pack?.source || null, pack?.slug || null, pack?.name?.slice(0,120) || null]
        );
        return { ok: true, archivePath: result.archivePath };
      } catch (err) {
        await db.query("UPDATE servers SET status = 'error' WHERE id = $1", [server.id]);
        // Keep diagnostic details away from the browser; both data sets are
        // retained by the agent, including any partial replacement installation.
        return reply.code(502).send({ error: "recreation failed; previous files are preserved. Check the console or contact support before retrying." });
      }
    });
  });

  async function serverOr404(req: AuthedRequest<{ Params: { id: string } }>, reply: FastifyReply) {
    const server = await loadOwnedServer(req.userId!, req.params.id);
    if (!server) reply.code(404).send({ error: "not found" });
    return server;
  }

  async function powerAction(server: { id: string; owner_id: string; slug: string }, reply: FastifyReply, kind: "start" | "restart" | "stop") {
    return withBillingLock(server.owner_id, async db => {
      const current = (await db.query(
        `SELECT s.billing_suspended, u.billing_suspended_at FROM servers s
         JOIN users u ON u.id = s.owner_id WHERE s.id = $1`, [server.id]
      )).rows[0];
      if (current?.billing_suspended || current?.billing_suspended_at) {
        return reply.code(402).send({ error: "server suspended for billing" });
      }
      if (kind === "start") {
        const row = (await db.query("SELECT node_id, host_memory_mb, status FROM servers WHERE id = $1", [server.id])).rows[0];
        if (!["running", "starting"].includes(row.status) && (await awakeFreeMb(row.node_id, server.id)) < row.host_memory_mb) {
          return reply.code(503).send({ error: "our servers are busy right now - please try again in a few minutes" });
        }
      }
      if (kind === "start") await agent.startServer(server.slug);
      else if (kind === "restart") await agent.restartServer(server.slug);
      else await agent.stopServer(server.slug);
      await db.query("UPDATE servers SET status = $2 WHERE id = $1", [server.id, kind === "stop" ? "stopped" : "starting"]);
      return { ok: true };
    });
  }

  app.post<IdParams>("/servers/:id/restart", async (req: AuthedRequest<IdParams>, reply) => {
    const server = await serverOr404(req, reply);
    if (!server) return;
    return powerAction(server, reply, "restart");
  });

  // ---- Server address: a chosen <name>.<BASE_DOMAIN> and the owner's own domain ----
  // Both route next to the permanent <slug> address (router.ts), so old saved entries keep working.
  const RESERVED_NAMES = new Set(["www", "panel", "admin", "api", "app", "mail", "smtp", "play", "mc", "status",
    "help", "support", "docs", "blog", "cubealp", "dashboard", "login", "join", "router"]);
  const ADDRESS_NAME_RE = /^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/;
  const DOMAIN_RE = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
  const clean = (host: string) => host.toLowerCase().replace(/\.$/, "");

  async function saveAddress(
    server: { id: string; slug: string; address_name: string | null; custom_domain: string | null },
    column: "address_name" | "custom_domain", value: string | null, reply: FastifyReply
  ) {
    const next = { ...server, [column]: value };
    try {
      await pool.query(`UPDATE servers SET ${column} = $2, hostname = $3 WHERE id = $1`, [server.id, value, displayHostname(next)]);
    } catch (err) {
      if ((err as { code?: string }).code !== "23505") throw err;
      return reply.code(409).send({ error: column === "address_name" ? "that name is already taken" : "that domain is already used by another server" });
    }
    await syncRoutesFromDb();
    return { hostname: displayHostname(next), address_name: next.address_name, custom_domain: next.custom_domain };
  }

  app.put<{ Params: { id: string }; Body: { name?: string | null } }>("/servers/:id/address", async (req: AuthedRequest<{ Params: { id: string }; Body: { name?: string | null } }>, reply) => {
    const server = await serverOr404(req, reply);
    if (!server) return;
    const name = (req.body?.name || "").trim().toLowerCase();
    if (!name) return saveAddress(server, "address_name", null, reply);
    if (!ADDRESS_NAME_RE.test(name)) {
      return reply.code(400).send({ error: "use 3-32 letters, digits or dashes (not at the start or end)" });
    }
    if (RESERVED_NAMES.has(name)) return reply.code(400).send({ error: "that name is reserved" });
    const clash = await pool.query("SELECT 1 FROM servers WHERE slug = $1 AND status <> 'deleted' AND id <> $2", [name, server.id]);
    if (clash.rowCount) return reply.code(409).send({ error: "that name is already taken" });
    return saveAddress(server, "address_name", name, reply);
  });

  app.put<{ Params: { id: string }; Body: { domain?: string | null } }>("/servers/:id/domain", async (req: AuthedRequest<{ Params: { id: string }; Body: { domain?: string | null } }>, reply) => {
    const server = await serverOr404(req, reply);
    if (!server) return;
    const domain = clean((req.body?.domain || "").trim());
    if (!domain) return saveAddress(server, "custom_domain", null, reply);
    if (!DOMAIN_RE.test(domain)) return reply.code(400).send({ error: "enter a domain like play.example.com (no http:// or port)" });
    if (OUR_DOMAINS.some((d) => domain === d || domain.endsWith("." + d))) {
      return reply.code(400).send({ error: "choose a name under Server address instead - this is our own domain" });
    }
    // Proof that the owner pointed this domain at *this* server; merely pointing at our router
    // isn't enough, or anyone could claim a domain another customer already set up.
    const ours = new Set(OUR_DOMAINS.flatMap((d) => [`${server.slug}.${d}`, ...(server.address_name ? [`${server.address_name}.${d}`] : [])]));
    const target = hostnameFor(server.slug);
    let verified = await dns.resolveCname(domain).then((t) => t.some((h) => ours.has(clean(h))), () => false);
    if (!verified) {
      verified = await dns.resolveSrv(`_minecraft._tcp.${domain}`).then((r) => r.some((s) => ours.has(clean(s.name))), () => false);
    }
    if (!verified) {
      const txt = await dns.resolveTxt(`_cubealp.${domain}`).then((r) => r.some((parts) => parts.join("") === `cubealp=${server.slug}`), () => false);
      if (txt) {
        const none: string[] = [];
        const [mine, theirs] = await Promise.all([dns.resolve4(target).catch(() => none), dns.resolve4(domain).catch(() => none)]);
        if (!theirs.some((ip) => mine.includes(ip))) {
          return reply.code(400).send({ error: `the TXT record is right, but ${domain} must also have an A record pointing to ${mine[0] || "our server"}` });
        }
        verified = true;
      }
    }
    if (!verified) {
      return reply.code(400).send({
        error: `couldn't verify ${domain} yet. Add a CNAME record pointing ${domain} to ${target} (on Cloudflare: DNS only, grey cloud), wait a few minutes and try again.`,
      });
    }
    return saveAddress(server, "custom_domain", domain, reply);
  });

  app.get<IdParams>("/servers/:id/join", async (req: AuthedRequest<IdParams>, reply) => {
    const server = await serverOr404(req, reply);
    if (!server) return;
    return joinInfo(server);
  });

  app.get<IdParams>("/servers/:id/stats", async (req: AuthedRequest<IdParams>, reply) => {
    const server = await serverOr404(req, reply);
    if (!server) return;
    const stats = await agent.getStats(server.slug);
    // A sleeping server's container is simply stopped; keep showing "sleeping".
    if (server.status === "sleeping" && stats.status === "stopped") return { ...stats, status: "sleeping" };
    if (!server.billing_suspended && server.status !== "provisioning" && server.status !== stats.status) {
      await pool.query(
        "UPDATE servers SET status=$2 WHERE id=$1 AND NOT billing_suspended AND status NOT IN ('provisioning','deleted')",
        [server.id, stats.status]
      );
    }
    return server.billing_suspended ? { ...stats, status: "suspended" } : stats;
  });

  app.get<FileReq>("/servers/:id/files", async (req: AuthedRequest<FileReq>, reply) => {
    const server = await serverOr404(req, reply);
    if (!server) return;
    return agent.listFiles(server.slug, req.query.path || "");
  });

  app.get<FileReq>("/servers/:id/files/content", async (req: AuthedRequest<FileReq>, reply) => {
    const server = await serverOr404(req, reply);
    if (!server) return;
    return agent.readFile(server.slug, req.query.path || "");
  });

  type WriteReq = { Params: { id: string }; Body: { path: string; content: string } };
  app.put<WriteReq>("/servers/:id/files/content", async (req: AuthedRequest<WriteReq>, reply) => {
    const server = await serverOr404(req, reply);
    if (!server) return;
    if (typeof req.body?.path !== "string" || typeof req.body?.content !== "string") {
      return reply.code(400).send({ error: "path and content are required" });
    }
    return agent.writeFile(server.slug, req.body.path, req.body.content);
  });

  type MkdirReq = { Params: { id: string }; Body: { path: string } };
  app.post<MkdirReq>("/servers/:id/files/mkdir", async (req: AuthedRequest<MkdirReq>, reply) => {
    const server = await serverOr404(req, reply);
    if (!server) return;
    if (!req.body?.path) return reply.code(400).send({ error: "path is required" });
    return agent.makeDir(server.slug, req.body.path);
  });

  type DownloadReq = { Params: { id: string; name: string } };
  app.get<DownloadReq>("/servers/:id/backups/:name/download", async (req: AuthedRequest<DownloadReq>, reply) => {
    const server = await serverOr404(req, reply);
    if (!server) return;
    if (!/^[0-9TZ-]+\.tar\.gz$/.test(req.params.name)) return reply.code(400).send({ error: "invalid backup name" });
    const res = await agent.downloadBackup(server.slug, req.params.name);
    reply.header("Content-Type", "application/gzip");
    const length = res.headers.get("content-length");
    if (length) reply.header("Content-Length", length);
    reply.header("Content-Disposition", `attachment; filename="${server.slug}-${req.params.name}"`);
    return reply.send(Readable.fromWeb(res.body as unknown as WebReadableStream));
  });

  app.post<FileReq>("/servers/:id/files/upload", async (req: AuthedRequest<FileReq>, reply) => {
    const server = await serverOr404(req, reply);
    if (!server) return;
    const contentType = req.headers["content-type"] || "";
    if (!contentType.startsWith("multipart/form-data")) {
      return reply.code(400).send({ error: "expected a file upload" });
    }
    const length = Number(req.headers["content-length"] || 0);
    // Agent enforces 200 MB per file; reject obviously oversized requests early.
    if (length > 210 * 1024 * 1024) {
      return reply.code(413).send({ error: "uploads are limited to 200 MB at a time" });
    }
    const limit = diskLimitBytes(server.plan_id);
    if ((await agent.diskUsage(server.slug)) + length > limit) {
      return reply.code(413).send({ error: "this upload doesn't fit in the server's disk space - delete files or upgrade your plan" });
    }
    return agent.uploadFiles(server.slug, req.query.path || "", req.raw, contentType, length || undefined, limit);
  });

  app.get<IdParams>("/servers/:id/disk", async (req: AuthedRequest<IdParams>, reply) => {
    const server = await serverOr404(req, reply);
    if (!server) return;
    return { usedBytes: await agent.diskUsage(server.slug), limitBytes: diskLimitBytes(server.plan_id) };
  });

  app.delete<FileReq>("/servers/:id/files", async (req: AuthedRequest<FileReq>, reply) => {
    const server = await serverOr404(req, reply);
    if (!server) return;
    if (!req.query.path) return reply.code(400).send({ error: "path is required" });
    return agent.deleteFile(server.slug, req.query.path);
  });

  app.get<IdParams>("/servers/:id/backups", async (req: AuthedRequest<IdParams>, reply) => {
    const server = await serverOr404(req, reply);
    if (!server) return;
    return agent.listBackups(server.slug);
  });

  app.post<IdParams>("/servers/:id/backups", async (req: AuthedRequest<IdParams>, reply) => {
    const server = await serverOr404(req, reply);
    if (!server) return;
    // An over-limit server would multiply its excess across up to 5 backups.
    if ((await agent.diskUsage(server.slug, true)) > diskLimitBytes(server.plan_id)) {
      return reply.code(413).send({ error: "this server is over its disk limit - free up space before creating a backup" });
    }
    return agent.createBackup(server.slug);
  });

  type BackupReq = { Params: { id: string; name: string } };
  app.post<BackupReq>(
    "/servers/:id/backups/:name/restore",
    async (req: AuthedRequest<BackupReq>, reply) => {
      const server = await serverOr404(req, reply);
      if (!server) return;
      return withBillingLock(server.owner_id, async db => {
        const current = (await db.query(
          `SELECT s.billing_suspended, u.billing_suspended_at FROM servers s
           JOIN users u ON u.id = s.owner_id WHERE s.id = $1`, [server.id]
        )).rows[0];
        if (current?.billing_suspended || current?.billing_suspended_at) {
          return reply.code(402).send({ error: "server suspended for billing" });
        }
        return agent.restoreBackup(server.slug, req.params.name);
      });
    }
  );

  app.delete<BackupReq>("/servers/:id/backups/:name", async (req: AuthedRequest<BackupReq>, reply) => {
    const server = await serverOr404(req, reply);
    if (!server) return;
    return agent.deleteBackup(server.slug, req.params.name);
  });

  app.post<{ Params: { id: string } }>(
    "/servers/:id/start",
    async (req: AuthedRequest<{ Params: { id: string } }>, reply) => {
      const server = await loadOwnedServer(req.userId!, req.params.id);
      if (!server) return reply.code(404).send({ error: "not found" });
      return powerAction(server, reply, "start");
    }
  );

  app.post<{ Params: { id: string } }>(
    "/servers/:id/stop",
    async (req: AuthedRequest<{ Params: { id: string } }>, reply) => {
      const server = await loadOwnedServer(req.userId!, req.params.id);
      if (!server) return reply.code(404).send({ error: "not found" });
      return powerAction(server, reply, "stop");
    }
  );

  app.delete<{ Params: { id: string } }>(
    "/servers/:id",
    async (req: AuthedRequest<{ Params: { id: string } }>, reply) => {
      const server = await loadOwnedServer(req.userId!, req.params.id);
      if (!server) return reply.code(404).send({ error: "not found" });
      await agent.deleteServer(server.slug);
      await pool.query("UPDATE servers SET status = 'deleted' WHERE id = $1", [server.id]);
      await syncVelocity();
      return { ok: true };
    }
  );

  app.post<{ Params: { id: string }; Body: { command: string } }>(
    "/servers/:id/command",
    async (req: AuthedRequest<{ Params: { id: string }; Body: { command: string } }>, reply) => {
      const server = await loadOwnedServer(req.userId!, req.params.id);
      if (!server) return reply.code(404).send({ error: "not found" });
      if (!req.body?.command) return reply.code(400).send({ error: "command is required" });
      const output = await agent.sendCommand(server.slug, req.body.command);
      return { output };
    }
  );

  app.register(async (instance) => {
    instance.get<{ Params: { id: string } }>(
      "/servers/:id/logs",
      { websocket: true },
      async (socket, req) => {
        const userId = userIdFromCookieHeader(req);
        if (!userId) {
          socket.close(4001, "unauthorized");
          return;
        }
        const server = await loadOwnedServer(userId, req.params.id);
        if (!server) {
          socket.close(4004, "not found");
          return;
        }

        const upstream = new WebSocket(await agent.agentLogsWsUrl(server.slug));
        upstream.on("message", (data) => {
          if (socket.readyState === socket.OPEN) socket.send(data.toString());
        });
        upstream.on("close", () => socket.close());
        upstream.on("error", () => socket.close());
        socket.on("close", () => upstream.close());
      }
    );
  });
}
