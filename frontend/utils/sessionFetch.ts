export function isPhone() {
  // A narrow desktop window should still use the regular sign-in form.
  const { userAgentData, userAgent } = navigator as Navigator & { userAgentData?: { mobile: boolean } };
  return userAgentData?.mobile ?? /iPhone|iPod|Android.*Mobile/i.test(userAgent);
}

// The server requires this random value alongside the HTTP-only mobile cookie.
let instance: string | undefined;
let hiddenAt: number | undefined;
const gracePeriod = 30_000;
const reloadKey = "credix:mobile-reload";

export function clearInstance() {
  instance = undefined;
  hiddenAt = undefined;
  try { sessionStorage.removeItem(reloadKey); } catch { /* Storage may be disabled. */ }
}

// Hand off only when unloading. A backgrounded tab keeps its binding in memory.
export function saveInstanceForReload() {
  expireIfHidden();
  if (!instance || hiddenAt === undefined) return;
  try {
    sessionStorage.setItem(reloadKey, JSON.stringify({ instance, hiddenAt, path: location.pathname }));
  } catch { /* Without tab storage a reload requires signing in again. */ }
}

export function restoreInstanceForReload() {
  if (!isPhone()) return;
  try {
    const raw = sessionStorage.getItem(reloadKey);
    sessionStorage.removeItem(reloadKey);
    if (!raw || instance) return;
    const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (navigation?.type !== "reload") return;
    const saved = JSON.parse(raw);
    if (saved?.path !== location.pathname || !Number.isSafeInteger(saved.hiddenAt) ||
        typeof saved.instance !== "string" || !/^[a-f0-9]{64}$/.test(saved.instance)) return;
    hiddenAt = saved.hiddenAt;
    instance = saved.instance;
    expireIfHidden();
  } catch { /* Never trust malformed or inaccessible tab storage. */ }
}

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
