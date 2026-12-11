import "dotenv/config";
import Fastify from "fastify";
import cookiePlugin from "@fastify/cookie";
import corsPlugin from "@fastify/cors";
import websocketPlugin from "@fastify/websocket";
import { migrate, pool } from "./db";
import { syncRoutesFromDb } from "./router";
import { startOffsiteBackups } from "./offsite";
import { startMonitoring } from "./monitor";
import scalerRoutes, { startIdleSleeper } from "./scaler";
import authRoutes from "./routes/auth";
import serverRoutes from "./routes/servers";
import billingRoutes from "./routes/billing";
import adminRoutes from "./routes/admin";
import modpackRoutes from "./routes/modpacks";
import publicRoutes from "./routes/public";
import redditRoutes from "./routes/reddit";
import { startBillingReconciliation } from "./billing";
import { startStatusSync } from "./statusSync";

const PORT = Number(process.env.PORT || 8080);
const PANEL_WEB_URL = process.env.PANEL_WEB_URL || "http://localhost:5173";

// Only Caddy can reach this API (no published port), so trust exactly that one
// hop for the client IP - needed for per-IP rate limits.
const app = Fastify({ logger: true, trustProxy: (_address, hop) => hop === 0 });

app.register(cookiePlugin);
app.register(corsPlugin, { origin: PANEL_WEB_URL, credentials: true });
app.register(websocketPlugin);

// Stripe needs the raw request body to verify webhook signatures; capture it
// for /billing/webhook, JSON-parse everything else as usual.
app.addContentTypeParser("application/json", { parseAs: "buffer" }, (req, body, done) => {
  if (req.url.split("?")[0] === "/billing/webhook") {
    done(null, body);
    return;
  }
  try {
    const json = (body as Buffer).length ? JSON.parse((body as Buffer).toString("utf8")) : {};
    done(null, json);
  } catch (err) {
    done(err as Error, undefined);
  }
});

// File uploads are streamed through to the agent unparsed (see uploadFiles).
app.addContentTypeParser("multipart/form-data", (_req, _payload, done) => done(null));

app.get("/health", async () => ({ ok: true }));

app.register(authRoutes);
app.register(serverRoutes);
app.register(billingRoutes);
app.register(adminRoutes);
app.register(modpackRoutes);
app.register(publicRoutes);
app.register(scalerRoutes);
app.register(redditRoutes);

async function main() {
  await migrate();
  // Server addresses follow BASE_DOMAIN, so a domain change is just an env change.
  await pool.query(
    `UPDATE servers SET hostname = COALESCE(custom_domain, COALESCE(address_name, slug) || '.' || $1)
     WHERE status != 'deleted' AND hostname IS DISTINCT FROM COALESCE(custom_domain, COALESCE(address_name, slug) || '.' || $1)`,
    [process.env.BASE_DOMAIN]
  );
  await syncRoutesFromDb().catch((err) => app.log.error(err, "router sync failed"));
  const stopBilling = startBillingReconciliation(app.log);
  const stopOffsite = startOffsiteBackups(app.log);
  const stopMonitoring = startMonitoring(app.log);
  const stopSleeper = startIdleSleeper(app.log);
  const stopStatusSync = startStatusSync(app.log);
  app.addHook("onClose", async () => {
    stopBilling();
    stopOffsite();
    stopMonitoring();
    stopSleeper();
    stopStatusSync();
  });
  await app.listen({ port: PORT, host: "0.0.0.0" });
  app.log.info(`panel api listening on :${PORT}`);
}

main().catch((err) => {
  app.log.error(err);
  process.exit(1);
});
