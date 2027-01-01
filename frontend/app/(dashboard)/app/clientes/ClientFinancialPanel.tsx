"use client";

import { useEffect, useState } from "react";
import { StatusText } from "../../../components/StatusText";
import { ArrowUpDown, ChevronFirst, ChevronLast, ChevronLeft, ChevronRight } from "lucide-react";

type Summary = {
  totalLoaned: number; totalReceived: number; realizedProfit: number; totalOpen: number;
  openPrincipal: number; openInterest: number; loansCount: number; settledLoansCount: number;
};
type History = {
  rows: Array<{ loanId: string; startDate: string; principal: number; received: number; open: number; status: string; returnAmount: number; returnPercent: number; returnBasis: "REALIZADO" | "PREVISTO"; realizedProfit: number; remainingProfit: number; installmentsCount: number; paidInstallmentsCount: number; remainingInstallmentsCount: number; installmentMinAmount: number; installmentMaxAmount: number }>;
  pagination: { page: number; pageSize: number; totalItems: number; totalPages: number };
};
type Result<T> = { clientId: string; data?: T; error?: string; loading: boolean };
const money = (value: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);
const statuses: Record<string, string> = { PENDENTE: "Pendente", EM_DIA: "Em dia", ATRASADO: "Atrasado", QUITADO: "Quitado", PERDIDO: "Perdido" };
export type LoanStatusSort = "QUITADO" | "EM_DIA" | "ATRASADO";

function InstallmentProgress({ loan }: { loan: History["rows"][number] }) {
  const { installmentsCount: total, paidInstallmentsCount: paid, remainingInstallmentsCount: remaining } = loan;
  if (total <= 0) return <span className="text-xs text-slate-500">Sem parcelas</span>;

  const percent = (paid / total) * 100;
  const fixedAmount = Math.abs(loan.installmentMaxAmount - loan.installmentMinAmount) <= 0.01;
  const paidText = paid === 1 ? "1 paga" : `${paid} pagas`;
  const remainingText = remaining === 1 ? "1 restante" : `${remaining} restantes`;

  return (
    <div className="space-y-0.5 text-right tabular-nums">
      <div className="font-semibold">
        {fixedAmount ? `${total}× de ${money(loan.installmentMaxAmount)}` : `${total} parcelas`}
      </div>
      {!fixedAmount && (
        <div className="text-[11px] text-slate-500">{money(loan.installmentMinAmount)} a {money(loan.installmentMaxAmount)}</div>
      )}
      <div className="ml-auto flex w-32 max-w-full items-center gap-1.5">
        <div role="progressbar" aria-label="Parcelas pagas" aria-valuemin={0} aria-valuemax={total}
          aria-valuenow={paid} aria-valuetext={`${paid} de ${total} parcelas pagas`}
          className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-400/30">
          <div className="h-full rounded-full bg-emerald-700" style={{ width: `${percent}%` }} />
        </div>
        <span className="w-9 text-[11px] font-semibold text-slate-700">{Math.round(percent)}%</span>
      </div>
      <div className="text-[11px] leading-tight text-slate-600">
        {paid === total ? "Todas pagas" : loan.status === "PERDIDO" ? paidText : `${paidText} · ${remainingText}`}
      </div>
    </div>
  );
}

async function read<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal, cache: "no-store" });
  const body = await response.json();
  if (!response.ok) throw new Error(body.message || "Não foi possível carregar os dados financeiros.");
  return body;
}

// Shared by the desktop table and mobile card: one set of requests per expansion.
export function useClientFinancials(clientId: string | null, page: number, pageSize: number, sortStatus: LoanStatusSort | null) {
  const [summary, setSummary] = useState<Result<Summary>>({ clientId: "", loading: false });
  const [history, setHistory] = useState<Result<History & { sortStatus: LoanStatusSort | null }>>({ clientId: "", loading: false });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!clientId) return;
    const controller = new AbortController();
    setSummary({ clientId, loading: true });
    read<{ data: Summary }>(`/api/tables/debtors/${encodeURIComponent(clientId)}/financial-summary`, controller.signal)
      .then((body) => { if (!controller.signal.aborted) setSummary({ clientId, data: body.data, loading: false }); })
      .catch((error) => { if (!controller.signal.aborted) setSummary({ clientId, error: error.message, loading: false }); });
    return () => controller.abort();
  }, [clientId, attempt]);
  useEffect(() => {
    if (!clientId) return;
    const controller = new AbortController();
    setHistory((current) => ({ clientId, data: current.clientId === clientId ? current.data : undefined, loading: true }));
    read<History>(`/api/tables/debtors/${encodeURIComponent(clientId)}/loans?page=${page}&pageSize=${pageSize}${sortStatus ? `&sortStatus=${sortStatus}` : ""}`, controller.signal)
      .then((data) => { if (!controller.signal.aborted) setHistory({ clientId, data: { ...data, sortStatus }, loading: false }); })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setHistory((current) => ({ ...current, error: error.message, loading: false }));
        }
      });
    return () => controller.abort();
  }, [clientId, page, pageSize, sortStatus, attempt]);
  return {
    summary: summary.clientId === clientId ? summary : { clientId: clientId || "", loading: true },
    history: history.clientId === clientId ? history : { clientId: clientId || "", loading: true },
    retry: () => setAttempt((value) => value + 1),
  };
}

export function ClientFinancialPanel({ financials, page, pageSize, onSortStatusChange, onPageChange, onPageSizeChange }: {
  financials: ReturnType<typeof useClientFinancials>; page: number; pageSize: number;
  onSortStatusChange: () => void;
  onPageChange: (page: number) => void; onPageSizeChange: (size: number) => void;
}) {
  const { summary, history, retry } = financials;
  const values = summary.data;
  const pagination = history.data?.pagination;
  const sortStatus = history.data?.sortStatus;
  const buttonClass = "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-700 text-slate-400 hover:bg-slate-800 disabled:opacity-40";
  return (
    <div data-client-details className="w-full min-w-0 max-w-full cursor-auto space-y-3 overflow-hidden px-3 pb-3 pt-1 sm:px-4 sm:pb-4" aria-label="Resumo financeiro e histórico do cliente">
      {summary.loading ? <p role="status" className="text-sm text-slate-400">Carregando resumo financeiro...</p> : null}
      {summary.error ? <p role="alert" className="text-sm text-red-400">{summary.error} <button onClick={retry} className="underline">Tentar novamente</button></p> : null}
      {values ? (
        <dl className="grid grid-cols-2 gap-y-4 py-3 md:grid-cols-4" aria-label="Resumo financeiro">
          {([
            ["Total emprestado", values.totalLoaned, values.loansCount === 1 ? "1 empréstimo" : `${values.loansCount} empréstimos`, "text-slate-900"],
            ["Total recebido", values.totalReceived, values.settledLoansCount === 1 ? "1 quitado" : `${values.settledLoansCount} quitados`, "text-emerald-500"],
            ["Lucro realizado", values.realizedProfit, `${money(values.openInterest)} a realizar`, values.realizedProfit < 0 ? "text-red-400" : "text-emerald-500"],
            ["Capital em aberto", values.openPrincipal, `${money(values.totalReceived - values.realizedProfit)} recuperados`, "text-slate-900"],
          ] as const).map(([label, value, detail, color]) => (
            <div key={label} className="min-w-0 border-[var(--reading-line)] max-md:odd:pr-2 max-md:even:border-l max-md:even:pl-3 md:px-3 md:first:pl-0 md:last:pr-0 md:[&+div]:border-l xl:px-5">
              <dt className="text-xs text-slate-600">{label}</dt>
              <dd className="mt-1 break-words tabular-nums">
                <span className={`block text-base font-bold ${color}`}>{money(value)}</span>
                <span className="mt-1 block text-xs text-slate-600">{detail}</span>
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-slate-300">Histórico de empréstimos</h3>
        {(pagination?.totalItems ?? values?.loansCount ?? 0) > 5 ? <label className="flex items-center gap-2 text-xs text-slate-400">Por página
          <select value={pageSize} onChange={(event) => onPageSizeChange(Number(event.target.value))}
            className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-sm text-slate-300">
            <option value={5}>5</option><option value={10}>10</option>
          </select>
        </label> : null}
      </div>
      {history.loading && !history.data ? <p role="status" className="py-4 text-sm text-slate-400">Carregando empréstimos...</p> : null}
      {history.error ? <p role="alert" className="text-sm text-red-400">{history.error} <button onClick={retry} className="underline">Tentar novamente</button></p> : null}
      {history.data ? <>
        {history.data.rows.length === 0 ? <p className="py-4 text-sm text-slate-400">Este cliente ainda não possui empréstimos.</p> : (<>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full whitespace-nowrap text-left text-xs text-slate-300" aria-busy={history.loading}>
              <caption className="sr-only">Empréstimos do cliente{sortStatus ? `, ordenados por status: ${statuses[sortStatus]} primeiro` : ", do mais recente para o mais antigo"}</caption>
              <thead className="text-slate-400"><tr>
                <th className="px-2 py-2 font-medium">Data do empréstimo</th>
                <th className="px-2 py-2 text-right font-medium">Valor emprestado</th>
                <th className="px-2 py-2 text-right font-medium">Parcelas</th>
                <th className="px-2 py-2 text-right font-medium">Retorno</th>
                <th className="px-2 py-2 text-right font-medium">Total recebido</th>
                <th className="px-2 py-2 text-right font-medium">Saldo em aberto</th>
                <th className="p-0 font-medium" scope="col" aria-sort={sortStatus ? "other" : "none"}>
                  <button type="button" onClick={onSortStatusChange}
                    className="group flex w-full cursor-pointer items-center gap-1 px-2 py-2 text-left transition-colors hover:text-blue-500 focus-visible:outline-none">
                    <span className="underline-offset-2 group-focus-visible:underline">Status</span>
                    <ArrowUpDown aria-hidden="true" className={`h-3 w-3 shrink-0 ${sortStatus ? "text-blue-500" : "opacity-60 group-hover:opacity-100"}`} />
                  </button>
                </th>
              </tr></thead>
              <tbody className="divide-y divide-slate-800/50">{history.data.rows.map((loan) => <tr key={loan.loanId}>
                <td className="px-2 py-2">{loan.startDate.split("-").reverse().join("/")}</td>
                <td className="px-2 py-2 text-right tabular-nums">{money(loan.principal)}</td>
                <td className="px-2 py-2 text-right tabular-nums">
                  <InstallmentProgress loan={loan} />
                </td>
                <td className="px-2 py-2 text-right tabular-nums">
                  <div className="font-semibold text-emerald-500">{loan.returnPercent.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%</div>
                  <div className="text-[10px] text-slate-400">{money(loan.returnAmount)} · {loan.returnBasis === "REALIZADO" ? "realizado" : "lucro total"}</div>
                  {loan.returnBasis === "PREVISTO" ? <div className="text-[10px] text-slate-500">
                    {money(loan.realizedProfit)} realizado · {money(loan.remainingProfit)} a receber
                  </div> : null}
                </td>
                <td className="px-2 py-2 text-right tabular-nums text-emerald-500">{money(loan.received)}</td>
                <td className={`px-2 py-2 text-right tabular-nums ${loan.status === "ATRASADO" ? "text-red-400" : ""}`}>{money(loan.open)}</td>
                <td className="px-2 py-2"><StatusText label={statuses[loan.status] || loan.status} /></td>
              </tr>)}</tbody>
            </table>
          </div>
          <div className="grid gap-2 md:hidden">
            {history.data.rows.map((loan) => (
              <article key={loan.loanId} className="min-w-0 border-b border-slate-200 py-3">
                <div className="flex min-w-0 items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Data do empréstimo</div>
                    <div className="mt-1 text-sm font-semibold text-slate-700">{loan.startDate.split("-").reverse().join("/")}</div>
                  </div>
                  <StatusText label={statuses[loan.status] || loan.status} />
                </div>

                <dl className="mt-3 grid min-w-0 grid-cols-2 gap-x-3 gap-y-3 border-t border-slate-200 pt-3">
                  <div className="min-w-0">
                    <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Valor emprestado</dt>
                    <dd className="mt-1 break-words text-sm font-semibold tabular-nums text-slate-700">{money(loan.principal)}</dd>
                  </div>
                  <div className="min-w-0 text-right">
                    <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Parcelas</dt>
                    <dd className="mt-1 break-words text-sm text-slate-700">
                      <InstallmentProgress loan={loan} />
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Retorno</dt>
                    <dd className="mt-1 text-sm font-semibold tabular-nums text-emerald-500">
                      {loan.returnPercent.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%
                    </dd>
                    <div className="mt-0.5 break-words text-[10px] text-slate-400">{money(loan.returnAmount)} · {loan.returnBasis === "REALIZADO" ? "realizado" : "lucro total"}</div>
                    {loan.returnBasis === "PREVISTO" ? (
                      <div className="mt-0.5 break-words text-[10px] text-slate-500">{money(loan.realizedProfit)} realizado · {money(loan.remainingProfit)} a receber</div>
                    ) : null}
                  </div>
                  <div className="min-w-0 text-right">
                    <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Total recebido</dt>
                    <dd className="mt-1 break-words text-sm font-semibold tabular-nums text-emerald-500">{money(loan.received)}</dd>
                  </div>
                  <div className="col-span-2 min-w-0 border-t border-slate-200 pt-3">
                    <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Saldo em aberto</dt>
                    <dd className={`mt-1 break-words text-sm font-semibold tabular-nums ${loan.status === "ATRASADO" ? "text-red-400" : "text-slate-700"}`}>{money(loan.open)}</dd>
                  </div>
                </dl>
              </article>
            ))}
          </div>
        </>)}
      </> : null}
      {pagination && pagination.totalPages > 1 ? <div className="flex flex-wrap items-center justify-end gap-2 text-xs text-slate-400">
        <nav aria-label="Paginação dos empréstimos" className="flex flex-wrap items-center gap-1">
          <button className={buttonClass} aria-label="Primeira página de empréstimos" disabled={history.loading || !pagination || pagination.page <= 1} onClick={() => onPageChange(1)}><ChevronFirst className="h-4 w-4" /></button>
          <button className={buttonClass} aria-label="Página anterior de empréstimos" disabled={history.loading || !pagination || pagination.page <= 1} onClick={() => onPageChange(Math.max(1, (pagination?.page ?? page) - 1))}><ChevronLeft className="h-4 w-4" /></button>
          <span className="px-1" aria-live="polite">Página {pagination?.page ?? page} de {pagination?.totalPages ?? "…"}</span>
          <button className={buttonClass} aria-label="Próxima página de empréstimos" disabled={history.loading || !pagination || pagination.page >= pagination.totalPages} onClick={() => onPageChange((pagination?.page ?? page) + 1)}><ChevronRight className="h-4 w-4" /></button>
          <button className={buttonClass} aria-label="Última página de empréstimos" disabled={history.loading || !pagination || pagination.page >= pagination.totalPages} onClick={() => onPageChange(pagination?.totalPages ?? 1)}><ChevronLast className="h-4 w-4" /></button>
        </nav>
      </div> : null}
    </div>
  );
}
