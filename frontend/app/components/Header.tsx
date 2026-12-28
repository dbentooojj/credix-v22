"use client";

import Link from "next/link";
import { LogOut, Menu, X } from "lucide-react";
import { BrandWordmark } from "./BrandWordmark";

export function Header({ userName, isOpen, onMenuClick }: { userName: string; isOpen?: boolean; onMenuClick: () => void }) {
  async function handleLogout() {
    try {
      const response = await fetch("/auth/logout", { method: "POST" });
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

        <div className="ml-3 flex min-w-0 items-center gap-2 rounded-xl border border-slate-200 bg-white pl-3 pr-1 text-slate-700 shadow-sm">
          <span className="min-w-0 truncate text-sm font-semibold" title={userName}>
            {userName}
          </span>
          <button
            aria-label="Sair"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-rose-600 transition-colors hover:bg-rose-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
            onClick={handleLogout}
            title="Sair"
            type="button"
          >
            <LogOut aria-hidden="true" className="h-5 w-5" />
          </button>
        </div>
      </div>
    </header>
  );
}
