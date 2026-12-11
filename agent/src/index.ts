import "dotenv/config";
import Fastify from "fastify";
import websocketPlugin from "@fastify/websocket";
import type { AgentCreateServerRequest } from "@mc-hosting/shared";
import { requireAuth, checkWsAuth } from "./auth";
import * as mc from "./docker";
import * as files from "./files";
import multipart from "@fastify/multipart";
import * as backups from "./backups";
import { nodeStats } from "./node";
import { recreating } from "./maintenance";
import { startPackRepair } from "./packRepair";

const PORT = Number(process.env.PORT || 7700);

const app = Fastify({ logger: true, bodyLimit: 3 * 1024 * 1024 });

app.register(websocketPlugin);
app.register(multipart);
app.addHook("onRequest", (req, reply, done) => {
  // WS log streams authenticate via query token (see registration below) since
  // browsers/ws clients upgrading a connection can't always set custom headers.
  if (req.url.startsWith("/health") || req.url.includes("/logs")) return done();
  requireAuth(req, reply, done);
});

type Slug = { Params: { slug: string } };

app.addHook("preHandler", async (req, reply) => {
  const slug = (req.params as { slug?: string })?.slug;
  if (slug && recreating.has(slug)) return reply.code(409).send({ error: "server recreation is in progress" });
});

app.get("/health", async () => ({ ok: true }));
app.get("/node/stats", async () => nodeStats());

app.post<{ Body: AgentCreateServerRequest }>("/servers", async (req, reply) => {
  await mc.createServer(req.body);
  reply.code(201).send({ ok: true });
});

app.post<Slug>("/servers/:slug/start", async (req) => {
  await mc.startServer(req.params.slug);
  return { ok: true };
});

app.post<{ Params: { slug: string }; Body: AgentCreateServerRequest }>("/servers/:slug/recreate", async (req, reply) => {
  if (req.body?.slug !== req.params.slug) return reply.code(400).send({ error: "server identity mismatch" });
  if (backups.backupBusy(req.params.slug)) return reply.code(409).send({ error: "a backup or restore is running" });
  return mc.recreateServer(req.body);
});

app.post<Slug>("/servers/:slug/stop", async (req) => {
  await mc.stopServer(req.params.slug);
  return { ok: true };
});

app.post<Slug>("/servers/:slug/restart", async (req) => {
  await mc.restartServer(req.params.slug);
  return { ok: true };
});

app.delete<Slug>("/servers/:slug", async (req) => {
  await mc.deleteServer(req.params.slug);
  await backups.deleteAllBackups(req.params.slug);
  return { ok: true };
});

app.get<Slug>("/servers/:slug/status", async (req) => {
  const status = await mc.getStatus(req.params.slug);
  return { serverId: req.params.slug, status };
});

app.get<Slug>("/servers/:slug/stats", async (req) => mc.getStats(req.params.slug));

app.post<{ Params: { slug: string }; Body: { command: string } }>(
  "/servers/:slug/command",
  async (req) => {
    const output = await mc.sendCommand(req.params.slug, req.body.command);
    return { output };
  }
);

// ---- files ----
type FileQuery = { Params: { slug: string }; Querystring: { path?: string } };

app.get<FileQuery>("/servers/:slug/files", async (req) => ({
  entries: await files.listDir(req.params.slug, req.query.path || ""),
}));

app.get<FileQuery>("/servers/:slug/files/content", async (req) => ({
  content: await files.readText(req.params.slug, req.query.path || ""),
}));

app.put<{ Params: { slug: string }; Body: { path: string; content: string } }>(
  "/servers/:slug/files/content",
  async (req) => {
    await files.writeText(req.params.slug, req.body.path, req.body.content);
    return { ok: true };
  }
);

app.post<{ Params: { slug: string }; Body: { path: string } }>(
  "/servers/:slug/files/mkdir",
  async (req) => {
    await files.makeDir(req.params.slug, req.body.path);
    return { ok: true };
  }
);

app.get<{ Params: { slug: string }; Querystring: { fresh?: string } }>("/servers/:slug/disk", async (req) => ({
  usedBytes: await files.diskUsage(req.params.slug, req.query.fresh === "1"),
}));

type UploadQuery = { Params: { slug: string }; Querystring: { path?: string; diskLimit?: string } };
app.post<UploadQuery>("/servers/:slug/files/upload", async (req, reply) => {
  const limit = Number(req.query.diskLimit) || undefined;
  const uploaded = [];
  for await (const part of req.files({ limits: { fileSize: files.MAX_UPLOAD_BYTES, files: 20 } })) {
    uploaded.push(await files.uploadFile(req.params.slug, req.query.path || "", part.filename, part.file, limit));
  }
  if (!uploaded.length) return reply.code(400).send({ error: "no file received" });
  return { uploaded };
});

app.delete<FileQuery>("/servers/:slug/files", async (req) => {
  await files.remove(req.params.slug, req.query.path || "");
  return { ok: true };
});

// The server image records what it installed in these files; the panel uses it
// to point players at the exact same client pack version.
function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const m = line.match(/^([A-Z_]+)="?(.*?)"?$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

app.get<Slug>("/servers/:slug/modpack-info", async (req) => {
  const slug = req.params.slug;
  for (const [source, envFile, manifest, idKey] of [
    ["modrinth", ".install-modrinth.env", ".modrinth-modpack-manifest.json", "versionId"],
    ["curseforge", ".install-curseforge.env", ".curseforge-manifest.json", "fileId"],
  ] as const) {
    const env = await files.readText(slug, envFile).catch(() => null);
    if (env === null) continue;
    const vars = parseEnvFile(env);
    const manifestText = await files.readText(slug, manifest).catch(() => "");
    const id = manifestText.match(new RegExp(`"${idKey}"\\s*:\\s*"?([A-Za-z0-9]+)`))?.[1] || null;
    return {
      installed: true,
      source,
      name: vars.MODPACK_NAME || null,
      version: vars.MODPACK_VERSION || null,
      versionId: id,
      loader: vars.FAMILY || vars.TYPE || null,
      mcVersion: vars.VERSION || null,
    };
  }
  return { installed: false };
});

// ---- backups ----
app.get<{ Params: { slug: string; name: string } }>(
  "/servers/:slug/backups/:name/download",
  async (req, reply) => {
    const { stream, size } = await backups.openBackup(req.params.slug, req.params.name);
    reply.header("Content-Type", "application/gzip");
    reply.header("Content-Length", String(size));
    return reply.send(stream);
  }
);

app.get<Slug>("/servers/:slug/backups", async (req) => ({
  backups: await backups.listBackups(req.params.slug),
}));

app.post<Slug>("/servers/:slug/backups", async (req, reply) => {
  const backup = await backups.createBackup(req.params.slug);
  reply.code(201).send({ backup });
});

app.post<{ Params: { slug: string; name: string } }>(
  "/servers/:slug/backups/:name/restore",
  async (req) => {
    await backups.restoreBackup(req.params.slug, req.params.name);
    return { ok: true };
  }
);

app.delete<{ Params: { slug: string; name: string } }>(
  "/servers/:slug/backups/:name",
  async (req) => {
    await backups.deleteBackup(req.params.slug, req.params.name);
    return { ok: true };
  }
);

app.register(async (instance) => {
  instance.get<Slug>("/servers/:slug/logs", { websocket: true }, (socket, req) => {
    const token = (req.query as Record<string, string>)?.token;
    if (!checkWsAuth(token)) {
      socket.close(4001, "unauthorized");
      return;
    }
    const stop = mc.streamLogs(req.params.slug, (line) => {
      if (socket.readyState === socket.OPEN) socket.send(line);
    });
    socket.on("close", stop);
  });
});

app.listen({ port: PORT, host: "0.0.0.0" }).then(() => {
  app.log.info(`agent listening on :${PORT}`);
  startPackRepair(app.log);
});
