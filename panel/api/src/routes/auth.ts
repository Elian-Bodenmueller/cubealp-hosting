import type { FastifyInstance } from "fastify";
import crypto from "node:crypto";
import rateLimit from "@fastify/rate-limit";
import { pool, adminEmails } from "../db";
import { hashPassword, verifyPassword, issueSession, clearSession, requireUser } from "../auth";
import type { AuthedRequest } from "../auth";
import { sendMail } from "../mailer";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RESET_TTL_MS = 60 * 60 * 1000;
const PANEL_WEB_URL = process.env.PANEL_WEB_URL || "http://localhost:5173";

const normalizeEmail = (email: unknown) => (typeof email === "string" ? email.trim().toLowerCase() : "");
const hashToken = (token: string) => crypto.createHash("sha256").update(token).digest("hex");

const REF_RE = /^[a-z0-9][a-z0-9._-]{0,59}$/i;

// Per-IP limits against password guessing and signup/reset spam.
const limit = (max: number, minutes: number) => ({
  config: { rateLimit: { max, timeWindow: minutes * 60 * 1000 } },
});

export default async function authRoutes(app: FastifyInstance) {
  await app.register(rateLimit, {
    global: false,
    errorResponseBuilder: () => ({
      statusCode: 429,
      error: "too many attempts - please wait a few minutes and try again",
    }),
  });

  type SignupBody = { Body: { email: string; password: string; acceptTerms?: boolean; ref?: string } };
  app.post<SignupBody>("/auth/signup", limit(5, 60), async (req, reply) => {
    const email = normalizeEmail(req.body?.email);
    const password = req.body?.password;
    if (!EMAIL_RE.test(email)) {
      return reply.code(400).send({ error: "invalid email" });
    }
    if (typeof password !== "string" || password.length < 8) {
      return reply.code(400).send({ error: "password must be at least 8 characters" });
    }
    if (req.body.acceptTerms !== true) {
      return reply.code(400).send({ error: "please accept the terms of service and privacy policy" });
    }

    const existing = await pool.query("SELECT id FROM users WHERE lower(email) = $1", [email]);
    if (existing.rowCount) {
      return reply.code(409).send({ error: "email already registered" });
    }

    const passwordHash = await hashPassword(password);
    const isAdmin = adminEmails().includes(email);
    // Where the visitor first came from (?ref=tiktok1 or a referring site), for the admin's source report.
    const ref = typeof req.body.ref === "string" && REF_RE.test(req.body.ref) ? req.body.ref.toLowerCase() : null;
    const result = await pool.query(
      `INSERT INTO users (email, password_hash, is_admin, terms_accepted_at, signup_ref)
       VALUES ($1, $2, $3, now(), $4) RETURNING id, email, plan_id, is_admin`,
      [email, passwordHash, isAdmin, ref]
    );
    const user = result.rows[0];
    issueSession(reply, user.id);
    return reply.code(201).send({ user });
  });

  type LoginBody = { Body: { email: string; password: string } };
  app.post<LoginBody>("/auth/login", limit(10, 15), async (req, reply) => {
    const email = normalizeEmail(req.body?.email);
    const result = await pool.query(
      "SELECT id, email, plan_id, is_admin, password_hash FROM users WHERE lower(email) = $1",
      [email]
    );
    const user = result.rows[0];
    if (!user || typeof req.body?.password !== "string" || !(await verifyPassword(req.body.password, user.password_hash))) {
      return reply.code(401).send({ error: "invalid email or password" });
    }
    issueSession(reply, user.id);
    return {
      user: { id: user.id, email: user.email, plan_id: user.plan_id, is_admin: user.is_admin },
    };
  });

  // Always answers the same way so it can't be used to find out who has an account.
  app.post<{ Body: { email: string } }>("/auth/forgot-password", limit(5, 60), async (req) => {
    const email = normalizeEmail(req.body?.email);
    const generic = { ok: true, message: "If that email has an account, a reset link is on its way." };
    const user = (await pool.query("SELECT id, email FROM users WHERE lower(email) = $1", [email])).rows[0];
    if (!user) return generic;

    const token = crypto.randomBytes(32).toString("base64url");
    await pool.query("UPDATE password_resets SET used_at = now() WHERE user_id = $1 AND used_at IS NULL", [user.id]);
    await pool.query(
      "INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES ($1, $2, $3)",
      [hashToken(token), user.id, new Date(Date.now() + RESET_TTL_MS)]
    );
    const link = `${PANEL_WEB_URL}/reset-password?token=${encodeURIComponent(token)}`;
    const sent = await sendMail({
      to: user.email,
      subject: "Reset your Cubealp password",
      text:
        `Someone (hopefully you) asked to reset the password for your Cubealp account.\n\n` +
        `Open this link within the next hour to choose a new password:\n${link}\n\n` +
        `If you didn't ask for this, you can ignore this email - your password stays the same.`,
    }).catch((err) => {
      req.log.error(err, "password reset email failed");
      return false;
    });
    if (!sent) req.log.warn("password reset requested but email isn't configured/working (SMTP_* in .env)");
    return generic;
  });

  type ResetBody = { Body: { token: string; password: string } };
  app.post<ResetBody>("/auth/reset-password", limit(10, 60), async (req, reply) => {
    const { token, password } = req.body || ({} as ResetBody["Body"]);
    if (typeof password !== "string" || password.length < 8) {
      return reply.code(400).send({ error: "password must be at least 8 characters" });
    }
    if (typeof token !== "string" || !token) {
      return reply.code(400).send({ error: "this reset link is invalid or has expired" });
    }
    const passwordHash = await hashPassword(password);
    // Single use: the UPDATE claims the token atomically, so two requests can't both use it.
    const claimed = await pool.query(
      `UPDATE password_resets SET used_at = now()
       WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()
       RETURNING user_id`,
      [hashToken(token)]
    );
    if (!claimed.rowCount) {
      return reply.code(400).send({ error: "this reset link is invalid or has expired" });
    }
    const userId = claimed.rows[0].user_id;
    await pool.query("UPDATE users SET password_hash = $1 WHERE id = $2", [passwordHash, userId]);
    await pool.query("UPDATE password_resets SET used_at = now() WHERE user_id = $1 AND used_at IS NULL", [userId]);
    issueSession(reply, userId);
    return { ok: true };
  });

  app.post("/auth/logout", async (_req, reply) => {
    clearSession(reply);
    return { ok: true };
  });

  app.get("/auth/me", { onRequest: requireUser }, async (req: AuthedRequest, reply) => {
    const result = await pool.query("SELECT id, email, plan_id, is_admin FROM users WHERE id = $1", [
      req.userId,
    ]);
    if (!result.rowCount) return reply.code(404).send({ error: "not found" });
    return { user: result.rows[0] };
  });
}
