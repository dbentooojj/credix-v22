"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronDown, Fingerprint, KeyRound, LogOut, Menu, UserRound, X } from "lucide-react";
import { platformAuthenticatorIsAvailable } from "@simplewebauthn/browser";
import { sessionFetch } from "../../utils/sessionFetch";
import { dismissOffer, shouldOfferBiometrics } from "../../utils/rememberedAccount";
import { supportsPasskeys } from "../../utils/passkeys";
import { BrandWordmark } from "./BrandWordmark";
import { BiometricsModal } from "./BiometricsModal";
import { ChangePasswordModal } from "./ChangePasswordModal";
import { ModalBase } from "./ModalBase";
import type { User } from "./useSession";

const row = "flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left text-sm font-semibold hover:bg-slate-50";

export function Header({ user, isOpen, onMenuClick }: { user: User; isOpen?: boolean; onMenuClick: () => void }) {
  const [expanded, setExpanded] = useState(false);
  const [dialog, setDialog] = useState<"profile" | "password" | "biometrics" | "offer" | null>(null);
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!expanded) return;
    function outside(event: Event) {
      if (!menu.current?.contains(event.target as Node)) setExpanded(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setExpanded(false);
        trigger.current?.focus();
      }
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [expanded]);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.has("biometria")) {
      url.searchParams.delete("biometria");
      window.history.replaceState(null, "", url);
      setDialog("biometrics");
      return;
    }
    if (!shouldOfferBiometrics(user) || !supportsPasskeys()) return;
    let active = true;
    void platformAuthenticatorIsAvailable().then(available => {
      if (active && available) setDialog(current => current ?? "offer");
    }).catch(() => {});
    return () => { active = false; };
  }, [user.sub, user.email]);

  function show(next: typeof dialog) {
    setExpanded(false);
    trigger.current?.focus();
    setDialog(next);
  }

  function close() {
    if (dialog === "offer") dismissOffer(user.sub);
    setDialog(null);
  }

  async function handleLogout() {
    try {
      const response = await sessionFetch("/auth/logout", { method: "POST" });
      if (!response.ok) throw new Error();
    } catch {
      window.alert("Não foi possível confirmar a saída. Verifique sua conexão e tente novamente.");
      return;
    }
    try {
      localStorage.setItem("credix:force-logout-at", String(Date.now()));
    } catch {
      // The server has already revoked the session even if storage is blocked.
    }
    window.location.replace("/login");
  }

  return (
    <>
      <header className="mobile-header fixed inset-x-0 top-0 z-50 border-b border-slate-200/80 bg-white/88 backdrop-blur-xl shadow-[0_8px_24px_rgba(15,23,42,0.06)]">
        <div className="flex w-full items-center justify-between px-3 py-3 sm:px-5 sm:py-4 lg:px-6">
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              aria-label={isOpen ? "Fechar menu" : "Abrir menu"}
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 shadow-sm transition-all hover:border-slate-300 hover:bg-slate-50 hover:text-slate-800 active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
              onClick={onMenuClick}
              type="button"
            >
              {isOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>

            <h1 className="ml-1 sm:ml-2">
              <Link
                aria-label="Credix - Ir para carteira"
                className="flex items-center focus:outline-none"
                href="/app/carteira"
              >
                <BrandWordmark size="header" />
              </Link>
            </h1>
          </div>

          <div ref={menu} className="relative ml-3 min-w-0">
            <button ref={trigger} type="button" aria-expanded={expanded} aria-controls={expanded ? "account-menu" : undefined}
              onClick={() => { if (isOpen) onMenuClick(); setExpanded(value => !value); }}
              className="flex min-h-11 max-w-full items-center gap-2 rounded-xl border border-slate-200 px-3 font-semibold text-slate-800 hover:bg-slate-50">
              <span className="truncate text-sm" title={user.name}>{user.name}</span>
              <ChevronDown aria-hidden="true" size={18} className={expanded ? "shrink-0 rotate-180" : "shrink-0"} />
            </button>
            {expanded && (
              <div id="account-menu" className="absolute right-0 top-full mt-2 w-56 max-w-[85vw] rounded-2xl border border-slate-300 bg-white p-2 shadow-xl">
                <button type="button" className={row} onClick={() => show("profile")}><UserRound size={18} />Meu perfil</button>
                <button type="button" className={row} onClick={() => show("biometrics")}><Fingerprint size={18} />Biometria</button>
                <button type="button" className={row} onClick={() => show("password")}><KeyRound size={18} />Alterar senha</button>
                <div className="mt-1 border-t border-slate-300 pt-1">
                  <button type="button" className={row + " text-rose-700"} onClick={handleLogout}><LogOut size={18} />Sair</button>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>
      {dialog === "profile" && (
        <ModalBase open onClose={close} title="Meu perfil" icon={UserRound}>
          <dl className="break-words">
            <dt className="text-sm text-slate-700">Nome</dt><dd className="mb-4 font-semibold">{user.name}</dd>
            <dt className="text-sm text-slate-700">E-mail</dt><dd className="font-semibold">{user.email}</dd>
          </dl>
        </ModalBase>
      )}
      {dialog === "password" && <ChangePasswordModal onClose={close} />}
      {(dialog === "biometrics" || dialog === "offer") && (
        <BiometricsModal user={user} offer={dialog === "offer"} onClose={close} />
      )}
    </>
  );
}
