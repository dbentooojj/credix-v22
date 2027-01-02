import { sessionFetch } from "../../../../utils/sessionFetch";
import { useEffect, useState } from "react";
import { InstallmentProgress, type LoanHistoryRow } from "../../../components/InstallmentProgress";
import { readJsonOrThrow } from "../../../../utils/apiClient";
import styles from "./LoanFinancialDetails.module.css";

// The table and mobile card share one request for the expanded contract.
export function useLoanFinancialDetails(loanId: string | null) {
  const [result, setResult] = useState<{ id: string; row?: LoanHistoryRow; error?: string }>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setResult(undefined);
    if (!loanId) return;
    const controller = new AbortController();
    async function load(id: string) {
      try {
        const response = await sessionFetch(`/api/tables/loans/${encodeURIComponent(id)}/financial-summary`, {
          cache: "no-store", signal: controller.signal,
        });
        const { data } = await readJsonOrThrow<{ data: LoanHistoryRow }>(response, "Não foi possível carregar o empréstimo.");
        if (String(data?.loanId) !== id) throw new Error("Resumo do empréstimo indisponível.");
        if (!controller.signal.aborted) setResult({ id, row: data });
      } catch (error) {
        if (!controller.signal.aborted) setResult({ id, error: error instanceof Error ? error.message : "Erro ao carregar resumo." });
      }
    }
    void load(loanId);
    return () => controller.abort();
  }, [loanId, attempt]);

  return {
    result: result?.id === loanId ? result : undefined,
    retry: () => setAttempt(value => value + 1),
  };
}

const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const percentage = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function Summary({ loan }: { loan: LoanHistoryRow }) {
  const paid = loan.paidInstallmentsCount;
  const remaining = loan.remainingInstallmentsCount;
  const loss = loan.returnAmount < 0;
  return (
    <dl className={styles.metrics} aria-label="Resumo financeiro do empréstimo">
      <div>
        <dt>Parcelas</dt>
        <dd><InstallmentProgress loan={loan} summary /></dd>
      </div>
      <div>
        <dt>{loan.returnBasis === "PREVISTO" ? "Retorno previsto" : "Retorno realizado"}</dt>
        <dd className={loss ? "text-red-400" : "text-emerald-500"}>{percentage.format(loan.returnPercent)}%</dd>
        <dd>{currency.format(Math.abs(loan.returnAmount))} de {loss ? "prejuízo" : "lucro"}</dd>
      </div>
      <div>
        <dt>Total recebido</dt>
        <dd className="text-emerald-500">{currency.format(loan.received)}</dd>
        <dd>{paid === 1 ? "1 parcela paga" : `${paid} parcelas pagas`}</dd>
      </div>
      <div>
        <dt>Saldo em aberto</dt>
        <dd className={loan.status === "ATRASADO" ? "text-red-400" : ""}>{currency.format(loan.open)}</dd>
        <dd>{loan.status === "PERDIDO" ? "Baixado por perda" : remaining === 1 ? "1 parcela restante" : `${remaining} parcelas restantes`}</dd>
      </div>
    </dl>
  );
}

export function LoanFinancialDetails({ details }: {
  details: ReturnType<typeof useLoanFinancialDetails>;
}) {
  const { result, retry } = details;
  return (
    <div data-loan-details className={`${styles.summary} min-w-0 cursor-auto border-t border-slate-200`}>
      {result?.row ? <Summary loan={result.row} />
        : result?.error ? (
          <p role="alert" className="py-3 text-sm text-red-400">
            {result.error} <button type="button" onClick={retry} className="underline">Tentar novamente</button>
          </p>
        ) : <p role="status" className="py-3 text-sm text-slate-400">Carregando resumo…</p>}
    </div>
  );
}
