import type { NextFunction, Request, Response } from "express";
import { env } from "../config/env";
import { sessionId } from "../lib/jwt";
import { prisma } from "../lib/prisma";

export async function requireAuthApi(req: Request, res: Response, next: NextFunction) {
  res.set("Cache-Control", "no-store");
  const id = sessionId(req.cookies?.[env.COOKIE_NAME]);
  if (!id) return res.status(401).json({ message: "Nao autenticado" });

  // Reading data, including background fetches, never extends a session.
  const record = await prisma.authSession.findUnique({
    where: { id },
    include: { user: { select: { name: true, email: true, role: true } } },
  });
  const now = new Date();
  if (!record || record.idleExpiresAt <= now || record.expiresAt <= now) {
    return res.status(401).json({ message: "Sessao invalida ou expirada" });
  }

  const { user, ...session } = record;
  req.user = { sub: String(session.userId), ...user };
  req.session = session;
  return next();
}
