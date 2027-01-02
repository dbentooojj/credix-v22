import { createHash, randomUUID } from "node:crypto";
import jwt, { type SignOptions } from "jsonwebtoken";
import { env } from "../config/env";
import { prisma } from "./prisma";

export type SessionUser = {
  sub: string;
  email: string;
  name: string;
  role: "ADMIN";
};

const MAX_SESSION_MS = 8 * 60 * 60 * 1000;

export function idleDeadline(now: Date, expiresAt: Date) {
  return new Date(Math.min(now.getTime() + env.SESSION_IDLE_MINUTES * 60_000, expiresAt.getTime()));
}

// A mobile session needs both the HTTP-only cookie and the current app instance.
// Only the digest is included in the signed cookie.
function instanceDigest(instance?: string) {
  return instance ? createHash("sha256").update(instance).digest("base64url") : undefined;
}

export async function createSession(userId: number, instance?: string) {
  const id = randomUUID();
  const now = new Date();
  const token = jwt.sign({ sid: id, instance: instanceDigest(instance) }, env.JWT_SECRET, {
    expiresIn: env.JWT_EXPIRES_IN as SignOptions["expiresIn"],
  });
  // Older deployments can still specify 7d. The database always enforces the shorter limit.
  const { exp } = jwt.decode(token) as { exp: number };
  const expiresAt = new Date(Math.min(exp * 1000, now.getTime() + MAX_SESSION_MS));
  await prisma.authSession.deleteMany({ where: { idleExpiresAt: { lte: now } } });
  await prisma.authSession.create({
    data: { id, userId, expiresAt, idleExpiresAt: idleDeadline(now, expiresAt) },
  });
  return { token, expiresAt };
}

export function sessionId(token: unknown, instance?: string, maxAgeSeconds = MAX_SESSION_MS / 1000): string | null {
  if (typeof token !== "string") return null;
  try {
    const payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ["HS256"], maxAge: maxAgeSeconds });
    if (typeof payload === "string" || payload.instance !== instanceDigest(instance)) return null;
    return typeof payload.sid === "string" ? payload.sid : null;
  } catch {
    return null;
  }
}
