import { Prisma } from "@prisma/client";
import {
  generateAuthenticationOptions, generateRegistrationOptions,
  verifyAuthenticationResponse, verifyRegistrationResponse,
} from "@simplewebauthn/server";
import bcrypt from "bcryptjs";
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { env } from "../config/env";
import { prisma } from "../lib/prisma";
import { hasRecentMobileLogin, issueSession } from "../lib/session-cookie";
import { requireAuthApi } from "../middleware/auth";
import { AppError } from "../middleware/error-handler";
import { createLoginRateLimiter } from "../middleware/login-rate-limit";

const router = Router();
const production = env.NODE_ENV === "production";
// Use Caddy's canonical origin, never the request's Host or forwarded headers.
const origin = production ? "https://www.credix.app.br" : "http://localhost:3000";
const rpID = new URL(origin).hostname;
const timeout = 120_000;
const cookie = production ? "__Host-credix-passkey" : "credix-passkey";
const cookieOptions = { httpOnly: true, secure: production || env.COOKIE_SECURE, sameSite: "strict" as const, path: "/" };
const managementLimit = createLoginRateLimiter();
const passkeyLoginLimit = createLoginRateLimiter();
const keySummary = { id: true, name: true, createdAt: true, lastUsedAt: true };
const encoded = z.string().min(1).max(65536).regex(/^[A-Za-z0-9_-]+$/);
const credentialId = encoded.max(1400);
const credential = z.object({
  id: credentialId, rawId: credentialId, type: z.literal("public-key"),
  clientExtensionResults: z.object({}).default({}),
});
const registration = credential.extend({
  response: z.object({ clientDataJSON: encoded, attestationObject: encoded }),
});
const assertion = credential.extend({
  response: z.object({ clientDataJSON: encoded, authenticatorData: encoded, signature: encoded, userHandle: encoded.optional() }),
});

router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  if (req.method !== "GET" && (req.get("Origin") !== origin || !req.is("application/json"))) {
    return res.status(403).json({ message: "Abra o Credix pelo endereço oficial para usar uma chave de acesso." });
  }
  next();
});

async function confirmPassword(req: Request) {
  const { password } = z.object({ password: z.string().min(1).max(1024) }).parse(req.body);
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: req.session!.userId },
    select: { id: true, passwordHash: true, passkeyHandle: true, email: true, name: true },
  });
  if (!await bcrypt.compare(password, user.passwordHash)) throw new AppError("Senha incorreta.", 403);
  return user;
}

async function begin(res: Response, challenge: string, sessionId: string | null, credentialId?: string) {
  await prisma.passkeyChallenge.deleteMany({ where: { expiresAt: { lte: new Date() } } });
  const record = await prisma.passkeyChallenge.create({
    data: { challenge, sessionId, credentialId, expiresAt: new Date(Date.now() + timeout) },
  });
  res.cookie(cookie, record.id, { ...cookieOptions, maxAge: timeout });
}

async function consume(req: Request, res: Response, sessionId: string | null) {
  const id = req.cookies?.[cookie];
  res.clearCookie(cookie, cookieOptions);
  const expired = new AppError("A solicitação expirou. Tente novamente.");
  if (typeof id !== "string") throw expired;
  // Only one request can consume a challenge. A null session is valid only for sign-in.
  const [record] = await prisma.$queryRaw<Array<{ challenge: string; credentialId: string | null }>>`
    DELETE FROM "PasskeyChallenge"
    WHERE "id" = ${id} AND "sessionId" IS NOT DISTINCT FROM ${sessionId}
      AND "expiresAt" > ${new Date()}
    RETURNING "challenge", "credentialId"
  `;
  if (!record) throw expired;
  return {
    requestedId: record.credentialId,
    expectedChallenge: record.challenge, expectedOrigin: origin,
    expectedRPID: rpID, requireUserVerification: true,
  };
}

router.get("/", requireAuthApi, async (req, res) => {
  const keys = await prisma.passkey.findMany({
    where: { userId: req.session!.userId }, select: keySummary, orderBy: { createdAt: "desc" },
  });
  res.json(keys);
});

router.post("/register/options", requireAuthApi, (req, res, next) => {
  if (req.body?.password === undefined && !hasRecentMobileLogin(req)) {
    return res.status(403).json({ code: "REAUTH_REQUIRED", message: "Confirme sua senha para continuar." });
  }
  next();
}, managementLimit, async (req, res) => {
  const user = req.body?.password !== undefined ? await confirmPassword(req) : await prisma.user.findUniqueOrThrow({
    where: { id: req.session!.userId },
    select: { id: true, passkeyHandle: true, email: true, name: true },
  });
  const keys = await prisma.passkey.findMany({ where: { userId: user.id }, select: { id: true } });
  const options = await generateRegistrationOptions({
    rpID, rpName: "Credix", timeout, userName: user.email, userDisplayName: user.name,
    userID: Buffer.from(user.passkeyHandle), excludeCredentials: keys,
    authenticatorSelection: { residentKey: "required", userVerification: "required", authenticatorAttachment: "platform" },
  });
  await begin(res, options.challenge, req.session!.id);
  managementLimit.trackChallenge(res, options.challenge);
  res.json(options);
});

router.post("/register/verify", requireAuthApi, async (req, res) => {
  const expected = await consume(req, res, req.session!.id);
  const { name, response } = z.object({ name: z.string().trim().min(1).max(60), response: registration }).parse(req.body);
  const result = await verifyRegistrationResponse({ ...expected, response }).catch(() => null);
  if (!result?.verified || result.registrationInfo.credential.id !== response.id) {
    throw new AppError("Não foi possível confirmar a nova chave.");
  }
  const { id, publicKey, counter } = result.registrationInfo.credential;
  try {
    const key = await prisma.passkey.create({
      data: { id, userId: req.session!.userId, name, publicKey, counter }, select: keySummary,
    });
    managementLimit.confirmChallenge(req, expected.expectedChallenge);
    res.status(201).json(key);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new AppError("Essa chave já foi cadastrada.", 409);
    }
    throw error;
  }
});

router.post("/remove", requireAuthApi, managementLimit, async (req, res) => {
  const id = credentialId.parse(req.body.id);
  const user = await confirmPassword(req);
  const removed = await prisma.passkey.deleteMany({ where: { id, userId: user.id } });
  if (!removed.count) throw new AppError("Chave não encontrada.", 404);
  res.json({ removed: true });
});

router.post("/login/options", passkeyLoginLimit, async (req, res) => {
  // Do not reveal whether a supplied ID exists. Validate ownership at verification.
  const id = credentialId.optional().parse(req.body?.credentialId);
  const options = await generateAuthenticationOptions({
    rpID, timeout, userVerification: "required",
    allowCredentials: id ? [{ id, transports: ["internal"] }] : undefined,
  });
  await begin(res, options.challenge, null, id);
  passkeyLoginLimit.trackChallenge(res, options.challenge);
  res.json(options);
});

router.post("/login/verify", async (req, res) => {
  const { requestedId, ...expected } = await consume(req, res, null);
  const response = assertion.parse(req.body);
  const invalid = new AppError("Chave inválida ou removida. Entre com sua senha.", 401);
  // With allowCredentials the authenticator can omit userHandle. An unscoped
  // sign-in still requires it, and a supplied handle must always match.
  if (requestedId ? response.id !== requestedId : !response.response.userHandle) throw invalid;
  const key = await prisma.passkey.findUnique({
    where: { id: response.id }, include: { user: { select: { passkeyHandle: true } } },
  });
  if (!key || (response.response.userHandle && response.response.userHandle !== Buffer.from(key.user.passkeyHandle).toString("base64url"))) {
    throw invalid;
  }
  const result = await verifyAuthenticationResponse({
    ...expected, response,
    credential: { id: key.id, publicKey: new Uint8Array(key.publicKey), counter: Number(key.counter) },
  }).catch(() => null);
  if (!result?.verified) throw invalid;
  const updated = await prisma.passkey.updateMany({
    where: { id: key.id, userId: key.userId, counter: key.counter },
    data: { counter: result.authenticationInfo.newCounter, lastUsedAt: new Date() },
  });
  if (!updated.count) throw invalid;
  await issueSession(req, res, key.userId);
  passkeyLoginLimit.confirmChallenge(req, expected.expectedChallenge);
  res.json({ authenticated: true });
});

export { router as passkeyRoutes };
