"use client";

import { sessionFetch } from "../../../../utils/sessionFetch";
import { useState, useEffect, useMemo, useCallback } from "react";
import {
  CheckCircle2,
  CalendarDays,
  Clock,
  AlertTriangle,
  Search,
  ChevronLeft,
  ChevronRight,
  Eye,
  ArrowUpDown,
  Trash2,
  RotateCcw,
  DollarSign,
} from "lucide-react";
import { ModalBalance, ModalBase, ModalBtnGhost, ModalBtnPrimary, ModalField, modalInputClass } from "../../../components/ModalBase";
import { FilterBar } from "../../../components/FilterBar";
import { MobileDataCard, MobileDataCardRow } from "../../../components/MobileDataCard";
import { StatusText } from "../../../components/StatusText";
import { PageHeader } from "../../../components/PageHeader";
import { useToast } from "../../../components/ToastProvider";
import { FinancialAccountSelect, findCashAccountId, useFinancialAccounts } from "../../../components/FinancialAccountSelect";
import { fetchDataArray, readJsonOrThrow } from "../../../../utils/apiClient";
import { formatCurrencyInput, formatCurrencyInputFromNumber, parseCurrencyInput } from "../../../../utils/currencyInput";
import { getDateOnlyRelationToToday, getTodayIsoInAppTimeZone, toIsoDateOnly } from "../../../../utils/dateOnlyStatus";

// --- TYPES ---
type Debtor = {
  id: string | number;
  name?: string;
  document?: string;
  cpf?: string;
  phone?: string;
};

type Loan = {
  id: string | number;
  debtor_id: string | number;
};

type Installment = {
  id: string | number;
  loan_id: string | number;
  number?: number;
  installment_number?: number;
  amount?: number | string;
  paid_amount?: number | string;
  outstanding_amount?: number | string;
  due_date?: string;
  status?: string;
  paid_at?: string;
  late_fee_amount?: number | string;
  original_amount?: number | string;
};

type Payment = { id: number; installmentId: number | null; amount: number; paymentDate: string };

// --- HELPERS ---
function sameId(a: any, b: any) {
  return String(a ?? "") === String(b ?? "");
}

function parseDateValue(value: any) {
  if (!value) return null;
  if (value instanceof Date) return new Date(value.getTime());
  const raw = String(value).trim();
  const dateOnlyMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnlyMatch) {
    return new Date(Number(dateOnlyMatch[1]), Number(dateOnlyMatch[2]) - 1, Number(dateOnlyMatch[3]));
  }
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed;
}

function formatCurrency(value: any) {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(value || 0));
}

function isPaymentAmountWithinBalance(value: string, balance: unknown) {
  const amount = parseCurrencyInput(value);
  const maximum = Number(balance);
  return Number.isFinite(amount) && amount > 0 && Number.isFinite(maximum) && amount <= maximum + 0.005;
}

function formatDate(date: Date | null) {
  if (!date) return "-";
  return new Intl.DateTimeFormat("pt-BR").format(date);
}

function translateStatus(status: string) {
  const s = String(status || "").toLowerCase();
  if (s === "pago" || s === "paid") return "Pago";
  if (s === "pendente" || s === "pending") return "Pendente";
  if (s === "atrasado" || s === "overdue" || s === "late") return "Atrasado";
  if (s === "perdida" || s === "perdido") return "Perdida";
  return status || "Desconhecido";
}

function isOverdue(dueDate: unknown, status: string) {
  const s = translateStatus(status);
  if (s === "Pago" || s === "Perdida") return false;
  return getDateOnlyRelationToToday(dueDate) === "past";
}

function isCurrentMonth(date: Date | null) {
  if (!date) return false;
  return toIsoDateOnly(date)?.slice(0, 7) === getTodayIsoInAppTimeZone().slice(0, 7);
}

function normalizeStatusFilterParam(value: string | null) {
  const raw = String(value || "").trim().toLowerCase();
  if (!raw || raw === "all" || raw === "todos") return null;
  if (raw === "pago" || raw === "paid") return "Pago";
  if (raw === "parcial" || raw === "partial") return "Parcial";
  if (raw === "pendente" || raw === "pending") return "Pendente";
  if (raw === "atrasado" || raw === "overdue" || raw === "late") return "Atrasado";
  if (raw === "perdida" || raw === "perdido") return "Perdida";
  return null;
}

function normalizePeriodFilterParam(value: string | null) {
  const raw = String(value || "").trim().toLowerCase();
  if (!raw) return null;
  if (raw === "all" || raw === "today" || raw === "next7" || raw === "month_current" || raw === "last30") {
    return raw;
  }
  return null;
}

export function ParcelasClient() {
  const [installments, setInstallments] = useState<Installment[]>([]);
  const [loans, setLoans] = useState<Loan[]>([]);
  const [debtors, setDebtors] = useState<Debtor[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [loading, setLoading] = useState(true);
  const [businessDate, setBusinessDate] = useState(getTodayIsoInAppTimeZone);
  const [loadError, setLoadError] = useState<string | null>(null);
  const toast = useToast();
  useEffect(() => {
    const timer = window.setInterval(() => setBusinessDate(getTodayIsoInAppTimeZone()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  // Filtros
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("Todos");
  const [clientFilter, setClientFilter] = useState("all");
  const [dueDateFilter, setDueDateFilter] = useState("");
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [periodFilter, setPeriodFilter] = useState("all");
  const [sortBy, setSortBy] = useState("due_date");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState(1);
  const pageSize = 15;

  // Modal state
  const [showPayModal, setShowPayModal] = useState(false);
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [bulkAddInterest, setBulkAddInterest] = useState(false);
  const [bulkExtra, setBulkExtra] = useState("");
  const [bulkKey, setBulkKey] = useState("");
  const [showRevertModal, setShowRevertModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [selectedInst, setSelectedInst] = useState<any>(null);
  const [payDate, setPayDate] = useState("");
  const [payAmount, setPayAmount] = useState("");
  const [paymentKey, setPaymentKey] = useState("");
  const { accounts: financialAccounts, refresh: refreshFinancialAccounts } = useFinancialAccounts();
  const [financialAccountId, setFinancialAccountId] = useState<number | null>(null);
  const [payMethod, setPayMethod] = useState("PIX");
  const [payNotes, setPayNotes] = useState("");
  const [actionLoading, setActionLoading] = useState(false);

  useEffect(() => {
    if ((!showPayModal && !showBulkModal) || payMethod !== "DINHEIRO" || financialAccountId !== null) return;
    setFinancialAccountId(findCashAccountId(financialAccounts));
  }, [financialAccountId, financialAccounts, payMethod, showPayModal, showBulkModal]);

  const fetchData = useCallback(async () => {
    try {
      setLoading(true);
      setLoadError(null);
      const [resInstallments, resLoans, resDebtors, resPayments] = await Promise.all([
        fetchDataArray<Installment>("/api/tables/installments", "Falha ao carregar parcelas."),
        fetchDataArray<Loan>("/api/tables/loans", "Falha ao carregar empréstimos."),
        fetchDataArray<Debtor>("/api/tables/debtors", "Falha ao carregar clientes."),
        fetchDataArray<Payment>("/api/payments", "Falha ao carregar pagamentos."),
      ]);
      setInstallments(resInstallments);
      setLoans(resLoans);
      setDebtors(resDebtors);
      setPayments(resPayments);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Falha ao carregar parcelas.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchData(); }, [fetchData]);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const params = new URLSearchParams(window.location.search);
    const queryStatus = normalizeStatusFilterParam(params.get("status"));
    const queryPeriod = normalizePeriodFilterParam(params.get("period"));

    if (queryStatus) setStatusFilter(queryStatus);
    if (queryPeriod) setPeriodFilter(queryPeriod);
    if (queryStatus || queryPeriod) setPage(1);
  }, []);

  // --- Modal handlers ---
  function openPayModal(inst: any) {
    setPaymentKey(crypto.randomUUID());
    setPayAmount(formatCurrencyInputFromNumber(inst.outstandingAmount));
    setFinancialAccountId(null);
    void refreshFinancialAccounts();
    setSelectedInst(inst);
    setPayDate(getTodayIsoInAppTimeZone());
    setPayMethod("PIX");
    setPayNotes("");
    setShowPayModal(true);
  }

  function openBulkModal() {
    if (selectedRows.length < 1) return;
    if (selectedRows.length > 30) {
      toast.error("Selecione até 30 parcelas por recebimento.", "Limite de parcelas");
      return;
    }
    setBulkKey(crypto.randomUUID());
    setPayAmount(formatCurrencyInputFromNumber(selectedBalance));
    setBulkAddInterest(false);
    setBulkExtra("");
    setFinancialAccountId(null);
    void refreshFinancialAccounts();
    setPayDate(getTodayIsoInAppTimeZone());
    setPayMethod("PIX");
    setPayNotes("");
    setShowBulkModal(true);
  }

  async function handleBulkPay() {
    if (selectedRows.length > 30) {
      toast.error("Selecione até 30 parcelas por recebimento.", "Limite de parcelas");
      return;
    }
    if (!bulkAmountValid) {
      toast.error(`Informe um valor entre R$ 0,01 e ${formatCurrency(selectedBalance)}.`, "Valor inválido");
      return;
    }
    if (selectedRows.length < 1 || !financialAccountId || !payDate || !bulkExtraValid) {
      toast.error("Selecione as parcelas e informe uma conta e um acréscimo válido.", "Dados incompletos");
      return;
    }
    if (payDate > businessDate) {
      toast.error("A data do pagamento não pode ser futura.", "Data inválida");
      return;
    }
    setActionLoading(true);
    try {
      const response = await sessionFetch("/api/payments/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          installmentIds: selectedRows.map((row) => Number(row.id)),
          financialAccountId,
          amount: bulkReceived,
          extraAmount: bulkExtraValue,
          idempotencyKey: bulkKey,
          paymentDate: payDate,
          method: payMethod,
          notes: payNotes.trim() || undefined,
        }),
      });
      await readJsonOrThrow(response, "Não foi possível registrar o pagamento em grupo.");
      setShowBulkModal(false);
      setSelectedIds([]);
      await fetchData();
      if (bulkPartial) {
        toast.success(`Restam ${formatCurrency(selectedBalance - bulkReceived)} em aberto.`, "Pagamento parcial registrado");
        return;
      }
      toast.success(bulkAddInterest
        ? "As parcelas foram quitadas e os juros foram distribuídos entre elas."
        : "As parcelas selecionadas foram quitadas.", "Pagamento registrado");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível registrar o pagamento em grupo.", "Falha ao registrar pagamento");
    } finally {
      setActionLoading(false);
    }
  }

  function openRevertModal(inst: any) {
    setSelectedInst(inst);
    setShowRevertModal(true);
  }

  function openDeleteModal(inst: any) {
    setSelectedInst(inst);
    setShowDeleteModal(true);
  }

  async function handlePay() {
    const parsedAmount = parseCurrencyInput(payAmount);
    if (!selectedInst || !payDate || !financialAccountId || !Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      toast.error("Preencha valor e data válidos para registrar o pagamento.", "Dados incompletos");
      return;
    }
    if (!isPaymentAmountWithinBalance(payAmount, selectedInst.outstandingAmount)) {
      toast.error(`O valor recebido não pode ultrapassar ${formatCurrency(selectedInst.outstandingAmount)}.`, "Valor acima do saldo");
      return;
    }
    if (payDate > businessDate) {
      toast.error("A data do pagamento não pode ser futura.", "Data inválida");
      return;
    }
    setActionLoading(true);
    try {
      const response = await sessionFetch("/api/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          loanId: Number(selectedInst.loan_id),
          financialAccountId,
          installmentId: Number(selectedInst.id),
          amount: parsedAmount,
          idempotencyKey: paymentKey,
          paymentDate: payDate,
          method: payMethod,
          notes: payNotes.trim() || undefined,
        }),
      });
      await readJsonOrThrow(response, "Não foi possível registrar o pagamento.");
      setShowPayModal(false);
      setSelectedInst(null);
      await fetchData();
      const fullyPaid = parsedAmount >= Number(selectedInst.outstandingAmount) - 0.005;
      toast.success(
        fullyPaid ? "A parcela foi quitada e o saldo em aberto chegou a zero." : "O recebimento foi abatido do saldo em aberto.",
        fullyPaid ? "Parcela quitada" : "Pagamento parcial registrado",
      );
    } catch (err: any) {
      const message = err instanceof Error ? err.message : "Não foi possível registrar o pagamento.";
      toast.error(message, "Falha ao registrar pagamento");
    } finally { setActionLoading(false); }
  }

  async function handleRevert() {
    if (!selectedInst) return;
    setActionLoading(true);
    try {
      const response = await sessionFetch(`/api/payments/installments/${selectedInst.id}/revert`, { method: "POST" });
      await readJsonOrThrow(response, "Não foi possível estornar o pagamento.");
      setShowRevertModal(false);
      setSelectedInst(null);
      await fetchData();
      toast.success("Pagamento estornado com sucesso.");
    } catch (err: any) {
      const message = err instanceof Error ? err.message : "Não foi possível estornar o pagamento.";
      toast.error(message, "Falha ao estornar pagamento");
    } finally { setActionLoading(false); }
  }

  async function handleDeleteInst() {
    if (!selectedInst) return;
    setActionLoading(true);
    try {
      const response = await sessionFetch(`/api/payments/installments/${selectedInst.id}`, { method: "DELETE" });
      await readJsonOrThrow(response, "Não foi possível excluir a parcela.");
      setShowDeleteModal(false);
      setSelectedInst(null);
      await fetchData();
      toast.success("Parcela excluída com sucesso.");
    } catch (err: any) {
      const message = err instanceof Error ? err.message : "Não foi possível excluir a parcela.";
      toast.error(message, "Falha ao excluir parcela");
    } finally { setActionLoading(false); }
  }

  // Enriquecer dados
  const enriched = useMemo(() => {
    return installments.map((inst) => {
      const loan = loans.find((l) => sameId(l.id, inst.loan_id));
      const debtor = loan ? debtors.find((d) => sameId(d.id, loan.debtor_id)) : undefined;
      const dueDate = parseDateValue(inst.due_date);
      const amount = Number(inst.amount || 0);
      const lateFeeAmount = Number(inst.late_fee_amount || 0);
      const originalAmount = Number(inst.original_amount ?? amount - lateFeeAmount);
      const paymentsPaidAmount = payments
        .filter((payment) => Number(payment.installmentId) === Number(inst.id))
        .reduce((sum, payment) => sum + Number(payment.amount), 0);
      const paidAmount = Number.isFinite(Number(inst.paid_amount))
        ? Number(inst.paid_amount)
        : paymentsPaidAmount;
      const outstandingAmount = Number.isFinite(Number(inst.outstanding_amount))
        ? Number(inst.outstanding_amount)
        : Math.max(amount - paidAmount, 0);
      const rawStatus = inst.status || "";
      const uiStatus = isOverdue(inst.due_date, rawStatus) ? "Atrasado" : translateStatus(rawStatus);
      const isPartiallyPaid = paidAmount > 0.005 && outstandingAmount > 0.005;
      const installmentNumber = inst.number ?? inst.installment_number ?? 0;

      return {
        ...inst,
        loan,
        debtor,
        dueDate,
        amount,
        lateFeeAmount,
        originalAmount,
        paidAmount,
        outstandingAmount,
        isPartiallyPaid,
        uiStatus,
        installmentNumber,
        searchStr: `${debtor?.name || ""} ${debtor?.phone || ""} ${inst.loan_id} ${inst.id}`.toLowerCase(),
      };
    });
  }, [installments, loans, debtors, payments, businessDate]);

  // KPIs
  const kpis = useMemo(() => {
    const monthIso = businessDate.slice(0, 7);
    const paidThisMonth = payments.filter((payment) => String(payment.paymentDate).slice(0, 7) === monthIso);
    const pending = enriched.filter((i) => i.uiStatus === "Pendente");
    const dueToday = pending.filter((i) => toIsoDateOnly(i.due_date) === businessDate && i.outstandingAmount > 0);
    const overdue = enriched.filter((i) => i.uiStatus === "Atrasado");

    return {
      receivedValue: paidThisMonth.reduce((s, payment) => s + Number(payment.amount || 0), 0),
      receivedCount: paidThisMonth.length,
      pendingValue: pending.reduce((s, i) => s + i.outstandingAmount, 0),
      pendingCount: pending.length,
      dueTodayValue: dueToday.reduce((sum, i) => sum + i.outstandingAmount, 0),
      dueTodayCount: dueToday.length,
      overdueValue: overdue.reduce((s, i) => s + i.outstandingAmount, 0),
      overdueCount: overdue.length,
    };
  }, [enriched, payments, businessDate]);

  // Lista de clientes para o filtro
  const clientOptions = useMemo(() => {
    const map = new Map<string, string>();
    debtors.forEach((d) => map.set(String(d.id), d.name || `Cliente #${d.id}`));
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [debtors]);

  // Filtrar e ordenar
  const filtered = useMemo(() => {
    let result = [...enriched];

    if (search.trim()) {
      const s = search.toLowerCase();
      result = result.filter((i) => i.searchStr.includes(s));
    }

    if (statusFilter !== "Todos") {
      result = result.filter((i) => statusFilter === "Parcial" ? i.isPartiallyPaid : i.uiStatus === statusFilter);
    }

    if (clientFilter !== "all") {
      result = result.filter((i) => sameId(i.debtor?.id, clientFilter));
    }
    if (dueDateFilter) {
      result = result.filter((i) => String(i.due_date ?? "").slice(0, 10) === dueDateFilter);
    }

    if (periodFilter !== "all") {
      const now = new Date();
      now.setHours(0, 0, 0, 0);
      result = result.filter((i) => {
        if (!i.dueDate) return false;
        const d = new Date(i.dueDate.getTime());
        d.setHours(0, 0, 0, 0);
        if (periodFilter === "today") return d.getTime() === now.getTime();
        if (periodFilter === "next7") {
          const limit = new Date(now.getTime() + 7 * 86400000);
          return d > now && d <= limit;
        }
        if (periodFilter === "month_current") return isCurrentMonth(d);
        if (periodFilter === "last30") {
          const past = new Date(now.getTime() - 30 * 86400000);
          return d >= past && d <= now;
        }
        return true;
      });
    }

    result.sort((a, b) => {
      let valA: any, valB: any;
      if (sortBy === "client") {
        valA = (a.debtor?.name || "").toLowerCase();
        valB = (b.debtor?.name || "").toLowerCase();
      } else if (sortBy === "loan") {
        valA = Number(a.loan_id) || 0;
        valB = Number(b.loan_id) || 0;
      } else if (sortBy === "number") {
        valA = a.installmentNumber;
        valB = b.installmentNumber;
      } else if (sortBy === "due_date") {
        valA = a.dueDate ? a.dueDate.getTime() : 0;
        valB = b.dueDate ? b.dueDate.getTime() : 0;
      } else if (sortBy === "amount") {
        valA = a.amount;
        valB = b.amount;
      } else if (sortBy === "status") {
        valA = a.uiStatus;
        valB = b.uiStatus;
      } else {
        valA = a.id;
        valB = b.id;
      }
      if (valA < valB) return sortDir === "asc" ? -1 : 1;
      if (valA > valB) return sortDir === "asc" ? 1 : -1;
      return 0;
    });

    return result;
  }, [enriched, search, statusFilter, clientFilter, dueDateFilter, periodFilter, sortBy, sortDir]);

  const eligibleRows = clientFilter === "all" || !dueDateFilter ? [] : enriched.filter((item) =>
    sameId(item.debtor?.id, clientFilter)
    && String(item.due_date ?? "").slice(0, 10) === dueDateFilter
    && item.outstandingAmount > 0.005 && item.uiStatus !== "Pago" && item.uiStatus !== "Perdida");
  const selectedRows = eligibleRows.filter((item) => selectedIds.includes(Number(item.id)));
  const showSelectionColumn = clientFilter !== "all" && Boolean(dueDateFilter);
  const selectableIds = new Set(eligibleRows.map((item) => Number(item.id)));
  const filteredSelectableIds = filtered
    .filter((item) => selectableIds.has(Number(item.id)))
    .map((item) => Number(item.id));
  const selectedFilteredCount = filteredSelectableIds.filter((id) => selectedIds.includes(id)).length;
  const allFilteredSelected = filteredSelectableIds.length > 0
    && selectedFilteredCount === filteredSelectableIds.length;
  const selectedBalance = selectedRows.reduce((sum, item) => sum + Math.round(item.outstandingAmount * 100), 0) / 100;
  const bulkExtraValue = bulkAddInterest && bulkExtra.trim() ? parseCurrencyInput(bulkExtra) : 0;
  const bulkAmountValid = isPaymentAmountWithinBalance(payAmount, selectedBalance);
  const bulkPartial = bulkAmountValid && parseCurrencyInput(payAmount) < selectedBalance;
  const bulkExtraValid = !bulkAddInterest || (!bulkPartial && Number.isFinite(bulkExtraValue) && bulkExtraValue > 0);
  const bulkReceived = bulkAddInterest
    ? (Math.round(selectedBalance * 100) + Math.round(bulkExtraValue * 100)) / 100
    : parseCurrencyInput(payAmount);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPageSafe = Math.min(Math.max(1, page), totalPages);
  const startIdx = (currentPageSafe - 1) * pageSize;
  const pageRows = filtered.slice(startIdx, startIdx + pageSize);

  function toggleSort(field: string) {
    if (sortBy === field) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSortBy(field); setSortDir("asc"); }
  }

  function renderSortIcon(field: string) {
    if (sortBy !== field) return <ArrowUpDown className="h-3 w-3 opacity-40 ml-1 inline text-slate-500" />;
    return <ArrowUpDown className="h-3 w-3 opacity-100 ml-1 inline text-blue-500" />;
  }

  function clearFilters() {
    setSearch("");
    setStatusFilter("Todos");
    setClientFilter("all");
    setDueDateFilter("");
    setSelectedIds([]);
    setPeriodFilter("all");
    setPage(1);
  }

  return (
    <div className="mobile-page w-full max-w-[90rem] mx-auto pb-24 lg:pb-8">
      <PageHeader title="Parcelas" />
      {loadError && <div role="alert" className="mb-4 rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-800">{loadError} <button type="button" className="ml-2 underline" onClick={() => void fetchData()}>Tentar novamente</button></div>}

      {/* KPIs */}
      <div className="mobile-metrics mb-6 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        {/* Recebido no mês */}
        <div className="relative overflow-hidden rounded-2xl border border-slate-700/40 bg-slate-900/50 p-4 sm:p-5 shadow-sm transition-all hover:shadow-md hover:border-slate-600/50">
          <div className="absolute inset-x-0 top-0 h-0.5 bg-emerald-500" />
          <div className="flex items-start justify-between">
            <p className="text-xs font-semibold text-slate-400">Recebido no mês</p>
            <CheckCircle2 className="h-5 w-5 text-emerald-500" />
          </div>
          <p className="mt-2 sm:mt-3 text-xl sm:text-[1.375rem] font-bold text-emerald-400">{loading ? "..." : formatCurrency(kpis.receivedValue)}</p>
          <p className="mt-1 hidden text-xs font-semibold text-slate-500 sm:block">
            <CheckCircle2 className="inline h-3 w-3 mr-1 text-emerald-500" />
            {loading ? "..." : `${kpis.receivedCount} pagamento(s) recebido(s)`}
          </p>
        </div>
        {/* Total pendente */}
        <div className="relative overflow-hidden rounded-2xl border border-slate-700/40 bg-slate-900/50 p-4 sm:p-5 shadow-sm transition-all hover:shadow-md hover:border-slate-600/50">
          <div className="absolute inset-x-0 top-0 h-0.5 bg-amber-500" />
          <div className="flex items-start justify-between">
            <p className="text-xs font-semibold text-slate-400">Total pendente</p>
            <Clock className="h-5 w-5 text-amber-500" />
          </div>
          <p className="mt-2 sm:mt-3 text-xl sm:text-[1.375rem] font-bold text-amber-400">{loading ? "..." : formatCurrency(kpis.pendingValue)}</p>
          <p className="mt-1 hidden text-xs font-semibold text-slate-500 sm:block">
            <Clock className="inline h-3 w-3 mr-1 text-amber-500" />
            {loading ? "..." : `${kpis.pendingCount} parcela(s) em aberto`}
          </p>
        </div>
        {/* Total atrasado */}
        <div className="relative overflow-hidden rounded-2xl border border-slate-700/40 bg-slate-900/50 p-4 sm:p-5 shadow-sm transition-all hover:shadow-md hover:border-slate-600/50">
          <div className="absolute inset-x-0 top-0 h-0.5 bg-red-500" />
          <div className="flex items-start justify-between">
            <p className="text-xs font-semibold text-slate-400">Total atrasado</p>
            <AlertTriangle className="h-5 w-5 text-red-500" />
          </div>
          <p className="mt-2 sm:mt-3 text-xl sm:text-[1.375rem] font-bold text-red-400">{loading ? "..." : formatCurrency(kpis.overdueValue)}</p>
          <p className="mt-1 hidden text-xs font-semibold text-slate-500 sm:block">
            <AlertTriangle className="inline h-3 w-3 mr-1 text-red-500" />
            {loading ? "..." : `${kpis.overdueCount} parcela(s) em atraso`}
          </p>
        </div>
        {/* Vence hoje */}
        <div className="relative overflow-hidden rounded-2xl border border-slate-700/40 bg-slate-900/50 p-4 sm:p-5 shadow-sm transition-all hover:shadow-md hover:border-slate-600/50">
          <div className="absolute inset-x-0 top-0 h-0.5 bg-blue-500" />
          <div className="flex items-start justify-between">
            <p className="text-xs font-semibold text-slate-400">Vence hoje</p>
            <CalendarDays className="h-5 w-5 text-blue-500" />
          </div>
          <p className="mt-2 sm:mt-3 text-xl sm:text-[1.375rem] font-bold text-sky-400">{loading ? "..." : formatCurrency(kpis.dueTodayValue)}</p>
          <p className="mt-1 hidden text-xs font-semibold text-slate-500 sm:block">
            <CalendarDays className="inline h-3 w-3 mr-1 text-blue-500" />
            {loading ? "..." : kpis.dueTodayCount === 1 ? "1 parcela pendente" : `${kpis.dueTodayCount} parcelas pendentes`}
          </p>
        </div>
      </div>

      {/* Filtros */}
      <div className="mobile-list-section mb-6 rounded-2xl border border-slate-800/60 bg-slate-950/80 p-3 sm:p-5 lg:p-6 shadow-xl backdrop-blur-sm">
        <FilterBar className="installment-filters grid grid-cols-1 gap-4 md:grid-cols-3 mb-5" active={[statusFilter !== "Todos" && statusFilter, clientFilter !== "all" && "Cliente selecionado", dueDateFilter, periodFilter !== "all" && "Período selecionado"]} search={<>
          <div className="min-w-0">
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-400">Buscar</label>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
              <input
                type="text"
                className="w-full rounded-xl border border-slate-700 bg-slate-900 pl-10 pr-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                placeholder="Nome, telefone, empréstimo ou parcela"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div> </>}>
          <div className="min-w-0">
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-400">Status</label>
            <select
              className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
              value={statusFilter}
              onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
            >
              <option value="Todos">Todos</option>
              <option value="Pago">Pago</option>
              <option value="Parcial">Parcial</option>
              <option value="Pendente">Pendente</option>
              <option value="Atrasado">Em atraso</option>
              <option value="Perdida">Perdida</option>
            </select>
          </div>
          <div className="min-w-0">
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-400">Cliente</label>
            <select
              className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
              value={clientFilter}
              onChange={(e) => { setClientFilter(e.target.value); setSelectedIds([]); setPage(1); }}
            >
              <option value="all">Todos os clientes</option>
              {clientOptions.map(([id, name]) => (
                <option key={id} value={id}>{name}</option>
              ))}
            </select>
          </div>
          <div className="min-w-0">
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-400">Vencimento</label>
            <input type="date" value={dueDateFilter}
              onChange={(event) => { setDueDateFilter(event.target.value); setSelectedIds([]); setPage(1); }}
              className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none" />
          </div>
          <div className="min-w-0">
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-400">Período</label>
            <select
              className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
              value={periodFilter}
              onChange={(e) => { setPeriodFilter(e.target.value); setPage(1); }}
            >
              <option value="all">Todos</option>
              <option value="today">Hoje</option>
              <option value="next7">Próximos 7 dias</option>
              <option value="month_current">Mês atual</option>
              <option value="last30">Últimos 30 dias</option>
            </select>
          </div>
          <div className="flex items-end">
            <button
              onClick={clearFilters}
              className="inline-flex h-[42px] w-full items-center justify-center whitespace-nowrap rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-sm font-semibold text-slate-300 transition-colors hover:bg-slate-700"
            >
              Limpar
            </button>
          </div>
        </FilterBar>
        {selectedRows.length > 0 && (
          <div className="mb-3 flex flex-wrap items-center justify-end gap-3">
            {selectedRows.length > 30 && <p className="text-sm text-amber-700">Selecione até 30 parcelas por recebimento.</p>}
            <button type="button" onClick={openBulkModal} disabled={selectedRows.length > 30}
              className="rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50">
              Receber selecionadas ({selectedRows.length})
            </button>
          </div>
        )}

        {/* Tabela */}
        <div className="hidden overflow-x-auto border-y border-slate-800 md:block">
          <table className="installment-table w-full text-left text-sm text-slate-300">
            <thead className="bg-slate-900/80 text-xs font-semibold uppercase tracking-wider text-slate-400">
              <tr>
                {showSelectionColumn && (
                  <th scope="col" className="px-3 py-3">
                    <label className="inline-flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        aria-label="Selecionar todas as parcelas disponíveis no filtro atual"
                        title="Selecionar todas as parcelas disponíveis no filtro atual, incluindo outras páginas"
                        checked={allFilteredSelected}
                        disabled={loading || filteredSelectableIds.length === 0}
                        ref={(input) => {
                          if (input) input.indeterminate = selectedFilteredCount > 0 && !allFilteredSelected;
                        }}
                        onChange={(event) => {
                          const checked = event.target.checked;
                          setSelectedIds((current) => checked
                            ? Array.from(new Set([...current, ...filteredSelectableIds]))
                            : current.filter((id) => !filteredSelectableIds.includes(id)));
                        }}
                        className="h-4 w-4 accent-blue-600 disabled:cursor-not-allowed"
                      />
                      Selecionar
                    </label>
                  </th>
                )}
                <th className="px-4 py-3 cursor-pointer hover:bg-slate-800 transition-colors" onClick={() => toggleSort("client")}>
                  Cliente {renderSortIcon("client")}
                </th>
                <th className="px-4 py-3 cursor-pointer hover:bg-slate-800 transition-colors" onClick={() => toggleSort("loan")}>
                  Empréstimo {renderSortIcon("loan")}
                </th>
                <th className="px-4 py-3 cursor-pointer hover:bg-slate-800 transition-colors" onClick={() => toggleSort("number")}>
                  Parcela {renderSortIcon("number")}
                </th>
                <th className="px-4 py-3 cursor-pointer hover:bg-slate-800 transition-colors" onClick={() => toggleSort("due_date")}>
                  Vencimento {renderSortIcon("due_date")}
                </th>
                <th className="px-4 py-3 text-right cursor-pointer hover:bg-slate-800 transition-colors" onClick={() => toggleSort("amount")}>
                  Valor original {renderSortIcon("amount")}
                </th>
                <th className="px-4 py-3 text-right">Recebido</th>
                <th className="px-4 py-3 text-right">Em aberto</th>
                <th className="px-4 py-3 cursor-pointer hover:bg-slate-800 transition-colors" onClick={() => toggleSort("status")}>
                  Status {renderSortIcon("status")}
                </th>
                <th className="px-4 py-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 bg-slate-900/20">
              {loading ? (
                <tr><td colSpan={showSelectionColumn ? 10 : 9} className="py-8 text-center text-slate-500">Carregando parcelas...</td></tr>
              ) : pageRows.length === 0 ? (
                <tr><td colSpan={showSelectionColumn ? 10 : 9} className="py-8 text-center text-slate-500">Nenhuma parcela encontrada.</td></tr>
              ) : (
                pageRows.map((inst) => (
                  <tr key={inst.id} className="transition-colors hover:bg-slate-800/40">
                    {showSelectionColumn && (
                      <td className="px-3 py-4">
                        <input type="checkbox" aria-label={`Selecionar parcela ${inst.installmentNumber} do empréstimo ${inst.loan_id}`}
                          disabled={!dueDateFilter || inst.outstandingAmount <= 0.005 || inst.uiStatus === "Pago" || inst.uiStatus === "Perdida"}
                          checked={selectedRows.some((item) => sameId(item.id, inst.id))}
                          onChange={(event) => setSelectedIds((current) => event.target.checked
                            ? [...current, Number(inst.id)] : current.filter((id) => id !== Number(inst.id)))}
                          className="h-4 w-4 accent-blue-600" />
                      </td>
                    )}
                    <td className="px-4 py-4">
                      <div className="font-semibold text-slate-100">{inst.debtor?.name || "-"}</div>
                    </td>
                    <td className="px-4 py-4 text-slate-300">#{inst.loan_id}</td>
                    <td className="px-4 py-4 text-slate-300">{inst.installmentNumber}/{enriched.filter(e => sameId(e.loan_id, inst.loan_id)).length}</td>
                    <td className="px-4 py-4 text-slate-400">{formatDate(inst.dueDate)}</td>
                    <td className="px-4 py-4 text-right font-bold text-slate-100">
                      {formatCurrency(inst.originalAmount)}
                      {inst.lateFeeAmount > 0 && <span className="block text-xs font-semibold text-amber-300">+ {formatCurrency(inst.lateFeeAmount)} acréscimo</span>}
                    </td>
                    <td className="px-4 py-4 text-right font-semibold text-emerald-400">{formatCurrency(inst.paidAmount)}</td>
                    <td className="px-4 py-4 text-right font-bold text-amber-300">{formatCurrency(inst.outstandingAmount)}</td>
                    <td className="px-4 py-4">
                      <div className="flex flex-wrap gap-1.5">
                        <StatusText label={inst.uiStatus} />
                        {inst.isPartiallyPaid && (
                          <StatusText label="Parcial" />
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-4 text-right">
                      <div className="flex items-center justify-end gap-2">
                        {inst.uiStatus !== "Pago" && inst.uiStatus !== "Perdida" && (
                          <button onClick={() => openPayModal(inst)} className="flex h-8 items-center justify-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 text-xs font-semibold text-emerald-400 transition-colors hover:bg-emerald-500/20" title="Registrar pagamento">
                            <DollarSign className="h-3.5 w-3.5" />Pagar
                          </button>
                        )}
                        {inst.uiStatus !== "Perdida" && inst.paidAmount > 0.005 && (
                          <button onClick={() => openRevertModal(inst)} className="flex h-8 items-center justify-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 text-xs font-semibold text-amber-400 transition-colors hover:bg-amber-500/20" title="Estornar todos os recebimentos desta parcela">
                            <RotateCcw className="h-3.5 w-3.5" />Estornar
                          </button>
                        )}
                        <button disabled={inst.uiStatus === "Perdida" || inst.paidAmount > 0.005} onClick={() => openDeleteModal(inst)} className="flex h-8 w-8 items-center justify-center rounded-lg border border-red-500/30 bg-red-500/10 text-red-400 transition-colors hover:bg-red-500/20 disabled:cursor-not-allowed disabled:opacity-40" title={inst.uiStatus === "Perdida" ? "Empréstimo baixado como perdido" : inst.paidAmount > 0.005 ? "Estorne os recebimentos antes de excluir" : "Excluir parcela"}>
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Paginação */}
        <div className="grid gap-3 md:hidden">
          {loading ? (
            <div className="rounded-xl border border-slate-800 bg-slate-900/30 px-4 py-8 text-center text-sm text-slate-500">
              Carregando parcelas...
            </div>
          ) : pageRows.length === 0 ? (
            <div className="rounded-xl border border-slate-800 bg-slate-900/30 px-4 py-8 text-center text-sm text-slate-500">
              Nenhuma parcela encontrada.
            </div>
          ) : (
            pageRows.map((inst) => {
              const totalLoanInstallments = enriched.filter((item) => sameId(item.loan_id, inst.loan_id)).length;
              const isPaid = inst.uiStatus === "Pago";
              const hasPayments = inst.paidAmount > 0.005;

              return (
                <MobileDataCard
                  key={inst.id}
                  title={inst.debtor?.name || "Cliente"}
                  subtitle={`Empréstimo #${inst.loan_id} • Parcela ${inst.installmentNumber}/${totalLoanInstallments}`}
                  badge={(
                    <div className="flex flex-wrap justify-end gap-1.5">
                      <StatusText label={inst.uiStatus} />
                      {inst.isPartiallyPaid && <StatusText label="Parcial" />}
                    </div>
                  )}
                  actions={(
                    <div className="flex items-center justify-end gap-2">
                      {clientFilter !== "all" && dueDateFilter && !isPaid && inst.uiStatus !== "Perdida" && inst.outstandingAmount > 0.005 && (
                        <label className="flex items-center gap-2 text-xs text-slate-300">
                          <input type="checkbox" checked={selectedRows.some((item) => sameId(item.id, inst.id))}
                            onChange={(event) => setSelectedIds((current) => event.target.checked
                              ? [...current, Number(inst.id)] : current.filter((id) => id !== Number(inst.id)))}
                            className="h-4 w-4 accent-blue-600" /> Selecionar
                        </label>
                      )}
                      {!isPaid && inst.uiStatus !== "Perdida" && (
                        <button
                          onClick={() => openPayModal(inst)}
                          className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-[0_8px_18px_rgba(5,150,105,0.28)] transition-colors hover:bg-emerald-500"
                          title="Pagar parcela"
                          aria-label={`Pagar parcela ${inst.installmentNumber} do empréstimo ${inst.loan_id}`}
                        >
                          <DollarSign className="h-4 w-4" /> Receber
                        </button>
                      )}
                      {hasPayments && inst.uiStatus !== "Perdida" && (
                        <button
                          onClick={() => openRevertModal(inst)}
                          className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/90 text-slate-950 shadow-[0_8px_18px_rgba(245,158,11,0.28)] transition-colors hover:bg-amber-400"
                          title="Estornar todos os recebimentos"
                          aria-label={`Estornar parcela ${inst.installmentNumber} do empréstimo ${inst.loan_id}`}
                        >
                          <RotateCcw className="h-4 w-4" />
                        </button>
                      )}
                      <button
                        disabled={hasPayments || inst.uiStatus === "Perdida"}
                        onClick={() => openDeleteModal(inst)}
                        className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-red-500/30 bg-red-500/10 text-red-400 transition-colors hover:bg-red-500/20 disabled:cursor-not-allowed disabled:opacity-40"
                        title={hasPayments ? "Estorne os recebimentos antes de excluir" : "Excluir parcela"}
                        aria-label={`Excluir parcela ${inst.installmentNumber} do empréstimo ${inst.loan_id}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                >
                  <div className="grid grid-cols-2 gap-2">
                    <MobileDataCardRow label="Vencimento" value={formatDate(inst.dueDate)} />
                    <MobileDataCardRow label="Valor original" value={formatCurrency(inst.originalAmount)} />
                    {inst.lateFeeAmount > 0 && <MobileDataCardRow label="Acréscimo" value={formatCurrency(inst.lateFeeAmount)} />}
                    <MobileDataCardRow label="Recebido" value={formatCurrency(inst.paidAmount)} />
                    <MobileDataCardRow emphasis label="Em aberto" value={formatCurrency(inst.outstandingAmount)} />
                  </div>
                </MobileDataCard>
              );
            })
          )}
        </div>

        {!loading && (
          <div className="mt-4 flex flex-col gap-3 border-t border-slate-800/60 pt-4 md:flex-row md:items-center md:justify-between">
            <p className="text-sm text-slate-400">
              Mostrando <span className="text-slate-200">{filtered.length > 0 ? startIdx + 1 : 0}</span> até{" "}
              <span className="text-slate-200">{Math.min(startIdx + pageSize, filtered.length)}</span> de{" "}
              <span className="font-semibold text-slate-200">{filtered.length}</span> resultados
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-slate-400 transition-colors hover:bg-slate-700 disabled:opacity-50"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="text-sm font-medium text-slate-400">
                Página <span className="text-slate-200">{currentPageSafe}</span> de {totalPages}
              </span>
              <button
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-slate-400 transition-colors hover:bg-slate-700 disabled:opacity-50"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      <ModalBase icon={DollarSign} open={showBulkModal} onClose={() => setShowBulkModal(false)} title="Receber parcelas juntas"
        subtitle={selectedRows.length ? `${selectedRows[0].debtor?.name || "Cliente"} · ${selectedRows.length} parcelas · vencimento ${formatDate(selectedRows[0].dueDate)}` : ""}
        footer={<><ModalBtnGhost onClick={() => setShowBulkModal(false)} disabled={actionLoading}>Cancelar</ModalBtnGhost>
          <ModalBtnPrimary variant="emerald" onClick={handleBulkPay}
            disabled={actionLoading || selectedRows.length < 1 || selectedRows.length > 30 || !financialAccountId || !bulkAmountValid || !bulkExtraValid}>
            {actionLoading ? "Salvando..." : "Confirmar"}
          </ModalBtnPrimary></>}
      >
        <div className="space-y-4">
          <div className="flex justify-between gap-3 text-sm"><span>Total das parcelas</span><strong>{formatCurrency(selectedBalance)}</strong></div>
          <ModalField label="Valor recebido (R$)">
            <input
              className={`${modalInputClass} aria-[invalid=true]:border-red-400`}
              aria-invalid={Boolean(payAmount) && !bulkAmountValid}
              inputMode="decimal" maxLength={24} placeholder="0,00" type="text"
              value={bulkAddInterest ? formatCurrencyInputFromNumber(bulkReceived) : payAmount}
              readOnly={bulkAddInterest}
              onFocus={(event) => event.target.select()}
              onChange={(event) => setPayAmount(formatCurrencyInput(event.target.value))}
            />
            {payAmount && !bulkAmountValid && (
              <span className="mt-1.5 block text-xs font-medium text-red-600">
                Informe um valor entre R$ 0,01 e {formatCurrency(selectedBalance)}.
              </span>
            )}
            {bulkPartial && (
              <span className="mt-1.5 block text-sm text-slate-600">
                Saldo restante de {formatCurrency(selectedBalance - bulkReceived)}. O empréstimo mais antigo recebe primeiro.
              </span>
            )}
          </ModalField>
          <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-slate-200 has-[:disabled]:opacity-50">
            <input type="checkbox" checked={bulkAddInterest} disabled={bulkPartial || !bulkAmountValid} onChange={(event) => {
              setBulkAddInterest(event.target.checked);
              if (!event.target.checked) setBulkExtra("");
            }} className="h-4 w-4 accent-blue-600" />
            Adicionar juros?
          </label>
          {bulkAddInterest && <>
            <ModalField label="Valor dos juros (R$)">
              <input className={modalInputClass} inputMode="decimal" maxLength={24} placeholder="0,00" type="text"
                value={bulkExtra} onChange={(event) => setBulkExtra(formatCurrencyInput(event.target.value))} />
            </ModalField>
          </>}
          <FinancialAccountSelect accounts={financialAccounts} value={financialAccountId} onChange={setFinancialAccountId} label="Conta de destino" />
          <div className="grid gap-3 min-[421px]:grid-cols-2">
            <ModalField label="Data do pagamento"><input className={modalInputClass} type="date" max={businessDate} value={payDate} onChange={(event) => setPayDate(event.target.value)} /></ModalField>
            <ModalField label="Forma de pagamento"><select className={modalInputClass} value={payMethod} onChange={(event) => {
              const method = event.target.value;
              setPayMethod(method);
              const cashAccountId = method === "DINHEIRO" ? findCashAccountId(financialAccounts) : null;
              if (cashAccountId !== null) setFinancialAccountId(cashAccountId);
            }}><option value="PIX">Pix</option><option value="DINHEIRO">Dinheiro</option><option value="TRANSFERENCIA">Transferência</option></select></ModalField>
          </div>
          <ModalField label="Observações"><input className={modalInputClass} maxLength={200} placeholder="Opcional" value={payNotes} onChange={(event) => setPayNotes(event.target.value)} /></ModalField>
        </div>
      </ModalBase>

      {/* ===== MODAL: REGISTRAR PAGAMENTO ===== */}
      <ModalBase icon={DollarSign} open={showPayModal} onClose={() => setShowPayModal(false)} title="Registrar pagamento" subtitle={selectedInst ? `Parcela #${selectedInst.installmentNumber} - ${selectedInst.debtor?.name || "Cliente"}` : ""}
        footer={<><ModalBtnGhost onClick={() => setShowPayModal(false)} disabled={actionLoading}>Cancelar</ModalBtnGhost><ModalBtnPrimary variant="emerald" onClick={handlePay} disabled={actionLoading || !selectedInst || !isPaymentAmountWithinBalance(payAmount, selectedInst.outstandingAmount)}>{actionLoading ? "Salvando..." : "Confirmar pagamento"}</ModalBtnPrimary></>}
      >
        <div className="grid gap-4 min-[421px]:grid-cols-2">
          {selectedInst && (
            <div className="col-span-full">
              <ModalBalance
                label="Em aberto"
                value={formatCurrency(selectedInst.outstandingAmount)}
                heading={<div className="grid grid-cols-2 gap-3 text-sm">
                  <div>Total da parcela<strong className="block">{formatCurrency(selectedInst.amount)}</strong></div>
                  <div>Recebido<strong className="block">{formatCurrency(selectedInst.paidAmount)}</strong></div>
                </div>}
              />
            </div>
          )}
          <div className="col-span-full"><FinancialAccountSelect accounts={financialAccounts} value={financialAccountId} onChange={setFinancialAccountId} label="Conta de destino" /></div>
          <ModalField label="Valor recebido (R$)">
            <input
              aria-invalid={Boolean(payAmount) && !isPaymentAmountWithinBalance(payAmount, selectedInst?.outstandingAmount)}
              className={`${modalInputClass} aria-[invalid=true]:border-red-400 aria-[invalid=true]:focus:border-red-500 aria-[invalid=true]:focus:ring-red-500/15`}
              inputMode="decimal"
              maxLength={24}
              placeholder="0,00"
              type="text"
              value={payAmount}
              onChange={(event) => setPayAmount(formatCurrencyInput(event.target.value))}
            />
            {payAmount && !isPaymentAmountWithinBalance(payAmount, selectedInst?.outstandingAmount) ? (
              <span className="mt-1.5 block text-xs font-medium normal-case tracking-normal text-red-600">
                Informe um valor entre R$ 0,01 e {formatCurrency(selectedInst?.outstandingAmount)}.
              </span>
            ) : null}
          </ModalField>
          <ModalField label="Data do pagamento"><input className={modalInputClass} type="date" max={businessDate} value={payDate} onChange={(e) => setPayDate(e.target.value)} /></ModalField>
          <ModalField label="Método de pagamento">
            <select className={modalInputClass} value={payMethod} onChange={(event) => {
              const method = event.target.value;
              setPayMethod(method);
              const cashAccountId = method === "DINHEIRO" ? findCashAccountId(financialAccounts) : null;
              if (cashAccountId !== null) setFinancialAccountId(cashAccountId);
            }}>
              <option value="PIX">Pix</option><option value="DINHEIRO">Dinheiro</option><option value="TRANSFERENCIA">Transferência</option>
            </select>
          </ModalField>
          <ModalField label="Observações"><input className={modalInputClass} placeholder="Opcional" maxLength={200} value={payNotes} onChange={(e) => setPayNotes(e.target.value)} /></ModalField>
        </div>
      </ModalBase>

      {/* ===== MODAL: ESTORNAR PAGAMENTO ===== */}
      <ModalBase icon={RotateCcw} open={showRevertModal} onClose={() => setShowRevertModal(false)} title="Estornar recebimentos" subtitle={selectedInst ? `Parcela #${selectedInst.installmentNumber} - ${selectedInst.debtor?.name || "Cliente"}` : ""}
        footer={<><ModalBtnGhost onClick={() => setShowRevertModal(false)} disabled={actionLoading}>Cancelar</ModalBtnGhost><ModalBtnPrimary variant="red" onClick={handleRevert} disabled={actionLoading}>{actionLoading ? "Estornando..." : "Confirmar estorno"}</ModalBtnPrimary></>}
      >
        <p className="text-sm text-slate-400">Todos os recebimentos desta parcela serão estornados no financeiro. O valor recebido voltará a zero e a parcela ficará Pendente ou Atrasada.</p>
      </ModalBase>

      {/* ===== MODAL: EXCLUIR PARCELA ===== */}
      <ModalBase icon={Trash2} open={showDeleteModal} onClose={() => setShowDeleteModal(false)} title="Excluir parcela" subtitle={selectedInst ? `Parcela #${selectedInst.installmentNumber} - ${selectedInst.debtor?.name || "Cliente"}` : ""}
        footer={<><ModalBtnGhost onClick={() => setShowDeleteModal(false)} disabled={actionLoading}>Cancelar</ModalBtnGhost><ModalBtnPrimary variant="red" onClick={handleDeleteInst} disabled={actionLoading}>{actionLoading ? "Excluindo..." : "Confirmar exclusão"}</ModalBtnPrimary></>}
      >
        <p className="text-sm text-slate-400">A parcela será removida permanentemente do empréstimo. Parcelas pagas devem ser estornadas antes de serem excluídas.</p>
      </ModalBase>
    </div>
  );
}

