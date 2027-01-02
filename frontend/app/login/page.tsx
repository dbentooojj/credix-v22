"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronRight, Eye, EyeOff, LoaderCircle, Lock, Mail } from "lucide-react";
import { BrandWordmark } from "../components/BrandWordmark";
import { isPhone, sessionFetch } from "../../utils/sessionFetch";
import { offerBiometricsAfterPassword, rememberedAccount, type RememberedAccount } from "../../utils/rememberedAccount";
import { isPasskeyDismissed, loginWithPasskey, passkeyMessage, supportsPasskeys } from "../../utils/passkeys";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [account, setAccount] = useState<RememberedAccount | null>(null);
  const [mode, setMode] = useState<"initial" | "welcome" | "password" | "full">("initial");
  const [errorMsg, setErrorMsg] = useState("");
  const [retryUntil, setRetryUntil] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(0);

  useEffect(() => {
    if (!retryUntil) return;
    // Derive from the deadline even if the phone suspended the timer.
    function tick() {
      const remaining = Math.max(0, Math.ceil((retryUntil - Date.now()) / 1000));
      setSecondsLeft(remaining);
      if (!remaining) setRetryUntil(0);
    }
    tick();
    const timer = window.setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [retryUntil]);

  useEffect(() => {
    const saved = supportsPasskeys() ? rememberedAccount() : null;
    setAccount(saved);
    setMode(saved ? "welcome" : "full");
    // Clean up data left by older versions. Authentication now uses the server only.
    try {
      for (const key of ["currentUser", "isLoggedIn", "rememberMe", "credix:last-activity-at"]) {
        localStorage.removeItem(key);
      }
    } catch {
      // Storage may be disabled by the browser.
    }
  }, []);

  function switchTo(next: "welcome" | "password" | "full") {
    setMode(next);
    setRetryUntil(0);
    setPassword("");
    setShowPassword(false);
    setEmail("");
    setErrorMsg("");
  }

  function enter() {
    // Keep the same document (and its in-memory session binding) on phones.
    if (isPhone()) router.replace("/app/carteira");
    else window.location.replace("/app/carteira");
  }

  async function handlePasskey() {
    if (!account || loading) return;
    setErrorMsg("");
    setLoading(true);
    try {
      await loginWithPasskey(account.credentialId);
      enter();
    } catch (error) {
      switchTo("password");
      if (!isPasskeyDismissed(error)) setErrorMsg(passkeyMessage(error));
      setLoading(false);
    }
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    if (loading || retryUntil) return;
    setLoading(true);
    setErrorMsg("");

    try {
      const response = await sessionFetch("/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email: mode === "password" ? account?.email : email, password }),
      });

      const payload = await response.json();

      const retryAfter = Number(response.headers.get("Retry-After"));
      if (response.status === 429 && Number.isFinite(retryAfter) && retryAfter > 0) {
        setRetryUntil(Date.now() + retryAfter * 1000);
        setLoading(false);
        return;
      }
      if (!response.ok) {
        throw new Error(payload?.message || "E-mail ou senha inválidos.");
      }

      if (isPhone()) offerBiometricsAfterPassword(payload.user.id);
      setPassword("");
      enter();
    } catch (error: unknown) {
      setErrorMsg(error instanceof Error ? error.message : "Falha ao realizar login.");
      setLoading(false);
    }
  }

  if (mode === "initial") return <main className="reading-theme min-h-screen" aria-busy="true" />;

  if (account && mode === "welcome") return (
    <main className="reading-theme flex min-h-[100svh] justify-center px-7">
      <section className="flex w-full max-w-[25rem] flex-col pb-12 pt-[calc(var(--safe-area-top)+2.5rem)]">
        <BrandWordmark size="session" />
        <div className="my-auto py-12">
          <h1 className="mb-9 break-words text-[1.85rem] font-semibold leading-tight tracking-tight">
            Que bom te ver<br />por aqui, <span className="text-blue-700">{account.firstName}!</span>
          </h1>
          <button type="button" disabled={loading} onClick={handlePasskey} aria-busy={loading}
            className="mb-4 flex min-h-[52px] w-28 items-center justify-center rounded-lg bg-blue-600 text-lg font-semibold text-white disabled:opacity-70">
            {loading ? (
              <><LoaderCircle className="animate-spin" aria-hidden="true" /><span className="sr-only">Aguardando confirmação…</span></>
            ) : "Entrar"}
          </button>
          <button type="button" disabled={loading} onClick={() => switchTo("password")}
            className="flex min-h-12 items-center gap-1 font-semibold text-blue-700">
            Entrar com senha <ChevronRight size={18} aria-hidden="true" />
          </button>
          <button type="button" disabled={loading} onClick={() => switchTo("full")}
            className="flex min-h-12 items-center gap-1 font-semibold text-blue-700">
            Entrar com outra conta <ChevronRight size={18} aria-hidden="true" />
          </button>
        </div>
      </section>
    </main>
  );

  return (
    <main className="reading-theme flex min-h-screen items-center justify-center px-5 py-10 safe-area-top safe-area-bottom">
      <section className="w-full max-w-[25rem]">
        <header className="mb-8 text-center">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Entrar</h1>
          <p className="mt-2 break-words text-base text-slate-700">
            {mode === "password" ? `Olá, ${account?.firstName}! Digite sua senha do Credix.` : "Acesse sua conta pessoal."}
          </p>
        </header>

        <form onSubmit={handleLogin} className="space-y-5">
          {mode === "password" ? (
            <input hidden type="email" autoComplete="username" name="username" value={account?.email} readOnly />
          ) : <div>
            <label htmlFor="email" className="mb-2 block text-base font-semibold text-slate-700">
              E-mail
            </label>
            <div className="relative">
              <Mail
                aria-hidden="true"
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-700"
              />
              <input
                id="email"
                type="email"
                name="username"
                value={email}
                onChange={(e) => { setEmail(e.target.value); setRetryUntil(0); }}
                required
                autoComplete="username"
                className="min-h-12 w-full rounded-xl border border-slate-400 bg-white py-3 pl-10 pr-4 text-base text-slate-900 outline-none transition placeholder:text-slate-700 focus:border-[#4F7EF7]/60"
                placeholder="seu@email.com"
              />
            </div>
          </div>}

          <div>
            <label htmlFor="password" className="mb-2 block text-base font-semibold text-slate-700">
              Senha
            </label>
            <div className="relative">
              <Lock
                aria-hidden="true"
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-700"
              />
              <input
                id="password"
                name="password"
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoComplete="current-password"
                className="min-h-12 w-full rounded-xl border border-slate-400 bg-white py-3 pl-10 pr-12 text-base text-slate-900 outline-none transition placeholder:text-slate-700 focus:border-[#4F7EF7]/60"
                placeholder="Digite sua senha"
              />
              <button
                type="button"
                onClick={() => setShowPassword((current) => !current)}
                aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                className="absolute right-1 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-lg text-slate-700 transition hover:bg-stone-100 hover:text-stone-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F7EF7]"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {retryUntil > 0 && (
            <p className="text-center text-base font-medium text-slate-700">
              Muitas tentativas. Tente novamente em{" "}
              <span role="timer" className="tabular-nums">
                {String(Math.floor(secondsLeft / 60)).padStart(2, "0")}:{String(secondsLeft % 60).padStart(2, "0")}
              </span>.
            </p>
          )}
          {errorMsg && (
            <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-base font-medium text-rose-700">
              {errorMsg}
            </div>
          )}

          <button
            type="submit"
            disabled={loading || retryUntil > 0}
            className="flex min-h-12 w-full items-center justify-center rounded-xl bg-[#4F7EF7] px-4 py-3 text-base font-bold text-white transition hover:bg-[#3B6EF0] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#4F7EF7]/20 active:translate-y-px disabled:cursor-not-allowed disabled:opacity-65"
          >
            {loading ? (
              <span className="flex items-center gap-2">
                <svg aria-hidden="true" className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
                </svg>
                Entrando...
              </span>
            ) : (
              "Entrar"
            )}
          </button>
        </form>
        {account && (
          <button type="button" disabled={loading} onClick={() => switchTo("welcome")}
            className="mt-3 min-h-12 w-full font-semibold text-blue-700">Voltar</button>
        )}
      </section>
    </main>
  );
}
