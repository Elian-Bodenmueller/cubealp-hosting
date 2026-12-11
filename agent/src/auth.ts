import type { FastifyReply, FastifyRequest } from "fastify";

const SHARED_SECRET = process.env.AGENT_SHARED_SECRET;

if (!SHARED_SECRET) {
  throw new Error("AGENT_SHARED_SECRET env var is required");
}

export function requireAuth(req: FastifyRequest, reply: FastifyReply, done: () => void) {
  const header = req.headers.authorization;
  if (header !== `Bearer ${SHARED_SECRET}`) {
    reply.code(401).send({ error: "unauthorized" });
    return;
  }
  done();
}

export function checkWsAuth(token: string | undefined): boolean {
  return token === SHARED_SECRET;
}
