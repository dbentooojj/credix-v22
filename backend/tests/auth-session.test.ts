import "express-async-errors";
import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import bcrypt from "bcryptjs";
import express from "express";
import cookieParser from "cookie-parser";
import jwt from "jsonwebtoken";

const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl || !new URL(testUrl).pathname.startsWith("/credix_ownership_test_")) {
  throw new Error("Use o banco temporário de test:ownership.");
}
Object.assign(process.env, {
  DATABASE_URL: testUrl, NODE_ENV: "test", JWT_SECRET: "auth-session-test-only",
  JWT_EXPIRES_IN: "7d", SESSION_IDLE_MINUTES: "30", // Legacy production settings
});

test("session limits apply to every API and cannot be reset by updating the profile", async (t) => {
  const { authRoutes } = require("../src/routes/auth.routes");
  const { prisma } = require("../src/lib/prisma") as typeof import("../src/lib/prisma");
  const { env } = require("../src/config/env");
  const { requireAuthApi } = require("../src/middleware/auth");
  const app = express();
  app.use(express.json(), cookieParser(), authRoutes);
  app.get("/private", requireAuthApi, (_req, res) => res.sendStatus(200));
  const server = app.listen(0, "127.0.0.1");
  t.after(async () => {
    server.close();
    await prisma.$disconnect();
  });
  await once(server, "listening");
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  const base = "http://127.0.0.1:" + addr.port;
  const email = "session@test.invalid";
  const password = "test-only";
  const user = await prisma.user.create({
    data: { email, name: "Session", passwordHash: await bcrypt.hash(password, 4) },
  });
  const login = async () => {
    const res = await fetch(base + "/auth/login", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }),
    });
    assert.equal(res.status, 200);
    return res.headers.get("set-cookie")!.split(";")[0];
  };
  const cookie = await login();
  const call = (path: string, method = "GET", body?: object, auth = cookie) => fetch(base + path, {
    method, headers: { cookie: auth, "Content-Type": "application/json", "X-Credix-Activity": "1" },
    body: JSON.stringify(body),
  });
  const where = { userId: user.id };
  const original = await prisma.authSession.findFirstOrThrow({ where });
  const now = Date.now();
  assert.ok(Math.abs(original.idleExpiresAt.getTime() - now - 300_000) < 3000);
  assert.ok(Math.abs(original.expiresAt.getTime() - now - 28_800_000) < 3000);
  assert.equal((await call("/private")).status, 200);
  assert.equal((await call("/auth/me")).status, 200);
  const profile = await call("/auth/profile", "PATCH", { name: "Updated", email });
  assert.equal(profile.status, 200);
  assert.equal(profile.headers.get("set-cookie"), null);
  assert.deepEqual(await prisma.authSession.findFirst({ where }), original);
  const soon = new Date(Date.now() + 60_000);
  await prisma.authSession.updateMany({ where, data: { expiresAt: soon, idleExpiresAt: new Date(Date.now() + 5000) } });
  assert.equal((await call("/auth/activity", "POST")).status, 200);
  assert.deepEqual((await prisma.authSession.findFirstOrThrow({ where })).idleExpiresAt, soon);

  for (const field of ["idleExpiresAt", "expiresAt"]) {
    await prisma.authSession.updateMany({ where, data: { expiresAt: soon, idleExpiresAt: soon, [field]: new Date(0) } });
    assert.equal((await call("/private")).status, 401);
    assert.equal((await call("/auth/activity", "POST")).status, 401);
  }
  const legacy = jwt.sign({ sub: String(user.id) }, env.JWT_SECRET);
  assert.equal((await call("/private", "GET", undefined, env.COOKIE_NAME + "=" + legacy)).status, 401);
  const fresh = await login();
  const otherDevice = await login();
  assert.equal((await call("/auth/logout", "POST", undefined, fresh)).status, 200);
  assert.equal((await call("/private", "GET", undefined, fresh)).status, 401);
  assert.equal((await call("/private", "GET", undefined, otherDevice)).status, 200);
});

test("passkeys require the correct origin, session, password and a fresh single-use challenge", async (t) => {
  const { authRoutes } = require("../src/routes/auth.routes");
  const { errorHandler } = require("../src/middleware/error-handler");
  const { prisma } = require("../src/lib/prisma") as typeof import("../src/lib/prisma");
  const app = express();
  app.use(express.json(), cookieParser(), authRoutes, errorHandler);
  const server = app.listen(0, "127.0.0.1");
  t.after(async () => {
    server.close();
    await prisma.$disconnect();
  });
  await once(server, "listening");
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  const base = "http://127.0.0.1:" + addr.port + "/auth";
  const post = (path: string, cookie = "", data = {}, origin = "http://localhost:3000") =>
    fetch(base + path, {
      method: "POST", headers: { cookie, origin, "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  const getCookie = (res: Response) => res.headers.get("set-cookie")!.split(";")[0];
  const password = "passkey-test-only";
  async function account(email: string) {
    const user = await prisma.user.create({
      data: { name: "Test", email, passwordHash: await bcrypt.hash(password, 4) },
    });
    return { user, cookie: getCookie(await post("/login", "", { email, password })) };
  }
  const a = await account("passkey-a@test.invalid");
  const b = await account("passkey-b@test.invalid");
  const enroll = "/passkeys/register/options";
  const login = "/passkeys/login/options";
  assert.equal((await post(login, "", {}, "https://example.invalid")).status, 403);
  assert.equal((await post(enroll)).status, 401);
  assert.equal((await post(enroll, a.cookie, { password: "wrong" })).status, 403);
  const options = await post(enroll, a.cookie, { password });
  assert.equal(options.status, 200);
  const creation = await options.json();
  assert.equal(creation.rp.id, "localhost");
  assert.equal(creation.authenticatorSelection.userVerification, "required");
  assert.equal(creation.authenticatorSelection.residentKey, "required");
  assert.equal(creation.user.id, Buffer.from(a.user.passkeyHandle).toString("base64url"));
  const challenge = getCookie(options);
  const check = "/passkeys/register/verify";
  const wrongSession = await post(check, b.cookie + "; " + challenge);
  assert.match((await wrongSession.json()).message, /expirou/);
  const wrongFlow = await post("/passkeys/login/verify", challenge);
  assert.match((await wrongFlow.json()).message, /expirou/);
  const attempt = () => post(check, a.cookie + "; " + challenge);
  const results = await Promise.all([attempt(), attempt()]);
  const messages = await Promise.all(results.map(async result => (await result.json()).message));
  assert.equal(messages.filter(message => /expirou/.test(message)).length, 1);
  assert.equal(await prisma.passkey.count({ where: { userId: a.user.id } }), 0);

  const signIn = await post(login);
  const request = await signIn.json();
  assert.equal(request.userVerification, "required");
  assert.equal(request.allowCredentials?.length ?? 0, 0);
  await prisma.passkeyChallenge.updateMany({
    where: { challenge: request.challenge }, data: { expiresAt: new Date(0) },
  });
  const expired = await post("/passkeys/login/verify", getCookie(signIn));
  assert.match((await expired.json()).message, /expirou/);

  const key = await prisma.passkey.create({
    data: { id: "test-key", userId: a.user.id, name: "Celular", publicKey: new Uint8Array([1]), counter: 0 },
  });
  const list = (cookie: string) => fetch(base + "/passkeys", { headers: { cookie } }).then(res => res.json());
  assert.deepEqual(await list(b.cookie), []);
  assert.deepEqual(Object.keys((await list(a.cookie))[0]).sort(), ["createdAt", "id", "lastUsedAt", "name"]);
  const remove = (cookie: string, value = password) => post("/passkeys/remove", cookie, { id: key.id, password: value });
  assert.equal((await remove(b.cookie)).status, 404);
  assert.equal((await remove(a.cookie, "wrong")).status, 403);
  assert.equal((await remove(a.cookie)).status, 200);
  assert.deepEqual(await list(a.cookie), []);
});
