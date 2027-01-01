"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { Archive, ArrowLeftRight, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, FileDown, Trash2, Wallet, WalletCards } from "lucide-react";
import { formatCurrencyInput, parseCurrencyInput } from "../../utils/currencyInput";
import { getTodayIsoInAppTimeZone } from "../../utils/dateOnlyStatus";
import { FinancialAccountSelect, useFinancialAccounts } from "./FinancialAccountSelect";
import { ModalBase, ModalBtnGhost, ModalBtnPrimary, ModalField, modalInputClass } from "./ModalBase";
import { useToast } from "./ToastProvider";

type Movement = { id: string; financialAccountId: number; type: "income" | "expense"; amount: number; category: string; date: string; createdAt: string; description: string; displayDescription?: string; status: string };
type StatementSummary = { income: number; expense: number; dailyBalances?: Record<string, number> };
type MovementPage = { data: Movement[]; summary?: StatementSummary; pagination: { page: number; pageSize: number; total: number; totalPages: number } };
const statementFilterClass =
  "min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-800 placeholder:text-slate-400 focus:border-[#4F7EF7] focus:outline-none focus:ring-2 focus:ring-[#4F7EF7]/15 disabled:bg-slate-50 disabled:opacity-60 transition";
const STATEMENT_PAGE_SIZE = 20;
const statementPeriods = ["Hoje", "7 dias", "30 dias", "Este mês", "Tudo", "Personalizado"] as const;
type StatementPeriod = (typeof statementPeriods)[number];
const ACCOUNTS_EXPANDED_KEY = "credix:carteira:contas-abertas";
const HIDDEN_AMOUNT = "R$ ••••••";
const money = (amount: number) => amount.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const formatMovementDate = (date: string) => {
  const [year, month, day] = date.split("-");
  if (!day || !month || !year) return date;

  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(Number(year), Number(month) - 1, Number(day))));
};
const formatMovementTime = (createdAt: string) => {
  const timestamp = new Date(createdAt);
  if (Number.isNaN(timestamp.getTime())) return "--:--";
  return new Intl.DateTimeFormat("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "America/Sao_Paulo",
  }).format(timestamp);
};

function statementDates(period: Exclude<StatementPeriod, "Personalizado">) {
  if (period === "Tudo") return { startDate: "", endDate: "" };
  const endDate = getTodayIsoInAppTimeZone();
  if (period === "Este mês") return { startDate: endDate.slice(0, 8) + "01", endDate };

  const days = { "Hoje": 1, "7 dias": 7, "30 dias": 30 }[period];
  const start = new Date(`${endDate}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - (days - 1));
  return { startDate: start.toISOString().slice(0, 10), endDate };
}

const accountGridColumnClasses = {
  1: "lg:grid-cols-1",
  2: "lg:grid-cols-2",
  3: "lg:grid-cols-3",
  4: "lg:grid-cols-4",
  5: "lg:grid-cols-5",
} as const;

const accountColors = ["#4f46e5", "#2563eb", "#0891b2", "#059669", "#65a30d", "#d97706", "#e11d48", "#9333ea"] as const;

const getAutomaticAccountColor = (usedColors: string[]) => {
  const normalizedUsedColors = new Set(usedColors.map((value) => value.toLowerCase()));
  return accountColors.find((value) => !normalizedUsedColors.has(value))
    ?? accountColors[usedColors.length % accountColors.length];
};

const getAccountGridColumnClass = (accountCount: number) => {
  if (accountCount <= 5) {
    return accountGridColumnClasses[Math.max(accountCount, 1) as keyof typeof accountGridColumnClasses];
  }

  const rowCount = Math.ceil(accountCount / 5);
  const columnCount = Math.ceil(accountCount / rowCount) as keyof typeof accountGridColumnClasses;
  return accountGridColumnClasses[columnCount];
};

export function FinancialAccountsPanel({ onMovementsChanged, masked = false }: { onMovementsChanged?: () => void; masked?: boolean }) {
  const toast = useToast();
  const { accounts, loading, refresh } = useFinancialAccounts();
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    try {
      setExpanded(localStorage.getItem(ACCOUNTS_EXPANDED_KEY) === "true");
    } catch {
      // O painel continua utilizável mesmo se o navegador bloquear o armazenamento.
    }
  }, []);

  function toggleAccounts() {
    const next = !expanded;
    setExpanded(next);
    try {
      localStorage.setItem(ACCOUNTS_EXPANDED_KEY, String(next));
    } catch {
      // Neste caso a preferência vale apenas enquanto a tela estiver aberta.
    }
  }

  const [mode, setMode] = useState<"" | "account" | "transfer" | "delete">("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [color, setColor] = useState("#4f46e5");
  const [description, setDescription] = useState("");
  const [source, setSource] = useState<number | null>(null);
  const [destination, setDestination] = useState<number | null>(null);
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(getTodayIsoInAppTimeZone);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [transferKey, setTransferKey] = useState("");
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [updatingArchiveId, setUpdatingArchiveId] = useState<number | null>(null);
  const activeAccounts = accounts.filter((account) => !account.archived);
  const archivedAccounts = accounts.filter((account) => account.archived);
  const send = async (url: string, method: string, body: object) => {
    const response = await fetch(url, { method, credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const result = await response.json().catch(() => null);
    if (!response.ok) throw new Error(result?.message || "Não foi possível concluir a operação.");
    return result;
  };
  const refreshAfterMutation = async () => {
    try {
      await refresh();
      return true;
    } catch {
      toast.error("A operação foi concluída, mas não foi possível atualizar as contas. Recarregue a página.", "Falha ao atualizar contas");
      return false;
    }
  };
  const saveAccount = async () => {
    setSaving(true); setMessage("");
    try {
      await send(editingId ? `/api/financial-accounts/${editingId}` : "/api/financial-accounts", editingId ? "PATCH" : "POST", { name, color, description: description || null });
      setMode("");
      toast.success(editingId ? "Conta atualizada com sucesso." : "Conta criada com sucesso.");
      await refreshAfterMutation();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Erro ao salvar."); }
    finally { setSaving(false); }
  };
  const saveTransfer = async () => {
    const parsedAmount = parseCurrencyInput(amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setMessage("Informe um valor válido maior que zero.");
      return;
    }
    if (!date || date > getTodayIsoInAppTimeZone()) {
      setMessage("Informe uma data válida até hoje.");
      return;
    }
    setSaving(true); setMessage("");
    try {
      await send("/api/financial-accounts/transfers", "POST", { sourceAccountId: source, destinationAccountId: destination, amount: parsedAmount, date, description, idempotencyKey: transferKey });
      setMode("");
      toast.success(`${money(parsedAmount)} transferidos de ${accounts.find((account) => account.id === source)?.name ?? "conta de origem"} para ${accounts.find((account) => account.id === destination)?.name ?? "conta de destino"}.`, "Transferência concluída");
      onMovementsChanged?.();
      await refreshAfterMutation();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Erro ao transferir."); }
    finally { setSaving(false); }
  };
  const openAccount = (id: number | null) => {
    const row = accounts.find((account) => account.id === id);
    setEditingId(id); setName(row?.name ?? ""); setColor(row?.color ?? getAutomaticAccountColor(accounts.map((account) => account.color))); setDescription(row?.description ?? ""); setMode("account"); setMessage("");
  };
  const openTransfer = () => {
    setSource(null);
    setDestination(null);
    setAmount("");
    setDate(getTodayIsoInAppTimeZone());
    setDescription("");
    setTransferKey(crypto.randomUUID());
    setMessage("");
    setMode("transfer");
  };
  const archive = async (id: number, archived: boolean) => {
    setUpdatingArchiveId(id);
    try {
      await send(`/api/financial-accounts/${id}/archive`, "PATCH", { archived });
      toast.success(archived ? "Conta arquivada com sucesso." : "Conta reativada com sucesso.");
      const refreshed = await refreshAfterMutation();
      if (!archived && archivedAccounts.length === 1 && refreshed) setArchivedOpen(false);
    } catch (error) { toast.error(error instanceof Error ? error.message : "Erro ao atualizar conta.", "Falha ao atualizar conta"); }
    finally { setUpdatingArchiveId(null); }
  };
  const removeAccount = async () => {
    if (!editingId) return;
    setSaving(true); setMessage("");
    try {
      await send(`/api/financial-accounts/${editingId}`, "DELETE", {});
      setMode("");
      toast.success("Conta excluída com sucesso.");
      await refreshAfterMutation();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Erro ao excluir."); }
    finally { setSaving(false); }
  };
  const parsedTransferAmount = parseCurrencyInput(amount);
  const transferIsValid = Boolean(
    source
    && destination
    && source !== destination
    && Number.isFinite(parsedTransferAmount)
    && parsedTransferAmount > 0
    && date
    && date <= getTodayIsoInAppTimeZone()
  );
  return <section className={`mobile-accounts space-y-4 rounded-2xl border border-slate-200 bg-white px-5 pt-2.5 ${expanded ? "pb-5" : "pb-2.5"}`}>
    <div className="flex flex-col gap-3">
      <h2 className="text-slate-900">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={toggleAccounts}
          className="flex min-h-11 w-full flex-wrap items-center justify-between gap-2 rounded-lg text-left font-semibold focus-visible:outline-2 focus-visible:outline-blue-700"
        >
          <span className="inline-flex items-center gap-2 text-base">
            <Wallet aria-hidden="true" size={18} /> Contas financeiras
          </span>
          <span className="ml-auto inline-flex items-center gap-2 text-sm font-medium">
            {loading && !accounts.length ? "Carregando…" : `${activeAccounts.length} ${activeAccounts.length === 1 ? "conta" : "contas"}`}
            <ChevronDown aria-hidden="true" size={17} className={expanded ? "rotate-180" : ""} />
          </span>
        </button>
      </h2>
      {expanded && <div className="flex flex-wrap gap-2 md:justify-end">
        {archivedAccounts.length > 0 && <button className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50" onClick={() => setArchivedOpen(true)}>Arquivadas ({archivedAccounts.length})</button>}
        <button className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white" onClick={() => openAccount(null)}>Adicionar conta</button>
        <button className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700" disabled={masked} title={masked ? "Mostre os valores da carteira para continuar." : undefined} onClick={openTransfer}>Transferir</button>
      </div>}
    </div>
    {expanded && (activeAccounts.length > 0
      ? <div className={`grid gap-3 sm:grid-cols-2 ${getAccountGridColumnClass(activeAccounts.length)}`}>{activeAccounts.map((row) => {
        const hasBalance = Math.round(row.balance * 100) !== 0;
        return <div key={row.id} className="rounded-2xl border border-slate-200 p-4"><div className="flex items-center gap-2"><span className="h-3 w-3 rounded-full" style={{ backgroundColor: row.color }} /><span className="font-semibold text-slate-800">{row.name}</span></div><p data-number="card" className="mt-2 text-2xl font-bold text-slate-950">{masked ? HIDDEN_AMOUNT : money(row.balance)}</p><div className="mt-3 flex gap-3 text-xs font-semibold"><button className="text-blue-700" onClick={() => openAccount(row.id)}>Editar</button><span title={hasBalance ? "Transfira ou ajuste o saldo antes de arquivar." : undefined}><button className="text-slate-600 disabled:cursor-not-allowed disabled:opacity-40" disabled={hasBalance || updatingArchiveId === row.id} onClick={() => void archive(row.id, true)}>{updatingArchiveId === row.id ? "Arquivando..." : "Arquivar"}</button></span>{row.canDelete && <button className="text-red-600" onClick={() => { setEditingId(row.id); setMode("delete"); setMessage(""); }}>Excluir</button>}</div></div>;
      })}</div>
      : loading ? null : <div className="rounded-2xl border border-dashed border-slate-300 px-4 py-8 text-center"><p className="text-sm font-medium text-slate-600">Nenhuma conta ativa.</p><p className="mt-1 text-xs text-slate-500">Adicione uma conta ou reative uma conta arquivada.</p></div>)}
    <ModalBase
      open={archivedOpen}
      onClose={() => { if (updatingArchiveId === null) setArchivedOpen(false); }}
      icon={Archive}
      title="Contas arquivadas"
      footer={<ModalBtnGhost disabled={updatingArchiveId !== null} onClick={() => setArchivedOpen(false)}>Fechar</ModalBtnGhost>}
    >
      <div className="divide-y divide-slate-300">
        {archivedAccounts.map((row) => <div key={row.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2"><span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: row.color }} /><span className="truncate font-semibold text-slate-800">{row.name}</span></div>
            <p className="mt-1 text-sm font-semibold text-slate-950">{masked ? HIDDEN_AMOUNT : money(row.balance)}</p>
          </div>
          <button className="rounded-xl border border-blue-200 px-3 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-50 disabled:cursor-wait disabled:opacity-50" disabled={updatingArchiveId !== null} onClick={() => void archive(row.id, false)}>{updatingArchiveId === row.id ? "Reativando..." : "Reativar"}</button>
        </div>)}
      </div>
    </ModalBase>
    <ModalBase
      open={mode === "account"}
      onClose={() => { if (!saving) setMode(""); }}
      icon={WalletCards}
      title={editingId ? "Editar conta" : "Adicionar conta"}
      subtitle="Informe os dados da conta financeira."
      footer={<><ModalBtnGhost disabled={saving} onClick={() => setMode("")}>Cancelar</ModalBtnGhost><ModalBtnPrimary disabled={saving || !name.trim()} onClick={() => void saveAccount()}>{saving ? "Salvando..." : "Salvar"}</ModalBtnPrimary></>}
    >
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); if (!saving && name.trim()) void saveAccount(); }}>
        <ModalField label="Nome da conta" full><input autoFocus className={modalInputClass} placeholder="Ex: Conta principal" value={name} onChange={(event) => setName(event.target.value)} /></ModalField>
        <ModalField label="Descrição (opcional)" full><input className={modalInputClass} placeholder="Adicione uma observação" value={description} onChange={(event) => setDescription(event.target.value)} /></ModalField>
        <button aria-hidden="true" className="hidden" tabIndex={-1} type="submit" />
      </form>
      {mode === "account" && message ? <p role="alert" className="mt-3 text-sm font-medium text-red-600">{message}</p> : null}
    </ModalBase>
    <ModalBase
      open={mode === "delete"}
      onClose={() => { if (!saving) setMode(""); }}
      icon={Trash2}
      title="Excluir conta"
      subtitle="Essa ação é permanente."
      footer={<><ModalBtnGhost disabled={saving} onClick={() => setMode("")}>Cancelar</ModalBtnGhost><ModalBtnPrimary variant="red" disabled={saving} onClick={() => void removeAccount()}>{saving ? "Excluindo..." : "Excluir conta"}</ModalBtnPrimary></>}
    >
      <p className="text-sm text-slate-700">Deseja excluir a conta <strong>{accounts.find((row) => row.id === editingId)?.name}</strong>?</p>
      {mode === "delete" && message ? <p role="alert" className="mt-3 text-sm font-medium text-red-600">{message}</p> : null}
    </ModalBase>
    <ModalBase
      open={mode === "transfer"}
      onClose={() => { if (!saving) setMode(""); }}
      icon={ArrowLeftRight}
      title="Transferir entre contas"
      subtitle="Escolha as contas e informe o valor da transferência."
      size="max-w-2xl"
      footer={<><ModalBtnGhost disabled={saving} onClick={() => setMode("")}>Cancelar</ModalBtnGhost><ModalBtnPrimary disabled={saving || !transferIsValid} onClick={() => void saveTransfer()}>{saving ? "Transferindo..." : "Confirmar transferência"}</ModalBtnPrimary></>}
    >
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); if (!saving && transferIsValid) void saveTransfer(); }}>
        <FinancialAccountSelect accounts={accounts} value={source} onChange={setSource} label="Conta de origem" />
        <FinancialAccountSelect accounts={accounts} value={destination} onChange={setDestination} label="Conta de destino" />
        <ModalField label="Valor da transferência">
          <div className="relative">
            <span className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-sm font-semibold text-slate-400">R$</span>
            <input autoFocus className={`${modalInputClass} [--control-padding-left:2.75rem]`} type="text" inputMode="decimal" maxLength={24} placeholder="0,00" value={amount} onChange={(event) => setAmount(formatCurrencyInput(event.target.value))} />
          </div>
        </ModalField>
        <ModalField label="Data">
          <input className={modalInputClass} type="date" max={getTodayIsoInAppTimeZone()} value={date} onChange={(event) => setDate(event.target.value)} />
        </ModalField>
        <ModalField label="Descrição (opcional)" full>
          <input className={modalInputClass} placeholder="Ex: Reserva para conta principal" value={description} onChange={(event) => setDescription(event.target.value)} />
        </ModalField>
        {source && destination && source === destination ? <p role="alert" className="text-sm font-medium text-amber-700 sm:col-span-2">Selecione contas diferentes para concluir a transferência.</p> : null}
        <button aria-hidden="true" className="hidden" tabIndex={-1} type="submit" />
      </form>
      {mode === "transfer" && message ? <p role="alert" className="mt-3 text-sm font-medium text-red-600">{message}</p> : null}
    </ModalBase>
  </section>;
}

export function FinancialStatementPanel({ compact = false, masked = false }: { compact?: boolean; masked?: boolean }) {
  const { accounts } = useFinancialAccounts();
  const paginationRef = useRef<HTMLDivElement>(null);
  const paginationTopRef = useRef<number | null>(null);
  const [movements, setMovements] = useState<Movement[]>([]);
  const [filter, setFilter] = useState<number | null>(null);
  const [period, setPeriod] = useState<StatementPeriod>("30 dias");
  const [{ startDate, endDate }, setDates] = useState(() => statementDates("30 dias"));
  const [type, setType] = useState("");
  const [category, setCategory] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [hideTransfers, setHideTransfers] = useState(true);
  const [summary, setSummary] = useState<StatementSummary>({ income: 0, expense: 0 });
  const [page, setPage] = useState(1);
  const [totalMovements, setTotalMovements] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [loadingMovements, setLoadingMovements] = useState(true);
  const [movementsError, setMovementsError] = useState("");
  const [exportOpen, setExportOpen] = useState(false);
  const [exportStartDate, setExportStartDate] = useState("");
  const [exportEndDate, setExportEndDate] = useState("");
  const [exportAccountId, setExportAccountId] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");

  const openExport = () => {
    setExportStartDate(startDate);
    setExportEndDate(endDate);
    setExportAccountId(filter);
    setExportError("");
    setExportOpen(true);
  };

  const downloadPdf = async () => {
    if (exporting) return;
    if (exportStartDate && exportEndDate && exportStartDate > exportEndDate) {
      setExportError("Selecione um período válido.");
      return;
    }
    setExporting(true);
    setExportError("");
    try {
      const params = new URLSearchParams();
      if (exportStartDate) params.set("startDate", exportStartDate);
      if (exportEndDate) params.set("endDate", exportEndDate);
      if (exportAccountId !== null) params.set("accountId", String(exportAccountId));
      if (hideTransfers) params.set("hideTransfers", "true");
      if (type) params.set("type", type);
      if (category.trim()) params.set("category", category.trim());
      if (search) params.set("search", search);
      const response = await fetch(`/api/finance/transactions/export.pdf?${params}`, { credentials: "include" });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        throw new Error(result?.message || "Não foi possível gerar o PDF.");
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      const today = getTodayIsoInAppTimeZone();
      const filenameStart = exportStartDate || "historico";
      const filenameEnd = exportEndDate || today;
      link.download = `extrato-${filenameStart}-${filenameEnd}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setExportOpen(false);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : "Não foi possível gerar o PDF.");
    } finally {
      setExporting(false);
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    const loadMovements = async () => {
      setLoadingMovements(true);
      setMovementsError("");
      const params = new URLSearchParams({
        page: String(page),
        pageSize: String(compact ? 5 : STATEMENT_PAGE_SIZE),
        status: "completed",
      });
      if (filter !== null) params.set("accountId", String(filter));
      if (!compact) {
        if (hideTransfers) params.set("hideTransfers", "true");
        if (startDate) params.set("startDate", startDate);
        if (endDate) params.set("endDate", endDate);
        if (type) params.set("type", type);
        if (category.trim()) params.set("category", category.trim());
        if (search) params.set("search", search);
      }

      try {
        const response = await fetch(`/api/finance/transactions?${params}`, {
          credentials: "include",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("Não foi possível carregar o extrato.");
        const result = await response.json() as MovementPage;
        setMovements(result.data);
        setTotalMovements(result.pagination.total);
        setTotalPages(result.pagination.totalPages);
        setSummary(result.summary ?? { income: 0, expense: 0 });
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setMovements([]);
        setTotalMovements(0);
        setTotalPages(0);
        setMovementsError(error instanceof Error ? error.message : "Não foi possível carregar o extrato.");
      } finally {
        if (!controller.signal.aborted) setLoadingMovements(false);
      }
    };
    void loadMovements();
    return () => controller.abort();
  }, [compact, filter, page, startDate, endDate, type, category, search, hideTransfers]);

  useLayoutEffect(() => {
    if (loadingMovements || paginationTopRef.current === null) return;

    const paginationElement = paginationRef.current;
    if (paginationElement) {
      const currentTop = paginationElement.getBoundingClientRect().top;
      window.scrollBy({ top: currentTop - paginationTopRef.current, behavior: "auto" });
    }

    paginationTopRef.current = null;
  }, [loadingMovements, movements]);

  const movementsByDate = Array.from(
    movements.reduce((groups, row) => {
      const rows = groups.get(row.date) ?? [];
      rows.push(row);
      groups.set(row.date, rows);
      return groups;
    }, new Map<string, Movement[]>()),
  );
  const resetPage = () => setPage(1);
  const changePage = (nextPage: number) => {
    if (loadingMovements || nextPage === page || nextPage < 1 || nextPage > totalPages) return;
    paginationTopRef.current = paginationRef.current?.getBoundingClientRect().top ?? null;
    setPage(nextPage);
  };
  const resetFilters = (next: Exclude<StatementPeriod, "Personalizado">) => {
    setDates(statementDates(next));
    setFilter(null);
    setType("");
    setCategory("");
    setSearchInput("");
    setSearch("");
    setHideTransfers(true);
    resetPage();
  };
  const applyPeriod = (next: StatementPeriod) => {
    setPeriod(next);
    if (next !== "Personalizado") resetFilters(next);
  };

  if (compact) return <section className="mobile-statement rounded-3xl border border-slate-200 bg-white p-5 sm:p-7">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-lg font-bold text-slate-900">Últimas movimentações</h2>
      <Link href="/app/extrato" className="text-sm font-semibold text-blue-700 hover:underline">Ver extrato completo →</Link>
    </div>
    <div className="mt-5 border-t border-slate-200 divide-y divide-slate-200">
      {movements.map((row) => <div key={row.id} className="statement-row grid gap-1 px-4 py-3 text-sm sm:grid-cols-[minmax(0,1fr)_minmax(8rem,0.3fr)_8rem_9rem] sm:items-center sm:gap-4">
        <span className="min-w-0 font-medium text-slate-900 sm:truncate" title={masked ? undefined : row.displayDescription ?? row.description}>
          {masked ? (row.type === "income" ? "Entrada" : "Saída") : row.displayDescription ?? row.description}
        </span>
        <span className="text-xs text-slate-600 sm:text-sm">{accounts.find((account) => account.id === row.financialAccountId)?.name ?? "Conta não encontrada"}</span>
        <span className="text-xs text-slate-500">{row.date.split("-").reverse().join("/")} · {formatMovementTime(row.createdAt)}</span>
        <span data-number="row" className={`font-semibold sm:text-right ${row.type === "income" ? "text-emerald-700" : "text-rose-700"}`}>
          {masked ? HIDDEN_AMOUNT : (row.type === "income" ? "+" : "−") + money(row.amount)}
        </span>
      </div>)}
      {loadingMovements && <p role="status" className="p-5 text-center text-sm text-slate-500">Carregando movimentações...</p>}
      {!loadingMovements && movementsError && <p role="alert" className="p-5 text-center text-sm text-rose-600">{movementsError}</p>}
      {!loadingMovements && !movementsError && movements.length === 0 && <p className="p-5 text-center text-sm text-slate-500">Nenhuma movimentação encontrada.</p>}
    </div>
  </section>;

  return <section className="mobile-statement rounded-3xl border border-slate-200 bg-white p-5 sm:p-7">
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-bold text-slate-900">Movimentações</h2><button type="button" className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700" onClick={openExport}>Exportar PDF</button></div>
    <div role="group" aria-label="Período do extrato" className="statement-periods">
      {statementPeriods.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={period === option}
          aria-expanded={option === "Personalizado" ? period === option : undefined}
          aria-controls={option === "Personalizado" ? "statement-custom-filters" : undefined}
          onClick={() => applyPeriod(option)}
        >
          {option === "Personalizado" && <CalendarDays size={16} aria-hidden="true" />}
          {option}
        </button>
      ))}
    </div>
    <div id="statement-custom-filters" hidden={period !== "Personalizado"} className="mt-2 border-t border-slate-200 pt-4">
      <div className="filter-bar grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        <label className="text-xs font-semibold text-slate-600">Data inicial
          <input aria-label="Data inicial" type="date" className={statementFilterClass} max={endDate || undefined} value={startDate}
            onChange={(e) => {
              const value = e.target.value;
              setDates({ startDate: value, endDate: endDate && value > endDate ? value : endDate });
              resetPage();
            }} />
        </label>
        <label className="text-xs font-semibold text-slate-600">Data final
          <input aria-label="Data final" type="date" className={statementFilterClass} min={startDate || undefined} value={endDate}
            onChange={(e) => {
              const value = e.target.value;
              setDates({ startDate: value && value < startDate ? value : startDate, endDate: value });
              resetPage();
            }} />
        </label>
        <label className="text-xs font-semibold text-slate-600">Conta
          <select aria-label="Filtrar extrato por conta" className={statementFilterClass} value={filter ?? ""}
            onChange={(e) => { setFilter(Number(e.target.value) || null); resetPage(); }}>
            <option value="">Todas as contas</option>
            {accounts.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold text-slate-600">Tipo
          <select className={statementFilterClass} value={type} onChange={(e) => { setType(e.target.value); resetPage(); }}>
            <option value="">Entradas e saídas</option>
            <option value="income">Entradas</option>
            <option value="expense">Saídas</option>
          </select>
        </label>
        <label className="text-xs font-semibold text-slate-600">Categoria
          <input className={statementFilterClass} placeholder="Buscar categoria" value={category}
            onChange={(e) => { setCategory(e.target.value); resetPage(); }} />
        </label>
        <form className="flex min-w-0 items-end gap-2" onSubmit={(e) => { e.preventDefault(); setSearch(searchInput.trim()); resetPage(); }}>
          <label className="min-w-0 flex-1 text-xs font-semibold text-slate-600">Buscar
            <input className={statementFilterClass} placeholder="Descrição, cliente ou empréstimo" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
          </label>
          <button type="submit" className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold">Buscar</button>
        </form>
      </div>
      <div className="mt-3 flex flex-col items-start md:flex-row md:items-center md:justify-between">
        <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm text-slate-700 md:min-h-0">
          <input type="checkbox" className="h-4 w-4 shrink-0 accent-blue-700" checked={hideTransfers}
            onChange={(event) => { setHideTransfers(event.target.checked); resetPage(); }} />
          Ocultar transferências internas
        </label>
        <button type="button" className="min-h-[44px] text-xs font-semibold text-blue-700 hover:underline md:min-h-0" onClick={() => resetFilters("Tudo")}>Limpar filtros</button>
      </div>
    </div>
    <div className="statement-summary mt-5 grid gap-3 border-y border-slate-200 py-4 sm:grid-cols-3">{[["Entradas", summary.income, "text-emerald-700"], ["Saídas", summary.expense, "text-rose-700"], ["Saldo do período", summary.income - summary.expense, "text-slate-900"]].map(([label, value, color]) => <div key={String(label)} className="min-w-0"><p className="text-xs text-slate-500">{label}</p><p className={`mt-1 text-lg font-bold ${color}`}>{money(Number(value))}</p></div>)}</div>
    <div aria-busy={loadingMovements} className="mt-5 space-y-6">
      {movementsByDate.map(([movementDate, rows]) => {
        const dailyTotal = summary.dailyBalances?.[movementDate] ?? rows.reduce((total, row) => total + (row.type === "income" ? row.amount : -row.amount), 0);

        return <div key={movementDate} className="statement-day">
        <div className="statement-date flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b px-4 py-3">
          <span className="text-sm font-bold">{formatMovementDate(movementDate)}</span>
          <span className="text-xs font-medium text-slate-600">
            {rows.length} {rows.length === 1 ? "movimentação" : "movimentações"}
            <span aria-hidden="true" className="mx-2 text-slate-400">•</span>
            <span className={`font-semibold ${dailyTotal >= 0 ? "text-emerald-700" : "text-rose-700"}`}>
              Saldo {dailyTotal >= 0 ? "+" : "−"}{money(Math.abs(dailyTotal))}
            </span>
          </span>
        </div>
        <div className="hidden grid-cols-[minmax(0,1fr)_minmax(8rem,0.35fr)_6rem_9rem] gap-4 border-b border-slate-200 px-4 py-2 text-xs font-semibold text-slate-500 md:grid">
          <span>Descrição</span><span>Conta</span><span>Horário</span><span className="text-right">Valor</span>
        </div>
        <div className="divide-y divide-slate-100">{rows.map((row) => <div key={row.id} className="statement-row grid grid-cols-[minmax(0,1fr)_auto] gap-1 px-4 py-2.5 text-sm md:grid-cols-[minmax(0,1fr)_minmax(8rem,0.35fr)_6rem_9rem] sm:items-center sm:gap-4">
          <span className="min-w-0 font-medium text-slate-900 sm:truncate" title={row.displayDescription ?? row.description}>{row.displayDescription ?? row.description}</span>
          <span className="text-xs font-medium text-slate-900 sm:text-sm">{accounts.find((account) => account.id === row.financialAccountId)?.name ?? "Conta não encontrada"}</span>
          <span className="text-xs font-medium text-slate-900 sm:text-sm">{formatMovementTime(row.createdAt)}</span>
          <span className={`col-start-2 row-start-1 justify-self-end whitespace-nowrap font-semibold md:col-start-4 sm:text-right ${row.type === "income" ? "text-emerald-700" : "text-rose-700"}`}>{row.type === "income" ? "+" : "−"}{money(row.amount)}</span>
        </div>)}</div>
      </div>;
      })}
      {loadingMovements && movements.length === 0 ? <p role="status" className="py-6 text-center text-sm text-slate-500">Carregando extrato...</p> : null}
      {!loadingMovements && movementsError ? <p role="alert" className="py-6 text-center text-sm text-rose-600">{movementsError}</p> : null}
      {!loadingMovements && !movementsError && movementsByDate.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">Nenhum movimento encontrado.</p> : null}
    </div>
    {!movementsError && totalMovements > 0 ? <nav aria-label="Paginação do extrato" className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
      <p className="text-sm text-slate-500">
        Mostrando {(page - 1) * STATEMENT_PAGE_SIZE + 1}–{Math.min(page * STATEMENT_PAGE_SIZE, totalMovements)} de {totalMovements}
      </p>
      <div ref={paginationRef} className="flex items-center justify-end gap-3">
        <button
          type="button"
          aria-label="Página anterior"
          className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-600 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
          disabled={loadingMovements || page <= 1}
          onClick={() => changePage(page - 1)}
        >
          <ChevronLeft aria-hidden="true" className="h-5 w-5" />
        </button>
        <span aria-live="polite" className="whitespace-nowrap text-sm font-medium text-slate-600">
          Página <span className="font-semibold text-slate-800">{page}</span> de {totalPages}
        </span>
        <button
          type="button"
          aria-label="Próxima página"
          className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-600 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
          disabled={loadingMovements || page >= totalPages}
          onClick={() => changePage(page + 1)}
        >
          <ChevronRight aria-hidden="true" className="h-5 w-5" />
        </button>
      </div>
    </nav> : null}
    <ModalBase
      open={exportOpen}
      onClose={() => { if (!exporting) setExportOpen(false); }}
      icon={FileDown}
      title="Exportar extrato em PDF"
      subtitle="Escolha o período e a conta para gerar o extrato."
      footer={<><ModalBtnGhost disabled={exporting} onClick={() => setExportOpen(false)}>Cancelar</ModalBtnGhost><ModalBtnPrimary disabled={exporting || Boolean(exportStartDate && exportEndDate && exportStartDate > exportEndDate)} onClick={() => void downloadPdf()}>{exporting ? "Gerando PDF..." : "Gerar PDF"}</ModalBtnPrimary></>}
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <ModalField label="Data inicial"><input type="date" className={modalInputClass} max={exportEndDate || undefined} value={exportStartDate} onChange={(event) => setExportStartDate(event.target.value)} disabled={exporting} /></ModalField>
        <ModalField label="Data final"><input type="date" className={modalInputClass} min={exportStartDate || undefined} value={exportEndDate} onChange={(event) => setExportEndDate(event.target.value)} disabled={exporting} /></ModalField>
        <div className="sm:col-span-2"><ModalField label="Conta"><select className={modalInputClass} value={exportAccountId ?? ""} onChange={(event) => setExportAccountId(event.target.value ? Number(event.target.value) : null)} disabled={exporting}><option value="">Consolidado (todas as contas)</option>{accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</select></ModalField></div>
      </div>
      {exportError ? <p role="alert" className="mt-3 text-sm font-medium text-red-600">{exportError}</p> : null}
    </ModalBase>
  </section>;
}
