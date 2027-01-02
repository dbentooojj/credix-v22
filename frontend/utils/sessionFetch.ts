export function isPhone() {
  // A narrow desktop window should still use the regular sign-in form.
  const { userAgentData, userAgent } = navigator as Navigator & { userAgentData?: { mobile: boolean } };
  return userAgentData?.mobile ?? /iPhone|iPod|Android.*Mobile/i.test(userAgent);
}

// The server binds mobile cookies to this document. Never persist the instance
// in browser storage, since the browser can restore tabs after a cold start.
let instance: string | undefined;
let hiddenAt: number | undefined;
const gracePeriod = 30_000;

export function suspendInstance() {
  hiddenAt ??= Date.now();
}

function expireIfHidden() {
  if (hiddenAt === undefined) return;
  const elapsed = Date.now() - hiddenAt;
  if (elapsed < 0 || elapsed >= gracePeriod) instance = undefined;
}

export function resumeInstance() {
  expireIfHidden();
  hiddenAt = undefined;
  return !isPhone() || !!instance;
}

export function sessionFetch(path: string, init?: RequestInit) {
  if (!isPhone()) return fetch(path, init);
  expireIfHidden();
  if (!instance && (path === "/auth/login" || path === "/auth/passkeys/login/verify")) {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    instance = Array.from(bytes, value => value.toString(16).padStart(2, "0")).join("");
  }
  const headers = new Headers(init?.headers);
  if (instance) headers.set("X-Credix-Instance", instance);
  return fetch(path, { ...init, mode: "same-origin", headers });
}
