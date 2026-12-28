import bcrypt from "bcryptjs";
import { Router } from "express";
import { env } from "../config/env";
import { createSession, idleDeadline, sessionId } from "../lib/jwt";
import { prisma } from "../lib/prisma";
import { requireAuthApi } from "../middleware/auth";
import { createLoginRateLimiter } from "../middleware/login-rate-limit";
import {
  loginSchema,
  updateProfileSchema,
} from "../schemas/auth.schemas";

const router = Router();

const cookieOptions = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: env.COOKIE_SECURE,
  path: "/",
};

router.post("/auth/login", createLoginRateLimiter(), async (req, res) => {
  const { email, password } = loginSchema.parse(req.body);

  const user = await prisma.user.findUnique({
    where: { email: email.toLowerCase().trim() },
  });

  if (!user) {
    return res.status(401).json({ message: "E-mail ou senha invalidos" });
  }

  const validPassword = await bcrypt.compare(password, user.passwordHash);
  if (!validPassword) {
    return res.status(401).json({ message: "E-mail ou senha invalidos" });
  }

  const { token, expiresAt } = await createSession(user.id);
  res.cookie(env.COOKIE_NAME, token, { ...cookieOptions, expires: expiresAt });

  return res.json({
    message: "Login realizado com sucesso",
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
    },
  });
});

router.post("/auth/logout", async (req, res) => {
  const id = sessionId(req.cookies?.[env.COOKIE_NAME]);
  if (id) await prisma.authSession.deleteMany({ where: { id } });
  res.clearCookie(env.COOKIE_NAME, cookieOptions);
  return res.json({ message: "Logout realizado" });
});

router.get("/auth/me", requireAuthApi, (req, res) => {
  const { idleExpiresAt, expiresAt } = req.session!;
  return res.json({ user: req.user, idleExpiresAt, expiresAt, now: new Date() });
});

router.post("/auth/activity", requireAuthApi, async (req, res) => {
  if (req.get("X-Credix-Activity") !== "1") return res.sendStatus(400);
  const { id, expiresAt } = req.session!;
  const now = new Date();
  const idleExpiresAt = idleDeadline(now, expiresAt);
  // Never revive an expired or revoked session, even if logout raced this request.
  const result = await prisma.authSession.updateMany({
    where: { id, idleExpiresAt: { gt: now }, expiresAt: { gt: now } },
    data: { idleExpiresAt },
  });
  if (!result.count) return res.sendStatus(401);
  return res.json({ user: req.user, idleExpiresAt, expiresAt, now });
});

router.patch("/auth/profile", requireAuthApi, async (req, res) => {
  const userId = Number(req.user?.sub);
  if (!Number.isFinite(userId)) {
    return res.status(401).json({ message: "Nao autenticado" });
  }

  const { name, email } = updateProfileSchema.parse(req.body);
  const normalizedEmail = email.trim().toLowerCase();

  const existingUser = await prisma.user.findFirst({
    where: {
      email: normalizedEmail,
      id: { not: userId },
    },
    select: { id: true },
  });

  if (existingUser) {
    return res.status(409).json({ message: "Este e-mail ja esta em uso" });
  }

  const updatedUser = await prisma.user.update({
    where: { id: userId },
    data: {
      name: name.trim(),
      email: normalizedEmail,
    },
  });

  return res.json({
    message: "Perfil atualizado com sucesso",
    user: {
      id: updatedUser.id,
      name: updatedUser.name,
      email: updatedUser.email,
      role: updatedUser.role,
    },
  });
});

export { router as authRoutes };
