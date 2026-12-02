export type WriteOffInstallment = {
  id: number;
  installmentNumber: number;
  amount: number;
  principalAmount: number | null;
  interestAmount: number | null;
  paidAmount: number;
};

export type ReactivationInstallment = {
  id: number;
  status: string;
  dueDate: Date;
};

export function planLoanReactivation(installments: ReactivationInstallment[], today: string) {
  const overdueIds: number[] = [];
  const pendingIds: number[] = [];
  let hasOverdue = false;

  for (const installment of installments) {
    if (installment.status === "PAGO") continue;
    const overdue = installment.dueDate.toISOString().slice(0, 10) < today;
    if (installment.status === "PERDIDA") {
      (overdue ? overdueIds : pendingIds).push(installment.id);
    }
    if (overdue || installment.status === "ATRASADO") hasOverdue = true;
  }

  return { overdueIds, pendingIds, hasOverdue };
}

function cents(value: number): number {
  return Math.round(Math.max(Number.isFinite(value) ? value : 0, 0) * 100);
}

export function computeWriteOffAmounts(
  principalAmount: number,
  installmentsCount: number,
  installments: WriteOffInstallment[],
) {
  const principalCents = cents(principalAmount);
  const count = Math.max(1, Math.trunc(installmentsCount || installments.length));
  const basePrincipal = Math.floor(principalCents / count);
  const lastPrincipal = principalCents - basePrincipal * (count - 1);
  let receivableCents = 0;
  let lostPrincipalCents = 0;
  const installmentIds: number[] = [];

  for (const installment of installments) {
    const amountCents = cents(installment.amount);
    const paidCents = Math.min(cents(installment.paidAmount), amountCents);
    const openCents = amountCents - paidCents;
    if (openCents <= 0) continue;

    const index = Math.min(Math.max(Math.trunc(installment.installmentNumber || 1), 1), count);
    const plannedPrincipal = index === count ? lastPrincipal : basePrincipal;
    const rawPrincipal = installment.principalAmount !== null
      ? cents(installment.principalAmount)
      : installment.interestAmount !== null
        ? Math.max(amountCents - cents(installment.interestAmount), 0)
        : plannedPrincipal;
    const rawInterest = installment.interestAmount !== null
      ? cents(installment.interestAmount)
      : Math.max(amountCents - rawPrincipal, 0);
    const splitTotal = rawPrincipal + rawInterest;
    const duePrincipal = splitTotal > 0
      ? Math.min(Math.round(amountCents * rawPrincipal / splitTotal), amountCents)
      : amountCents;
    const paidPrincipal = amountCents > 0 ? Math.round(duePrincipal * paidCents / amountCents) : 0;

    receivableCents += openCents;
    lostPrincipalCents += Math.max(duePrincipal - paidPrincipal, 0);
    installmentIds.push(installment.id);
  }

  return {
    installmentIds,
    principal: lostPrincipalCents / 100,
    receivable: receivableCents / 100,
  };
}
