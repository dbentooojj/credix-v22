import type { Response } from "express";
import { env } from "../config/env";
import { createSession } from "./jwt";

export const cookieOptions = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: env.COOKIE_SECURE,
  path: "/",
};

export async function issueSession(res: Response, userId: number) {
  const { token, expiresAt } = await createSession(userId);
  res.cookie(env.COOKIE_NAME, token, { ...cookieOptions, expires: expiresAt });
}
