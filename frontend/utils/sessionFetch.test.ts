import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clearInstance, restoreInstanceForReload, resumeInstance, saveInstanceForReload, sessionFetch, suspendInstance,
} from "./sessionFetch";

test("a phone locks at 30 seconds, even when background timers are suspended", async t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const userAgentData = { mobile: true };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { userAgentData } });
  t.after(() => {
    clearInstance();
    if (original) Object.defineProperty(globalThis, "navigator", original);
    else Reflect.deleteProperty(globalThis, "navigator");
  });

  let now = 100;
  t.mock.method(Date, "now", () => now);
  let header: string | null = null;
  t.mock.method(globalThis, "fetch", async (_path: string, init?: RequestInit) => {
    header = new Headers(init?.headers).get("X-Credix-Instance");
    return new Response();
  });

  assert.equal(resumeInstance(), false);
  await sessionFetch("/auth/login");
  const first = header;
  assert.ok(first);
  suspendInstance();
  now += 29_999;
  assert.equal(resumeInstance(), true);
  await sessionFetch("/api/dashboard");
  assert.equal(header, first);

  suspendInstance();
  now += 20_000;
  suspendInstance(); // pagehide and visibilitychange can both fire.
  now += 10_000;
  await sessionFetch("/auth/me");
  assert.equal(header, null);
  assert.equal(resumeInstance(), false);
  await sessionFetch("/auth/passkeys/login/verify");
  assert.ok(header && header !== first);
  assert.equal(resumeInstance(), true);

  userAgentData.mobile = false;
  suspendInstance();
  now += 40_000;
  assert.equal(resumeInstance(), true);
  await sessionFetch("/auth/me");
  assert.equal(header, null);
});

test("a phone hands off the binding only to a prompt reload of the same page", async t => {
  const storage = new Map<string, string>();
  const page = { pathname: "/app/carteira" };
  let navigation = "reload";
  let now = 100;
  const mocks = {
    navigator: { userAgentData: { mobile: true } },
    location: page,
    performance: { getEntriesByType: () => [{ type: navigation }] },
    sessionStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
  };
  for (const [key, value] of Object.entries(mocks)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  t.mock.method(Date, "now", () => now);
  let header: string | null = null;
  t.mock.method(globalThis, "fetch", async (_path: string, init?: RequestInit) => {
    header = new Headers(init?.headers).get("X-Credix-Instance");
    return new Response();
  });

  await sessionFetch("/auth/passkeys/login/verify");
  const binding = header;
  assert.ok(binding);
  suspendInstance();
  assert.equal(storage.size, 0);
  now += 10_000;
  saveInstanceForReload();
  const [[key, value]] = storage;
  clearInstance();
  assert.equal(storage.size, 0);

  function restore(type: string, path: string, elapsed: number) {
    navigation = type;
    page.pathname = path;
    now = 100 + elapsed;
    storage.set(key, value);
    restoreInstanceForReload();
    assert.equal(storage.size, 0);
    return resumeInstance();
  }
  assert.equal(restore("navigate", "/app/carteira", 11_000), false);
  assert.equal(restore("back_forward", "/app/carteira", 11_000), false);
  assert.equal(restore("reload", "/app/extrato", 11_000), false);
  assert.equal(restore("reload", "/app/carteira", 30_000), false);
  assert.equal(restore("reload", "/app/carteira", 29_999), true);
  await sessionFetch("/auth/me");
  assert.equal(header, binding);
  clearInstance();
  restoreInstanceForReload();
  assert.equal(resumeInstance(), false);
});
