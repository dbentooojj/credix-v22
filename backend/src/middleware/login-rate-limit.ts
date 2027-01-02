import type { Request, RequestHandler, Response } from "express";

const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10;
const MAX_TRACKED_KEYS = 10_000;

type AttemptWindow = {
  count: number;
  resetAt: number;
  challenges?: Set<string>;
};

function clientIp(req: Request) {
  return req.ip || req.socket.remoteAddress || "unknown";
}

export function createLoginRateLimiter(now: () => number = Date.now) {
  const ipAttempts = new Map<string, AttemptWindow>();
  const accountAttempts = new Map<string, AttemptWindow>();
  const pending = new WeakMap<Response, string>();
  let requestsSinceCleanup = 0;

  function getWindow(attempts: Map<string, AttemptWindow>, key: string, currentTime: number): AttemptWindow {
    let window = attempts.get(key);
    if (!window || window.resetAt <= currentTime) {
      if (!window && attempts.size >= MAX_TRACKED_KEYS) {
        const oldestKey = attempts.keys().next().value;
        if (oldestKey) attempts.delete(oldestKey);
      }
      window = { count: 0, resetAt: currentTime + WINDOW_MS };
      attempts.set(key, window);
    }
    return window;
  }

  const limit: RequestHandler = (req, res, next) => {
    const currentTime = now();

    if (++requestsSinceCleanup >= 100) {
      requestsSinceCleanup = 0;
      for (const attempts of [ipAttempts, accountAttempts]) {
        for (const [key, window] of attempts) {
          if (window.resetAt <= currentTime) attempts.delete(key);
        }
      }
    }

    const ip = clientIp(req);
    const windows = [getWindow(ipAttempts, ip, currentTime)];
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase().slice(0, 254) : "";
    if (email) windows.push(getWindow(accountAttempts, email, currentTime));

    const blockedWindows = windows.filter((window) => window.count >= MAX_ATTEMPTS);
    if (blockedWindows.length > 0) {
      const retryAfter = Math.max(...blockedWindows.map((window) => Math.ceil((window.resetAt - currentTime) / 1000)));
      res.set("Retry-After", String(retryAfter));
      const minutes = Math.ceil(retryAfter / 60);
      const wait = retryAfter < 60
        ? `${retryAfter} ${retryAfter === 1 ? "segundo" : "segundos"}`
        : `${minutes} ${minutes === 1 ? "minuto" : "minutos"}`;
      return res.status(429).json({ message: `Muitas tentativas. Tente novamente em ${wait}.` });
    }

    // Reserve before verification so concurrent requests cannot exceed the limit.
    // Release only this request, keeping other failures on the same IP or account.
    for (const window of windows) window.count += 1;
    res.once("finish", () => {
      if (res.statusCode < 200 || res.statusCode >= 300) return;
      const challenge = pending.get(res);
      for (const window of windows) {
        if (challenge) (window.challenges ??= new Set()).add(challenge);
        else window.count -= 1;
      }
    });
    next();
  };

  // Issuing WebAuthn options is only the first half of an attempt. Keep it
  // charged until the corresponding one-time challenge has been verified.
  return Object.assign(limit, {
    trackChallenge(res: Response, challenge: string) {
      pending.set(res, challenge);
    },
    confirmChallenge(req: Request, challenge: string) {
      const window = ipAttempts.get(clientIp(req));
      if (window?.challenges?.delete(challenge)) window.count -= 1;
    },
  });
}
