"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3,
  Briefcase,
  CreditCard,
  ScrollText,
  ShieldCheck,
  Users,
} from "lucide-react";

export function Sidebar({
  isOpen,
  isCollapsed = false,
  onClose,
}: {
  isOpen: boolean;
  isCollapsed?: boolean;
  onClose: () => void;
}) {
  const pathname = usePathname();
  const isLinkActive = (path: string) => pathname.startsWith(path);

  const linkClass = (path: string) => {
    const active = isLinkActive(path);
    const base =
      "group flex w-full min-h-[44px] select-none items-center gap-3 rounded-xl border px-3.5 py-2.5 text-sm font-semibold transition-all duration-200";

    if (active) {
      return `${base} border-[#4F7EF7]/20 bg-[#EEF4FF] text-[#4F7EF7] shadow-[0_8px_18px_rgba(79,126,247,0.12)]`;
    }

    return `${base} border-transparent text-slate-600 hover:border-slate-200 hover:bg-slate-50 hover:text-slate-900 active:scale-[0.98]`;
  };

  const iconClass = (path: string) => {
    if (isLinkActive(path)) return "text-[#4F7EF7]";
    return "text-slate-400 group-hover:text-slate-600";
  };

  return (
    <>
      <div
        aria-hidden="true"
        className={`fixed inset-0 z-30 bg-slate-900/30 backdrop-blur-sm transition-opacity duration-300 lg:hidden ${isOpen ? "opacity-100" : "pointer-events-none opacity-0"}`}
        onClick={onClose}
      />

      <aside
        aria-label="Menu principal"
        className={`fixed left-0 top-16 z-40 h-[calc(100vh-4rem)] w-[272px] border-r border-slate-200/80 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)] transition-transform duration-300 will-change-transform sm:top-20 sm:h-[calc(100vh-5rem)] ${
          isOpen ? "visible translate-x-0" : "invisible -translate-x-full"
        } ${isCollapsed ? "lg:invisible lg:-translate-x-full" : "lg:visible lg:translate-x-0"}`}
        role="navigation"
      >
        <div className="h-full overflow-y-auto overflow-x-hidden p-4 pb-8 scrollbar-none">
          <section className="mb-6">
            <h3 className="mb-2.5 px-3 text-[0.6rem] font-extrabold uppercase tracking-[0.14em] text-slate-400">
              Empréstimos
            </h3>
            <div className="flex flex-col gap-1">
              <Link className={linkClass("/app/carteira")} href="/app/carteira" onClick={onClose}>
                <Briefcase className={`h-[18px] w-[18px] shrink-0 transition-colors duration-200 ${iconClass("/app/carteira")}`} />
                <span className="truncate">Carteira</span>
              </Link>
              <Link className={linkClass("/app/clientes")} href="/app/clientes" onClick={onClose}>
                <Users className={`h-[18px] w-[18px] shrink-0 transition-colors duration-200 ${iconClass("/app/clientes")}`} />
                <span className="truncate">Clientes</span>
              </Link>
              <Link className={linkClass("/app/emprestimos")} href="/app/emprestimos" onClick={onClose}>
                <CreditCard className={`h-[18px] w-[18px] shrink-0 transition-colors duration-200 ${iconClass("/app/emprestimos")}`} />
                <span className="truncate">Empréstimos</span>
              </Link>
              <Link className={linkClass("/app/parcelas")} href="/app/parcelas" onClick={onClose}>
                <BarChart3 className={`h-[18px] w-[18px] shrink-0 transition-colors duration-200 ${iconClass("/app/parcelas")}`} />
                <span className="truncate">Parcelas</span>
              </Link>
              <Link className={linkClass("/app/extrato")} href="/app/extrato" onClick={onClose}>
                <ScrollText className={`h-[18px] w-[18px] shrink-0 transition-colors duration-200 ${iconClass("/app/extrato")}`} />
                <span className="truncate">Extrato</span>
              </Link>
            </div>
          </section>
          <section>
            <h3 className="mb-2.5 px-3 text-[0.6rem] font-extrabold uppercase tracking-[0.14em] text-slate-400">
              Minha conta
            </h3>
            <Link className={linkClass("/app/conta")} href="/app/conta" onClick={onClose}>
              <ShieldCheck aria-hidden="true" className={`h-[18px] w-[18px] shrink-0 ${iconClass("/app/conta")}`} />
              Segurança
            </Link>
          </section>
        </div>
      </aside>
    </>
  );
}
