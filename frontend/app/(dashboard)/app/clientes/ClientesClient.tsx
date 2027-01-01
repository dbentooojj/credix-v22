"use client";

import { Fragment, useState, useEffect, useMemo, useCallback, type MouseEvent } from "react";
import { ClientFinancialPanel, useClientFinancials, type LoanStatusSort } from "./ClientFinancialPanel";
import { ModalBase, ModalBtnGhost, ModalBtnPrimary, ModalField, modalInputClass } from "../../../components/ModalBase";
import styles from "./ClientFilters.module.css";
import { MobileDataCard, MobileDataCardRow } from "../../../components/MobileDataCard";
import { StatusText } from "../../../components/StatusText";
import { PageHeader } from "../../../components/PageHeader";
import { useToast } from "../../../components/ToastProvider";
import { readApiMessage, readJsonOrThrow } from "../../../../utils/apiClient";

import {
  UsersIcon,
  CheckCircle2Icon,
  ClockIcon,
  AlertTriangleIcon,
  Search,
  ArrowDown,
  ArrowUp,
  ChevronLeftIcon,
  ChevronRightIcon,
  ArrowUpDownIcon,
  ChevronDownIcon,
  Edit2Icon,
  Trash2Icon,
  Plus,
} from "lucide-react";

// --- TYPES ---
type Debtor = {
  id: string | number;
  name?: string;
  phone?: string;
  document?: string;
  cpf?: string;
  email?: string;
  status?: string;
  created_at?: string;
};

type ClientOverview = Debtor & {
  uiStatus: string; loansCount: number; overdueCount: number; pendingCount: number;
  maxOverdueDays: number; openTotal: number; overdueTotal: number; score: number; totalDueCount: number;
};

type Situation = "Todos" | "Em aberto" | "Atrasado" | "Quitado";

function matchesStatus(client: ClientOverview, filter: Situation) {
  switch (filter) {
    case "Todos": return true;
    case "Em aberto": return client.openTotal > 0;
    case "Atrasado": return client.overdueTotal > 0;
    case "Quitado": return client.uiStatus === "Quitado";
  }
}

const orders = [
  { field: "name", asc: "Nome A–Z", desc: "Nome Z–A" },
  { field: "openTotal", desc: "Maior em aberto", asc: "Menor em aberto" },
  { field: "overdueTotal", desc: "Maior valor vencido" },
  { field: "maxOverdueDays", desc: "Maior atraso" },
  { field: "overdueCount", desc: "Mais vencidas", asc: "Menos vencidas" },
  { field: "uiStatus", asc: "Status A–Z", desc: "Status Z–A" },
  { field: "document", asc: "Documento" },
  { field: "phone", asc: "Telefone" },
] as const;

type SortField = typeof orders[number]["field"];
const sortOptions = orders.flatMap(({ field, ...directions }) =>
  Object.entries(directions).map(([dir, label]) => ({ field, dir, label, key: field + "-" + dir }))
);

function normalized(text?: string | null) {
  return (text ?? "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function sortValue(client: ClientOverview, field: SortField) {
  if (field === "document") return (client.document || client.cpf || "").replace(/\D/g, "");
  return client[field] ?? "";
}

function situationText(debtor: ClientOverview) {
  if (debtor.overdueCount > 0) return debtor.overdueCount + (debtor.overdueCount === 1 ? " parcela vencida" : " parcelas vencidas");
  if (debtor.pendingCount > 0) return debtor.pendingCount + (debtor.pendingCount === 1 ? " parcela a vencer" : " parcelas a vencer");
  return debtor.openTotal > 0 ? "Em dia" : debtor.loansCount > 0 ? "Sem saldo em aberto" : "Sem empréstimos";
}

function formatCurrency(value: any) {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(value || 0));
}

function formatDocument(value: any) {
  const digits = String(value || "").replace(/\D/g, "");
  if (digits.length === 11) {
    return digits.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
  }
  if (digits.length === 14) {
    return digits.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5");
  }
  return value || "-";
}

function formatPhone(value: any) {
  const digits = String(value || "").replace(/\D/g, "");
  if (digits.length === 11) {
    return digits.replace(/(\d{2})(\d{5})(\d{4})/, "($1) $2-$3");
  }
  if (digits.length === 10) {
    return digits.replace(/(\d{2})(\d{4})(\d{4})/, "($1) $2-$3");
  }
  return value || "-";
}

function getScoreIndicator(score: number) {
  if (score >= 850) return { barClass: "bg-emerald-700", label: "Risco baixo" };
  if (score >= 700) return { barClass: "bg-yellow-600", label: "Risco moderado" };
  if (score >= 550) return { barClass: "bg-orange-600", label: "Risco médio" };
  return { barClass: "bg-rose-700", label: "Risco alto" };
}

function CredixScore({ debtor }: { debtor: ClientOverview }) {
  if (!(debtor.totalDueCount > 0)) return <span className="text-xs text-slate-600">Sem histórico</span>;

  const score = Math.min(1000, Math.max(0, Number(debtor.score) || 0));
  const { barClass, label } = getScoreIndicator(score);
  return (
    <span className="inline-flex max-w-full flex-col gap-0.5">
      <span className="flex items-center gap-2 md:justify-center">
        <strong className="text-base font-bold tabular-nums text-slate-900">{score}</strong>
        <span aria-hidden="true" className="h-1.5 w-14 overflow-hidden rounded-full bg-slate-400/30">
          <span className={`block h-full rounded-full ${barClass}`} style={{ width: `${score / 10}%` }} />
        </span>
      </span>
      <span className="text-xs font-normal text-slate-600">{label}</span>
    </span>
  );
}

export function ClientesClient() {
  const toast = useToast();
  const [debtors, setDebtors] = useState<ClientOverview[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyPageSize, setHistoryPageSize] = useState(5);
  const [historyStatusSort, setHistoryStatusSort] = useState<LoanStatusSort | null>(null);
  const financials = useClientFinancials(expandedId, historyPage, historyPageSize, historyStatusSort);

  function toggleClient(id: string | number) {
    setExpandedId((current) => current === String(id) ? null : String(id));
    setHistoryPage(1);
    setHistoryPageSize(5);
    setHistoryStatusSort(null);
  }

  function handleClientRowClick(event: MouseEvent<HTMLElement>, id: string | number) {
    // Buttons retain their own action; interacting with the open history must
    // never collapse the mobile card or toggle the row twice.
    if ((event.target as Element).closest("button, a, input, select, textarea, [data-client-details], [data-client-score]")) return;
    toggleClient(id);
  }

  function renderClientName(debtor: ClientOverview, mobile = false) {
    const expanded = expandedId === String(debtor.id);
    return <button type="button" onClick={() => toggleClient(debtor.id)} aria-expanded={expanded}
      aria-controls={(mobile ? "mobile" : "table") + "-client-financials-" + debtor.id}
      className="inline-flex max-w-full items-center gap-1.5 rounded text-left font-semibold hover:text-blue-400 focus:outline-none focus-visible:ring-1 focus-visible:ring-slate-400">
      <span className="break-words">{debtor.name || "-"}</span>
      <ChevronDownIcon className={"h-3.5 w-3.5 shrink-0 transition-transform " + (expanded ? "rotate-180" : "")} />
    </button>;
  }

  function renderFinancialPanel() {
    return <ClientFinancialPanel financials={financials} page={historyPage} pageSize={historyPageSize}
      onSortStatusChange={() => {
        setHistoryStatusSort((current) => current === "QUITADO" ? "EM_DIA" : current === "EM_DIA" ? "ATRASADO" : "QUITADO");
        setHistoryPage(1);
      }}
      onPageChange={setHistoryPage} onPageSizeChange={(size) => { setHistoryPageSize(size); setHistoryPage(1); }} />;
  }

  // Filtros
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<Situation>("Todos");
  const [sort, setSort] = useState(sortOptions[0]);
  const [page, setPage] = useState(1);
  const pageSize = 10;

  // Modal state
  const [showFormModal, setShowFormModal] = useState(false);
  const [editingDebtor, setEditingDebtor] = useState<Debtor | null>(null);
  const [deletingDebtor, setDeletingDebtor] = useState<Debtor | null>(null);
  const [saving, setSaving] = useState(false);
  const [formName, setFormName] = useState("");
  const [formDocument, setFormDocument] = useState("");
  const [formPhone, setFormPhone] = useState("");
  const [formEmail, setFormEmail] = useState("");
  const [formStatus, setFormStatus] = useState("ativo");

  const fetchData = useCallback(async () => {
    try {
      setLoading(true);
      setLoadError(null);
      const response = await fetch("/api/tables/debtors/overview", { cache: "no-store" });
      const body = await readJsonOrThrow<{ data?: ClientOverview[] }>(response, "Falha ao carregar dados dos clientes.");
      if (!Array.isArray(body?.data)) throw new Error("Resposta inválida ao carregar clientes.");
      setDebtors(body.data);
      setExpandedId(null);
    } catch (err: any) {
      setLoadError(err instanceof Error ? err.message : "Falha ao carregar dados dos clientes.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchData(); }, [fetchData]);

  // --- Modal handlers ---
  function openCreateModal() {
    setEditingDebtor(null);
    setFormName(""); setFormDocument(""); setFormPhone(""); setFormEmail(""); setFormStatus("ativo");
    setShowFormModal(true);
  }

  function openEditModal(d: Debtor) {
    setEditingDebtor(d);
    setFormName(d.name || "");
    setFormDocument(d.document || d.cpf || "");
    setFormPhone(d.phone || "");
    setFormEmail(d.email || "");
    setFormStatus(d.status || "ativo");
    setShowFormModal(true);
  }

  function openDeleteModal(client: Debtor) {
    setDeletingDebtor(client);
  }

  async function handleSaveClient() {
    if (!formName.trim()) return;
    setSaving(true);
    try {
      const response = await fetch(
        editingDebtor ? `/api/records/debtors/${editingDebtor.id}` : "/api/records/debtors",
        {
          method: editingDebtor ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: formName.trim(), document: formDocument.trim(), phone: formPhone.trim(), email: formEmail.trim(), status: formStatus }),
        },
      );
      if (!response.ok) {
        throw new Error(await readApiMessage(response, "Não foi possível salvar o cliente."));
      }
      setShowFormModal(false);
      await fetchData();
      toast.success(editingDebtor ? "Cliente atualizado com sucesso." : "Cliente cadastrado com sucesso.");
    } catch (err: any) {
      const message = err instanceof Error ? err.message : "Não foi possível salvar o cliente.";
      toast.error(message, "Falha ao salvar cliente");
    } finally { setSaving(false); }
  }

  async function handleDeleteClient() {
    if (!deletingDebtor || saving) return;
    const debtorName = deletingDebtor.name || `#${deletingDebtor.id}`;
    setSaving(true);
    try {
      const response = await fetch(`/api/records/debtors/${deletingDebtor.id}`, { method: "DELETE" });
      if (response.status === 409) {
        throw new Error("Este cliente não pode ser excluído porque possui histórico.");
      }
      if (!response.ok) {
        throw new Error(await readApiMessage(response, "Não foi possível excluir o cliente."));
      }
      setDeletingDebtor(null);
      await fetchData();
      toast.success(`Cliente ${debtorName} excluído com sucesso.`);
    } catch (err: any) {
      const message = err instanceof Error ? err.message : "Não foi possível excluir o cliente.";
      setDeletingDebtor(null);
      toast.error(message, "Falha ao excluir cliente");
    } finally { setSaving(false); }
  }

  const filteredAndSorted = useMemo(() => {
    const query = normalized(search);
    const digits = /^[\d\s().+/-]+$/.test(query) ? query.replace(/\D/g, "") : "";
    const result = debtors.filter((client) => {
      if (!matchesStatus(client, statusFilter)) return false;
      if (!query || normalized(client.name).includes(query) || normalized(client.email).includes(query)) return true;
      return !!digits && [client.phone, client.document || client.cpf].some(
        (value) => value?.replace(/\D/g, "").includes(digits)
      );
    });

    return result.sort((a, b) => {
      const left = sortValue(a, sort.field);
      const right = sortValue(b, sort.field);
      const comparison = typeof left === "number" && typeof right === "number"
        ? left - right
        : String(left).localeCompare(String(right), "pt-BR", { sensitivity: "base" });
      return sort.dir === "asc" ? comparison : -comparison;
    });
  }, [debtors, search, statusFilter, sort]);

  // Paginação
  const totalPages = Math.max(1, Math.ceil(filteredAndSorted.length / pageSize));
  const currentPageSafe = Math.min(Math.max(1, page), totalPages);
  const startIdx = (currentPageSafe - 1) * pageSize;
  const pageRows = filteredAndSorted.slice(startIdx, startIdx + pageSize);

  useEffect(() => { setExpandedId(null); setPage(1); }, [search, statusFilter, sort]);
  useEffect(() => { setExpandedId(null); }, [currentPageSafe]);

  const metrics = useMemo(() => {
    // Cadastro ativo e saldo devedor são independentes.
    const active = debtors.filter((d) => d.status?.toLowerCase() === "ativo").length;
    const open = debtors.filter((d) => matchesStatus(d, "Em aberto"));
    const overdue = debtors.filter((d) => matchesStatus(d, "Atrasado"));
    const settled = debtors.filter((d) => matchesStatus(d, "Quitado"));
    return [
      {
        filter: "Todos", label: "Total de clientes", count: debtors.length,
        detail: active === 1 ? "1 cadastro ativo" : `${active} cadastros ativos`,
        icon: UsersIcon, bar: "bg-[#4F7EF7]", color: "text-slate-100",
      },
      {
        filter: "Em aberto", label: "Com saldo em aberto", count: open.length,
        detail: `${formatCurrency(open.reduce((sum, d) => sum + d.openTotal, 0))} em aberto`,
        icon: ClockIcon, bar: "bg-emerald-500", color: "text-emerald-400",
      },
      {
        filter: "Atrasado", label: "Em atraso", count: overdue.length,
        detail: `${formatCurrency(overdue.reduce((sum, d) => sum + d.overdueTotal, 0))} vencidos`,
        icon: AlertTriangleIcon, bar: "bg-red-500", color: "text-red-400",
      },
      {
        filter: "Quitado", label: "Quitados", count: settled.length,
        detail: "Sem saldo devedor",
        icon: CheckCircle2Icon, bar: "bg-slate-500", color: "text-slate-100",
      },
    ] as const;
  }, [debtors]);

  function selectMetric(filter: Situation) {
    setSearch("");
    setStatusFilter(filter === statusFilter ? "Todos" : filter);
    setPage(1);
    setExpandedId(null);
  }

  function toggleSort(field: SortField) {
    const next = sortOptions.find((option) =>
      option.field === field && (sort.field !== field || option.dir !== sort.dir)
    );
    if (next) setSort(next);
  }

  function renderSortIcon(field: SortField) {
    if (sort.field !== field) return <ArrowUpDownIcon className="h-3 w-3 opacity-40 ml-1 inline" />;
    const Arrow = sort.dir === "asc" ? ArrowUp : ArrowDown;
    return <Arrow className="h-3 w-3 ml-1 inline text-blue-500" />;
  }

  return (
    <div className="mobile-page clients-page w-full max-w-[90rem] mx-auto pb-24 lg:pb-8">
      <PageHeader
        title="Clientes"
        actions={(
          <button onClick={openCreateModal} className="inline-flex h-11 min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#4F7EF7] px-5 text-sm font-bold text-white transition-all hover:bg-[#3b6ef0] shadow-[0_4px_14px_rgba(79,126,247,0.4)] active:translate-y-px active:scale-[0.98]">
            <Plus className="h-4 w-4" /> Novo cliente
          </button>
        )}
      />

      {loadError && <div role="alert" className="mb-4 rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-800">{loadError} <button type="button" className="ml-2 underline" onClick={() => void fetchData()}>Recarregar dados</button></div>}

      {/* KPIs */}
      <div className="mobile-metrics mb-6 grid grid-cols-1 gap-3 sm:gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {metrics.map(({ filter, label, count, detail, icon: Icon, bar, color }) => (
          <div key={filter} className="relative overflow-hidden rounded-2xl border border-slate-700/40 bg-slate-900/50 p-4 sm:p-5 shadow-sm">
            <div className={`absolute inset-x-0 top-0 h-0.5 ${bar}`} />
            <Icon aria-hidden="true" className="pointer-events-none absolute right-3 top-3 sm:right-4 sm:top-4 h-5 w-5 text-slate-600" />
            <p className="text-xs font-semibold text-slate-400">
              <button
                type="button"
                aria-pressed={statusFilter === filter}
                aria-label={loading ? label : `${label}: ${count}, ${detail}`}
                onClick={() => selectMetric(filter)}
                className="text-left after:absolute after:inset-0 after:rounded-lg md:after:rounded-2xl hover:after:bg-blue-600/5"
              >
                {label}
              </button>
            </p>
            <p className={`mt-2 sm:mt-3 text-xl sm:text-[1.375rem] font-bold ${color}`}>{loading ? "..." : count}</p>
            <span className="mt-1 block break-words text-xs text-slate-600 tabular-nums">{loading ? "..." : detail}</span>
          </div>
        ))}
      </div>

      {/* Filtros */}
      <div className="mobile-list-section mb-6 rounded-2xl border border-slate-800/60 bg-slate-950/80 p-3 sm:p-5 lg:p-6 shadow-xl backdrop-blur-sm">
        <div className={styles.toolbar}>
          <label className={styles.search}>
            <Search size={18} aria-hidden="true" />
            <input
              type="search"
              aria-label="Buscar por nome, CPF ou telefone"
              placeholder="Buscar por nome, CPF ou telefone"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <label className={styles.sort}>
            <ArrowUpDownIcon size={18} aria-hidden="true" />
            <select
              aria-label="Ordenar por"
              value={sort.key}
              onChange={(event) => setSort(sortOptions.find((option) => option.key === event.target.value) ?? sortOptions[0])}
            >
              {sortOptions.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
            </select>
            <ChevronDownIcon size={16} aria-hidden="true" />
          </label>
        </div>

        {/* Tabela */}
        <div className="hidden overflow-x-auto border-y border-slate-800 md:block">
          <table className="w-full text-left text-sm text-slate-300">
            <colgroup>
              <col className="w-[26%]" /><col className="w-[12%]" /><col className="w-[20%]" />
              <col className="w-[14%]" /><col className="w-[18%]" /><col className="w-[10%]" />
            </colgroup>
            <thead className="bg-slate-900/80 text-xs font-semibold uppercase tracking-wider text-slate-400">
              <tr>
                <th
                  className="px-4 py-3 cursor-pointer hover:bg-slate-800 transition-colors"
                  onClick={() => toggleSort("name")}
                >
                  Cliente {renderSortIcon("name")}
                </th>
                <th
                  className="px-4 py-3 cursor-pointer hover:bg-slate-800 transition-colors"
                  onClick={() => toggleSort("uiStatus")}
                >
                  Status {renderSortIcon("uiStatus")}
                </th>
                <th className="px-4 py-3 cursor-pointer" onClick={() => toggleSort("overdueCount")}>Situação {renderSortIcon("overdueCount")}</th>
                <th className="px-4 py-3 text-center">Índice Credix</th>
                <th
                  className="px-4 py-3 text-right cursor-pointer hover:bg-slate-800 transition-colors"
                  onClick={() => toggleSort("openTotal")}
                >
                  Total em aberto {renderSortIcon("openTotal")}
                </th>
                <th className="px-4 py-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="bg-slate-900/20">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    Carregando clientes...
                  </td>
                </tr>
              ) : pageRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    Nenhum cliente encontrado
                  </td>
                </tr>
              ) : (
                pageRows.map((debtor) => {
                  const expanded = expandedId === String(debtor.id);
                  return (
                    <Fragment key={debtor.id}>
                    <tr onClick={(event) => handleClientRowClick(event, debtor.id)}
                      className={`cursor-pointer border-t border-slate-200/70 first:border-t-0 transition-colors ${expanded ? "bg-slate-800" : "hover:bg-slate-800/40"}`}>
                      <td className="px-4 py-3">
                        <div className="text-slate-100">{renderClientName(debtor)}</div>
                        <div className="mt-1 text-xs text-slate-400">
                          {debtor.document || debtor.cpf ? <>{formatDocument(debtor.document || debtor.cpf)} · </> : null}
                          {debtor.phone ? formatPhone(debtor.phone) : "Sem telefone"}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <StatusText label={debtor.uiStatus} />
                      </td>
                      <td className="px-4 py-3">
                        {debtor.overdueCount > 0 ? (
                          <div className="text-red-400 font-semibold">{situationText(debtor)}</div>
                        ) : debtor.openTotal > 0 ? (
                          <div className="text-emerald-400 font-semibold">{situationText(debtor)}</div>
                        ) : (
                          <div className="text-slate-500">{situationText(debtor)}</div>
                        )}
                        {debtor.maxOverdueDays > 0 && (
                          <div className="text-xs text-red-400/80">{debtor.maxOverdueDays} {debtor.maxOverdueDays === 1 ? "dia" : "dias"} em atraso</div>
                        )}
                      </td>
                      <td data-client-score className="cursor-default px-4 py-3 text-center">
                        <CredixScore debtor={debtor} />
                      </td>
                      <td className="px-4 py-3 text-right">
                        {debtor.openTotal > 0 ? (
                          <span className="text-sm font-bold text-slate-100">{formatCurrency(debtor.openTotal)}</span>
                        ) : (
                          <span className="text-slate-600 font-semibold">R$ 0,00</span>
                        )}
                        {debtor.overdueTotal > 0 ? <div className="mt-0.5 text-xs text-red-400">{formatCurrency(debtor.overdueTotal)} vencidos</div> : null}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <button onClick={(event) => { event.stopPropagation(); openEditModal(debtor); }} className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400 transition-colors hover:bg-emerald-500/20" title="Editar" aria-label={"Editar cliente " + (debtor.name || debtor.id)}>
                            <Edit2Icon className="h-4 w-4" />
                          </button>
                          <button onClick={(event) => { event.stopPropagation(); openDeleteModal(debtor); }} className="flex h-8 w-8 items-center justify-center rounded-lg border border-red-500/30 bg-red-500/10 text-red-400 transition-colors hover:bg-red-500/20" title="Excluir" aria-label={"Excluir cliente " + (debtor.name || debtor.id)}>
                            <Trash2Icon className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                    {expanded ? <tr id={"table-client-financials-" + debtor.id} className="bg-slate-800">
                      <td colSpan={6} className="p-0">{renderFinancialPanel()}</td>
                    </tr> : null}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Rodapé Tabela (Paginação) */}
        <div className="grid gap-3 md:hidden">
          {loading ? (
            <div className="rounded-xl border border-slate-800 bg-slate-900/30 px-4 py-8 text-center text-sm text-slate-500">
              Carregando clientes...
            </div>
          ) : pageRows.length === 0 ? (
            <div className="rounded-xl border border-slate-800 bg-slate-900/30 px-4 py-8 text-center text-sm text-slate-500">
              Nenhum cliente encontrado
            </div>
          ) : (
            pageRows.map((debtor) => {
              const documentText = formatDocument(debtor.document || debtor.cpf) || "Sem documento";
              const phoneText = formatPhone(debtor.phone) || "Sem telefone";
              const situation = situationText(debtor);
              const expanded = expandedId === String(debtor.id);

              return (
                <div key={debtor.id} onClick={(event) => handleClientRowClick(event, debtor.id)} className="cursor-pointer rounded-2xl">
                <MobileDataCard
                  className={expanded ? "bg-slate-800" : undefined}
                  title={renderClientName(debtor, true)}
                  subtitle={(
                    <div className="space-y-1">
                      {debtor.document || debtor.cpf ? <p className="truncate">
                        <span className="font-semibold text-slate-600">CPF/CNPJ:</span>{" "}
                        <span>{documentText}</span>
                      </p> : null}
                      <p className="truncate">
                        <span className="font-semibold text-slate-600">Telefone:</span>{" "}
                        <span>{phoneText}</span>
                      </p>
                    </div>
                  )}
                  badge={(
                    <StatusText label={debtor.uiStatus} />
                  )}
                  actions={(
                    <div className="flex items-center justify-end gap-2">
                      <button
                        onClick={(event) => { event.stopPropagation(); openEditModal(debtor); }}
                        className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-[0_8px_18px_rgba(5,150,105,0.28)] transition-colors hover:bg-emerald-500"
                        title="Editar"
                        aria-label={`Editar cliente ${debtor.name || debtor.id}`}
                      >
                        <Edit2Icon className="h-4 w-4" />
                      </button>
                      <button
                        onClick={(event) => { event.stopPropagation(); openDeleteModal(debtor); }}
                        className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-red-500/30 bg-red-500/10 text-red-400 transition-colors hover:bg-red-500/20"
                        title="Excluir"
                        aria-label={`Excluir cliente ${debtor.name || debtor.id}`}
                      >
                        <Trash2Icon className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                >
                  <div className="record-client-grid">
                    <MobileDataCardRow
                      label="Situação"
                      value={(
                        <div>
                          <div className={debtor.overdueCount > 0 ? "text-red-400" : debtor.openTotal > 0 ? "text-emerald-400" : "text-slate-400"}>
                            {situation}
                          </div>
                          {debtor.maxOverdueDays > 0 ? (
                            <div className="mt-1 text-xs text-red-400/80">{debtor.maxOverdueDays} {debtor.maxOverdueDays === 1 ? "dia" : "dias"} em atraso</div>
                          ) : null}
                        </div>
                      )}
                      className="bg-slate-50"
                    />
                    <div data-client-score className="cursor-default">
                      <MobileDataCardRow
                        label="Índice Credix"
                        value={<CredixScore debtor={debtor} />}
                        className="bg-slate-50"
                      />
                    </div>
                    <MobileDataCardRow
                      label="Total em aberto"
                      emphasis
                      value={<>{formatCurrency(debtor.openTotal)}{debtor.overdueTotal > 0 ? <div className="mt-1 text-xs text-red-400">{formatCurrency(debtor.overdueTotal)} vencidos</div> : null}</>}
                      className="bg-slate-50"
                    />
                  </div>
                  {expanded ? <div id={"mobile-client-financials-" + debtor.id} className="-mx-3 mt-2 w-[calc(100%+1.5rem)] min-w-0 max-w-[calc(100%+1.5rem)] cursor-auto overflow-hidden">{renderFinancialPanel()}</div> : null}
                </MobileDataCard>
                </div>
              );
            })
          )}
        </div>

        {!loading && totalPages > 1 && (
          <div className="mt-4 flex flex-col gap-3 border-t border-slate-800/60 pt-4 md:flex-row md:items-center md:justify-between">
            <p className="text-sm text-slate-400">
              Mostrando <span className="text-slate-200">{filteredAndSorted.length > 0 ? startIdx + 1 : 0}</span> ate{" "}
              <span className="text-slate-200">{Math.min(startIdx + pageSize, filteredAndSorted.length)}</span> de{" "}
              <span className="font-semibold text-slate-200">{filteredAndSorted.length}</span> resultados
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                disabled={currentPageSafe <= 1}
                onClick={() => setPage(currentPageSafe - 1)}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-slate-400 transition-colors hover:bg-slate-700 disabled:opacity-50"
              >
                <ChevronLeftIcon className="h-4 w-4" />
              </button>
              <span className="text-sm font-medium text-slate-400">
                Página <span className="text-slate-200">{currentPageSafe}</span> de {totalPages}
              </span>
              <button
                disabled={currentPageSafe >= totalPages}
                onClick={() => setPage(currentPageSafe + 1)}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-slate-400 transition-colors hover:bg-slate-700 disabled:opacity-50"
              >
                <ChevronRightIcon className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ===== MODAL: CRIAR / EDITAR CLIENTE ===== */}
      <ModalBase icon={UsersIcon} open={showFormModal} onClose={() => setShowFormModal(false)} title={editingDebtor ? "Editar cliente" : "Novo cliente"}
        footer={<><ModalBtnGhost onClick={() => setShowFormModal(false)} disabled={saving}>Cancelar</ModalBtnGhost><ModalBtnPrimary onClick={handleSaveClient} disabled={saving}>{saving ? "Salvando..." : editingDebtor ? "Salvar" : "Cadastrar"}</ModalBtnPrimary></>}
      >
        <div className="grid gap-3 min-[420px]:grid-cols-2">
          <ModalField label="Nome completo" full><input className={modalInputClass} maxLength={200} placeholder="Ex: Joao Silva" value={formName} onChange={(e) => setFormName(e.target.value)} /></ModalField>
          <ModalField label="CPF"><input className={modalInputClass} maxLength={14} inputMode="numeric" placeholder="000.000.000-00" value={formDocument} onChange={(e) => setFormDocument(e.target.value)} /></ModalField>
          <ModalField label="Telefone"><input className={modalInputClass} maxLength={15} placeholder="(00) 90000-0000" value={formPhone} onChange={(e) => setFormPhone(e.target.value)} /></ModalField>
          <ModalField label="E-mail"><input className={modalInputClass} type="email" placeholder="email@exemplo.com" value={formEmail} onChange={(e) => setFormEmail(e.target.value)} /></ModalField>
          <ModalField label="Status"><select className={modalInputClass} value={formStatus} onChange={(e) => setFormStatus(e.target.value)}><option value="ativo">Ativo</option><option value="inativo">Inativo</option></select></ModalField>
        </div>
      </ModalBase>

      {/* ===== MODAL: EXCLUIR CLIENTE ===== */}
      <ModalBase icon={Trash2Icon} open={!!deletingDebtor} onClose={() => setDeletingDebtor(null)}
        title="Confirmar exclusão" subtitle={`Deseja excluir "${deletingDebtor?.name || "este cliente"}"?`}
        footer={<>
          <ModalBtnGhost onClick={() => setDeletingDebtor(null)} disabled={saving}>Cancelar</ModalBtnGhost>
          <ModalBtnPrimary variant="red" onClick={handleDeleteClient} disabled={saving}>
            {saving ? "Excluindo..." : "Excluir cliente"}
          </ModalBtnPrimary>
        </>}
      >
        <p className="text-sm text-slate-400">A exclusão do cadastro é permanente e não pode ser desfeita.</p>
      </ModalBase>
    </div>
  );
}

