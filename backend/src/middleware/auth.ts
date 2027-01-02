import type { NextFunction, Request, Response } from "express";
import { requestSessionId } from "../lib/session-cookie";
import { prisma } from "../lib/prisma";

export async function requireAuthApi(req: Request, res: Response, next: NextFunction) {
  res.set("Cache-Control", "no-store");
  const id = requestSessionId(req);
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
