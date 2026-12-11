import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { FastifyReply, FastifyRequest, RouteGenericInterface } from "fastify";

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) throw new Error("JWT_SECRET env var is required");

export const COOKIE_NAME = "mc_session";

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 12);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function issueSession(reply: FastifyReply, userId: string): void {
  const token = jwt.sign({ sub: userId }, JWT_SECRET!, { expiresIn: "30d" });
  reply.setCookie(COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
}

export function clearSession(reply: FastifyReply): void {
  reply.clearCookie(COOKIE_NAME, { path: "/" });
}

export interface AuthedRequest<T extends RouteGenericInterface = RouteGenericInterface>
  extends FastifyRequest<T> {
  userId?: string;
}

export function requireUser(req: AuthedRequest, reply: FastifyReply, done: () => void) {
  const token = req.cookies?.[COOKIE_NAME];
  if (!token) {
    reply.code(401).send({ error: "not authenticated" });
    return;
  }
  try {
    const payload = jwt.verify(token, JWT_SECRET!) as { sub: string };
    req.userId = payload.sub;
    done();
  } catch {
    reply.code(401).send({ error: "invalid session" });
  }
}

export function verifyTokenString(token: string): string | null {
  try {
    const payload = jwt.verify(token, JWT_SECRET!) as { sub: string };
    return payload.sub;
  } catch {
    return null;
  }
}

// WebSocket upgrade requests still carry the session cookie (browsers attach
// cookies to the handshake automatically), so reuse the same cookie-based auth.
export function userIdFromCookieHeader(req: FastifyRequest): string | null {
  const token = req.cookies?.[COOKIE_NAME];
  if (!token) return null;
  return verifyTokenString(token);
}
