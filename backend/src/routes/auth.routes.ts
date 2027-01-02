import bcrypt from "bcryptjs";
import { Router } from "express";
import { env } from "../config/env";
import { idleDeadline } from "../lib/jwt";
import { cookieOptions, issueSession, requestSessionId } from "../lib/session-cookie";
import { passkeyRoutes } from "./passkeys.routes";
import { prisma } from "../lib/prisma";
import { requireAuthApi } from "../middleware/auth";
import { createLoginRateLimiter } from "../middleware/login-rate-limit";
import { AppError } from "../middleware/error-handler";
import {
  changePasswordSchema,
  loginSchema,
  updateProfileSchema,
} from "../schemas/auth.schemas";

const router = Router();

router.use("/auth/passkeys", passkeyRoutes);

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

  await issueSession(req, res, user.id);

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
  const id = requestSessionId(req);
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

router.patch("/auth/password", requireAuthApi, createLoginRateLimiter(), async (req, res) => {
  if (!req.is("application/json")) throw new AppError("Formato inválido.", 415);
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) throw new AppError(parsed.error.issues[0].message);
  const { currentPassword, newPassword } = parsed.data;
  const { userId, id } = req.session!;
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { passwordHash: true } });
  if (!await bcrypt.compare(currentPassword, user.passwordHash)) throw new AppError("Senha atual incorreta.", 403);
  if (newPassword === currentPassword) throw new AppError("Escolha uma senha diferente da atual.");
  const passwordHash = await bcrypt.hash(newPassword, 12);
  await prisma.$transaction(async tx => {
    const updated = await tx.user.updateMany({
      where: { id: userId, passwordHash: user.passwordHash }, data: { passwordHash },
    });
    if (!updated.count) throw new AppError("A senha mudou. Tente novamente.", 409);
    await tx.authSession.deleteMany({ where: { userId, id: { not: id } } });
    await tx.passkeyChallenge.deleteMany({ where: { sessionId: id } });
  });
  res.json({ changed: true });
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
