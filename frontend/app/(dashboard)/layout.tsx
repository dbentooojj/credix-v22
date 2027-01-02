"use client";

import { ReactNode, useState } from "react";
import { BrandWordmark } from "../components/BrandWordmark";
import { CashAdjustmentModalProvider } from "../components/CashAdjustmentModalProvider";
import { useSession } from "../components/useSession";
import { Header } from "../components/Header";
import { Sidebar } from "../components/Sidebar";
import { ToastProvider } from "../components/ToastProvider";

export default function AppLayout({ children }: { children: ReactNode }) {
  const { user, locked, failed } = useSession();
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);

  function handleMenuClick() {
    if (window.matchMedia("(min-width: 1024px)").matches) {
      setIsSidebarCollapsed((current) => !current);
      return;
    }

    setIsSidebarOpen((current) => !current);
  }

  return (
    <>
      {locked && (
        <main className="reading-theme grid min-h-screen place-content-center justify-items-center gap-2 px-5 text-center" role="status">
          {!failed && <BrandWordmark size="session" />}
          <p className="text-slate-700">
            {failed ? "Não foi possível verificar a sessão." : "Verificando sessão…"}
          </p>
          {failed && <button onClick={() => window.location.reload()}>Tentar novamente</button>}
        </main>
      )}
      {user && (
        <div hidden={locked} className="dashboard-theme reading-theme min-h-screen">
          <ToastProvider>
            <Header user={user} isOpen={isSidebarOpen} onMenuClick={handleMenuClick} />

            <div className="relative flex pt-16 sm:pt-20">
              <Sidebar
                isCollapsed={isSidebarCollapsed}
                isOpen={isSidebarOpen}
                onClose={() => setIsSidebarOpen(false)}
              />

              <main
                className={`mobile-main min-w-0 flex-1 w-full p-3 pb-24 transition-all duration-300 ease-out sm:p-5 lg:p-6 lg:pb-8 xl:p-8 ${
                  isSidebarCollapsed ? "lg:ml-0" : "lg:ml-[272px]"
                }`}
              >
                <CashAdjustmentModalProvider>{children}</CashAdjustmentModalProvider>
              </main>
            </div>
          </ToastProvider>
        </div>
      )}
    </>
  );
}
