type Amount = number | string | null | undefined;

type MetricInstallment = {
  amount: Amount;
  outstanding: Amount;
  paid: Amount;
  principal: Amount;
  interest: Amount;
  lateFee: Amount;
  number: Amount;
  overdue: boolean;
};

function cents(value: Amount) {
  return Math.max(0, Math.round((Number(value) || 0) * 100));
}

// Contratos antigos podem não ter a composição de cada parcela.
function installmentShare(total: number, count: number, index: number) {
  return Math.floor(total / count) + (index === count ? total % count : 0);
}

export function getLoanMetrics(
  principal: number,
  total: number,
  installmentsCount: number,
  installments: MetricInstallment[],
) {
  const count = Math.max(1, Math.trunc(installmentsCount || installments.length));
  const principalCents = cents(principal);
  const interestCents = Math.max(0, cents(total) - principalCents);
  let capital = 0;
  let balance = 0;
  let overdue = 0;

  for (const item of installments) {
    const amount = cents(item.amount);
    const open = item.outstanding == null ? Math.max(0, amount - cents(item.paid)) : cents(item.outstanding);
    if (!open) continue;
    balance += open;
    if (item.overdue) overdue += open;

    const index = Math.min(count, Math.max(1, Number(item.number) || 1));
    const principalPart = item.principal != null ? cents(item.principal)
      : item.interest != null ? Math.max(0, amount - cents(item.interest))
      : installmentShare(principalCents, count, index);
    const interestPart = item.interest != null ? cents(item.interest)
      : item.principal != null ? Math.max(0, amount - principalPart)
      : installmentShare(interestCents, count, index);

    // A Carteira arredonda a parte já recebida antes de subtraí-la do principal.
    const split = principalPart + interestPart;
    const duePrincipal = Math.abs(split - amount) <= 1 ? principalPart
      : split ? Math.round(amount * principalPart / split) : amount;
    const base = amount - cents(item.lateFee);
    const paid = Math.max(0, amount - open);
    const paidPrincipal = base > 0 ? Math.min(paid, Math.round(duePrincipal * paid / base)) : 0;
    capital += Math.max(0, duePrincipal - paidPrincipal);
  }

  return { active: balance > 0 ? 1 : 0, capital, balance, overdue };
}

export type LoanMetric = keyof ReturnType<typeof getLoanMetrics>;
