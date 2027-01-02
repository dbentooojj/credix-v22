import assert from "node:assert/strict";
import { AddressInfo } from "node:net";
import { after, test } from "node:test";
import express from "express";
import { createLoginRateLimiter } from "./login-rate-limit";

const servers: ReturnType<express.Express["listen"]>[] = [];

after(async () => {
  await Promise.all(servers.map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
});

async function startServer(trustProxy: number, now: () => number): Promise<string> {
  const app = express();
  app.set("trust proxy", trustProxy);
  app.use(express.json());
  const limit = createLoginRateLimiter(now);
  app.post("/auth/login", limit, (req, res) => res.sendStatus(req.body?.valid ? 200 : 401));
  app.post("/auth/options", limit, (req, res) => {
    limit.trackChallenge(res, req.body.challenge);
    res.sendStatus(200);
  });
  app.post("/auth/verified", (req, res) => {
    limit.confirmChallenge(req, req.body.challenge);
    res.sendStatus(200);
  });
  const server = app.listen(0);
  servers.push(server);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/auth/login`;
}

test("bloqueia após dez falhas e informa o tempo restante sem prolongar o bloqueio", async () => {
  let currentTime = 0;
  const url = await startServer(0, () => currentTime);

  for (let attempt = 0; attempt < 10; attempt += 1) {
    assert.equal((await fetch(url, { method: "POST" })).status, 401);
  }

  const blocked = await fetch(url, { method: "POST" });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get("retry-after"), "900");
  assert.match((await blocked.json()).message, /15 minutos/);
  currentTime = 15 * 60 * 1000 - 1500;
  const almost = await fetch(url, { method: "POST" });
  assert.equal(almost.headers.get("retry-after"), "2");
  assert.match((await almost.json()).message, /2 segundos/);

  currentTime += 15 * 60 * 1000;
  assert.equal((await fetch(url, { method: "POST" })).status, 401);
});

test("acessos corretos não consomem o limite nem apagam falhas anteriores", async () => {
  const url = await startServer(0, () => 0);
  const login = (valid: boolean) => fetch(url, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "owner@example.com", valid }),
  });
  for (let i = 0; i < 9; i++) assert.equal((await login(false)).status, 401);
  for (let i = 0; i < 15; i++) assert.equal((await login(true)).status, 200);
  assert.equal((await login(false)).status, 401);
  assert.equal((await login(false)).status, 429);
});

test("uma confirmação biométrica libera apenas o desafio verificado, uma única vez", async () => {
  const url = await startServer(0, () => 0);
  const post = (path: string, challenge: string) => fetch(new URL(path, url), {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ challenge }),
  });
  for (let i = 0; i < 10; i++) assert.equal((await post("options", String(i))).status, 200);
  assert.equal((await post("options", "extra")).status, 429);
  await post("verified", "1");
  await post("verified", "1");
  assert.equal((await post("options", "extra")).status, 200);
  assert.equal((await post("options", "extra-2")).status, 429);
});

test("separa os clientes pelo IP fornecido pelo proxy confiavel", async () => {
  const url = await startServer(1, () => 0);
  const postAs = (ip: string) => fetch(url, { method: "POST", headers: { "X-Forwarded-For": ip } });

  for (let attempt = 0; attempt < 10; attempt += 1) {
    assert.equal((await postAs("198.51.100.10")).status, 401);
  }

  assert.equal((await postAs("198.51.100.10")).status, 429);
  assert.equal((await postAs("198.51.100.11")).status, 401);
});

test("ignora X-Forwarded-For quando o proxy nao e confiavel", async () => {
  const url = await startServer(0, () => 0);
  for (let attempt = 0; attempt < 10; attempt += 1) {
    assert.equal((await fetch(url, { method: "POST", headers: { "X-Forwarded-For": `198.51.100.${attempt}` } })).status, 401);
  }

  assert.equal((await fetch(url, { method: "POST", headers: { "X-Forwarded-For": "198.51.100.99" } })).status, 429);
});

test("nao permite contornar o limite da conta alterando X-Forwarded-For", async () => {
  const url = await startServer(1, () => 0);
  const postAs = (ip: string, email: string) => fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": ip },
    body: JSON.stringify({ email, password: "invalid" }),
  });

  for (let attempt = 0; attempt < 10; attempt += 1) {
    assert.equal((await postAs(`198.51.100.${attempt}`, " OWNER@EXAMPLE.COM ")).status, 401);
  }

  assert.equal((await postAs("198.51.100.99", "owner@example.com")).status, 429);
  assert.equal((await postAs("198.51.100.99", "other@example.com")).status, 401);
});
