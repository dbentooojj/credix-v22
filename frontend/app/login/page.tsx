"use client";

import { useEffect, useState } from "react";
import { Eye, EyeOff, Fingerprint, Lock, Mail } from "lucide-react";
import { loginWithPasskey, passkeyMessage, supportsPasskeys } from "../../utils/passkeys";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [canUsePasskeys, setCanUsePasskeys] = useState(false);
  const [usingPasskey, setUsingPasskey] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    setCanUsePasskeys(supportsPasskeys());
    // Clean up data left by older versions. Authentication now uses the server only.
    try {
      for (const key of ["currentUser", "isLoggedIn", "rememberMe", "credix:last-activity-at"]) {
        localStorage.removeItem(key);
      }
    } catch {
      // Storage may be disabled by the browser.
    }
  }, []);

  async function handlePasskey() {
    setErrorMsg("");
    setUsingPasskey(true);
    try {
      await loginWithPasskey();
      window.location.replace("/app/carteira");
    } catch (error) {
      setErrorMsg(passkeyMessage(error));
    } finally {
      setUsingPasskey(false);
    }
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    if (usingPasskey || loading) return;
    setLoading(true);
    setErrorMsg("");

    try {
      const response = await fetch("/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email, password }),
      });

      const payload = await response.json();

      if (!response.ok) {
        throw new Error(payload?.message || "E-mail ou senha inválidos.");
      }

      window.location.replace("/app/carteira");
    } catch (error: unknown) {
      setErrorMsg(error instanceof Error ? error.message : "Falha ao realizar login.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="reading-theme flex min-h-screen items-center justify-center px-5 py-10 safe-area-top safe-area-bottom">
      <section className="w-full max-w-[25rem]">
        <header className="mb-8 text-center">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Entrar</h1>
          <p className="mt-2 text-base text-slate-700">Acesse sua conta pessoal.</p>
        </header>

        <form onSubmit={handleLogin} className="space-y-5">
          <div>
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
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
                className="min-h-12 w-full rounded-xl border border-slate-400 bg-white py-3 pl-10 pr-4 text-base text-slate-900 outline-none transition placeholder:text-slate-700 focus:border-[#4F7EF7]/60"
                placeholder="seu@email.com"
              />
            </div>
          </div>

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

          {errorMsg && (
            <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-base font-medium text-rose-700">
              {errorMsg}
            </div>
          )}

          <button
            type="submit"
            disabled={loading || usingPasskey}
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
        {canUsePasskeys && (
          <div className="mt-5 border-t border-slate-400 pt-5 text-center">
            <button
              type="button"
              onClick={handlePasskey}
              disabled={loading || usingPasskey}
              className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-blue-700 bg-white px-3 py-3 font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-60"
            >
              <Fingerprint aria-hidden="true" size={22} />
              {usingPasskey ? "Aguardando confirmação…" : "Entrar com chave de acesso"}
            </button>
            <p className="mt-2 text-sm text-slate-700">Use o rosto, a digital ou o PIN do dispositivo.</p>
          </div>
        )}
      </section>
    </main>
  );
}
