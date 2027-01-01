export type LoanHistoryRow = {
  loanId: string;
  startDate: string;
  principal: number;
  received: number;
  open: number;
  status: string;
  returnAmount: number;
  returnPercent: number;
  returnBasis: "REALIZADO" | "PREVISTO";
  realizedProfit: number;
  remainingProfit: number;
  installmentsCount: number;
  paidInstallmentsCount: number;
  remainingInstallmentsCount: number;
  installmentMinAmount: number;
  installmentMaxAmount: number;
};

const money = (value: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);

export function InstallmentProgress({ loan, summary = false }: { loan: LoanHistoryRow; summary?: boolean }) {
  const { installmentsCount: total, paidInstallmentsCount: paid, remainingInstallmentsCount: remaining } = loan;
  if (total <= 0) return <span className="text-xs text-slate-500">Sem parcelas</span>;

  const percent = (paid / total) * 100;
  const fixedAmount = Math.abs(loan.installmentMaxAmount - loan.installmentMinAmount) <= 0.01;
  const paidText = paid === 1 ? "1 paga" : `${paid} pagas`;
  const remainingText = remaining === 1 ? "1 restante" : `${remaining} restantes`;

  return (
    <div className={summary ? "tabular-nums" : "space-y-0.5 text-right tabular-nums"}>
      <div className="font-semibold">
        {fixedAmount ? `${total}× de ${money(loan.installmentMaxAmount)}` : `${total} parcelas`}
      </div>
      {!fixedAmount && (
        <div className="text-[11px] text-slate-500">{money(loan.installmentMinAmount)} a {money(loan.installmentMaxAmount)}</div>
      )}
      <div className={summary ? "mt-1 flex max-w-40 items-center gap-2" : "ml-auto flex w-32 max-w-full items-center gap-1.5"}>
        <div role="progressbar" aria-label="Parcelas pagas" aria-valuemin={0} aria-valuemax={total}
          aria-valuenow={paid} aria-valuetext={`${paid} de ${total} parcelas pagas`}
          className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-400/30">
          <div className="h-full rounded-full bg-emerald-700" style={{ width: `${percent}%` }} />
        </div>
        <span className={summary ? "text-xs font-medium text-slate-700" : "w-9 text-[11px] font-semibold text-slate-700"}>{Math.round(percent)}%</span>
      </div>
      {!summary && <div className="text-[11px] leading-tight text-slate-600">
        {paid === total ? "Todas pagas" : loan.status === "PERDIDO" ? paidText : `${paidText} · ${remainingText}`}
      </div>}
    </div>
  );
}
