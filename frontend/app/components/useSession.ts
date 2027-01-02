import { useEffect, useState } from "react";
import {
  clearInstance, restoreInstanceForReload, resumeInstance, saveInstanceForReload, sessionFetch, suspendInstance,
} from "../../utils/sessionFetch";

export type User = { sub: string; name: string; email: string };
type Session = { user: User; idleExpiresAt: string; expiresAt: string; now: string };

export function useSession() {
  const [user, setUser] = useState<User | null>(null);
  const [locked, setLocked] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let currentUser: string | undefined;
    let request = 0;
    let deadline = 0;
    let lastSent = 0;
    let expiryTimer: number;
    let activityTimer: number | undefined;

    function leave() {
      ++request;
      clearInstance();
      setUser(null);
      setLocked(true);
      window.location.replace("/login");
    }

    async function check(activity = false) {
      const sequence = ++request;
      const start = Date.now();
      if (!activity) {
        deadline = 0;
        setLocked(true);
        setFailed(false);
      }
      try {
        const response = await sessionFetch(activity ? "/auth/activity" : "/auth/me", {
          cache: "no-store",
          signal: AbortSignal.timeout?.(10_000),
          ...(activity && {
            method: "POST",
            headers: { "X-Credix-Activity": "1" },
            keepalive: true,
          }),
        });
        if (sequence !== request) return;
        if (response.status === 401) return leave();
        if (!response.ok) throw new Error();
        const data: Session = await response.json();
        if (sequence !== request || document.hidden) return;
        if (currentUser && currentUser !== data.user.sub) {
          window.location.replace("/app/carteira");
          return;
        }
        currentUser = data.user.sub;
        const remaining = Math.min(Date.parse(data.idleExpiresAt), Date.parse(data.expiresAt)) - Date.parse(data.now);
        if (!Number.isFinite(remaining)) throw new Error();
        deadline = start + remaining;
        window.clearTimeout(expiryTimer);
        // Another tab may have renewed this session. Check without extending it.
        expiryTimer = window.setTimeout(() => void check(), Math.max(0, deadline - Date.now()));
        if (deadline > Date.now()) {
          setUser(data.user);
          setLocked(false);
        }
      } catch {
        if (sequence === request && !activity) setFailed(true);
      }
    }

    function sendActivity() {
      activityTimer = undefined;
      lastSent = Date.now();
      void check(true);
    }

    function onActivity(event: Event) {
      if (!event.isTrusted || document.hidden || !deadline) return;
      const now = Date.now();
      window.clearTimeout(activityTimer);
      activityTimer = undefined;
      if (now >= deadline) return void check();
      // Batch typing and scrolling, including the last interaction in each burst.
      if (now - lastSent >= 15_000 || (deadline - now < 5_000 && now - lastSent >= 1_000)) sendActivity();
      else activityTimer = window.setTimeout(sendActivity, 750);
    }

    function suspend() {
      suspendInstance();
      ++request;
      deadline = 0;
      window.clearTimeout(expiryTimer);
      window.clearTimeout(activityTimer);
      if (activityTimer !== undefined) sendActivity();
      setLocked(true);
    }

    function pageHide(event: PageTransitionEvent) {
      suspend();
      if (!event.persisted) saveInstanceForReload();
    }

    function visibility() {
      if (document.hidden) suspend();
      else if (!resumeInstance()) leave();
      else void check();
    }

    function restore(event: PageTransitionEvent) {
      if (event.persisted) visibility();
    }

    function otherTab(event: StorageEvent) {
      if (event.key === "credix:force-logout-at") leave();
    }

    const events = ["pointerdown", "keydown", "wheel", "touchmove", "input"];
    for (const event of events) window.addEventListener(event, onActivity, { passive: true });
    window.addEventListener("storage", otherTab);
    window.addEventListener("pagehide", pageHide);
    window.addEventListener("pageshow", restore);
    document.addEventListener("visibilitychange", visibility);
    restoreInstanceForReload();
    visibility();

    return () => {
      ++request;
      window.clearTimeout(expiryTimer);
      window.clearTimeout(activityTimer);
      for (const event of events) window.removeEventListener(event, onActivity);
      window.removeEventListener("storage", otherTab);
      window.removeEventListener("pagehide", pageHide);
      window.removeEventListener("pageshow", restore);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, []);

  return { user, locked, failed };
}
