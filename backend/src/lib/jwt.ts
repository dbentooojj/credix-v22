import { randomUUID } from "node:crypto";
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

export async function createSession(userId: number) {
  const id = randomUUID();
  const now = new Date();
  const token = jwt.sign({ sid: id }, env.JWT_SECRET, {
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

export function sessionId(token: unknown): string | null {
  if (typeof token !== "string") return null;
  try {
    const payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ["HS256"], maxAge: "8h" });
    return typeof payload !== "string" && typeof payload.sid === "string" ? payload.sid : null;
  } catch {
    return null;
  }
}
