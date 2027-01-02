import assert from "node:assert/strict";
import { test } from "node:test";
import { resumeInstance, sessionFetch, suspendInstance } from "./sessionFetch";

test("a phone locks at 30 seconds, even when background timers are suspended", async t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const userAgentData = { mobile: true };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { userAgentData } });
  t.after(() => {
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
