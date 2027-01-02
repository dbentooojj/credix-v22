import type { Request, Response } from "express";
import { env } from "../config/env";
import { createSession, sessionId } from "./jwt";

const instanceHeader = "X-Credix-Instance";

export function requestSessionId(req: Request) {
  return sessionId(req.cookies?.[env.COOKIE_NAME], req.get(instanceHeader));
}

export const cookieOptions = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: env.COOKIE_SECURE,
  path: "/",
};

export async function issueSession(req: Request, res: Response, userId: number) {
  const { token, expiresAt } = await createSession(userId, req.get(instanceHeader));
  res.set("Cache-Control", "no-store");
  res.cookie(env.COOKIE_NAME, token, { ...cookieOptions, expires: expiresAt });
}
