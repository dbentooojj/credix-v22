export type DashboardTransactionType = "revenue" | "expense" | "adjustment" | "loan" | "repayment";

export type DashboardTransactionImpact = {
  isAdjustment: boolean;
  affectsRevenue: boolean;
  affectsProfit: boolean;
  affectsBalance: boolean;
};

export type DashboardTransaction = {
  type: DashboardTransactionType;
  amountSigned: number;
};

export type DashboardLedgerTransaction = DashboardTransaction & {
  monthKey: string;
};

export type DashboardLedgerAccumulator = {
  cashBalance: number;
  cashAdjustmentNet: number;
  cashAdded: number;
  cashWithdrawn: number;
  totalReceived: number;
  receivedThisMonth: number;
  profitTotal: number;
  profitThisMonth: number;
};

export type DashboardMetricsBase = {
  cashBalanceBase: number;
  receivedThisMonth: number;
  profitThisMonth: number;
  profitTotal: number;
  roiRate: number;
  totalOverdue: number;
  totalLoaned: number;
};

export type DashboardMetricsWithAdjustments = DashboardMetricsBase & {
  cashAdjustmentNet: number;
  cashBalance: number;
};

export type PortfolioRates = {
  roiRate: number;
  delinquencyRate: number;
};

export type OwnerReturn = {
  ownerGain: number;
  ownerRoiRate: number;
};

const DASHBOARD_TRANSACTION_IMPACT_MAP: Record<DashboardTransactionType, DashboardTransactionImpact> = {
  revenue: {
    isAdjustment: false,
    affectsRevenue: true,
    affectsProfit: true,
    affectsBalance: true,
  },
  expense: {
    isAdjustment: false,
    affectsRevenue: false,
    affectsProfit: true,
    affectsBalance: true,
  },
  adjustment: {
    isAdjustment: true,
    affectsRevenue: false,
    affectsProfit: false,
    affectsBalance: true,
  },
  loan: {
    isAdjustment: false,
    affectsRevenue: false,
    affectsProfit: false,
    affectsBalance: true,
  },
  repayment: {
    isAdjustment: false,
    affectsRevenue: true,
    affectsProfit: false,
    affectsBalance: true,
  },
};

export function getDashboardTransactionImpact(type: DashboardTransactionType): DashboardTransactionImpact {
  return DASHBOARD_TRANSACTION_IMPACT_MAP[type];
}

export function computeOutstandingAmount(installmentAmount: number, paidAmount: number): number {
  if (!Number.isFinite(installmentAmount) || installmentAmount <= 0) return 0;
  if (!Number.isFinite(paidAmount) || paidAmount <= 0) return installmentAmount;
  return Math.max(installmentAmount - paidAmount, 0);
}

export function computePaidAmountAtReference(
  payments: Array<{ amount: number; paymentDateIso: string }>,
  asOfIso: string,
): number {
  const paidCents = payments.reduce((sum, payment) => {
    if (payment.paymentDateIso > asOfIso || !Number.isFinite(payment.amount) || payment.amount <= 0) return sum;
    return sum + Math.round(payment.amount * 100);
  }, 0);
  return paidCents / 100;
}

export function computeCapitalAtRisk(
  installments: Array<{ loanId: number; principalOutstanding: number; isOverdue: boolean }>,
): number {
  const overdueLoanIds = new Set<number>();
  const principalOutstandingByLoan = new Map<number, number>();

  installments.forEach(({ loanId, principalOutstanding, isOverdue }) => {
    if (isOverdue) overdueLoanIds.add(loanId);
    if (!Number.isFinite(principalOutstanding) || principalOutstanding <= 0) return;
    principalOutstandingByLoan.set(
      loanId,
      (principalOutstandingByLoan.get(loanId) ?? 0) + principalOutstanding,
    );
  });

  return [...overdueLoanIds].reduce(
    (sum, loanId) => sum + (principalOutstandingByLoan.get(loanId) ?? 0),
    0,
  );
}

export function computePortfolioRates(input: {
  realizedProfit: number;
  totalOriginated: number;
  overdueOutstanding: number;
  totalOutstanding: number;
}): PortfolioRates {
  const realizedProfit = Number.isFinite(input.realizedProfit) ? input.realizedProfit : 0;
  const totalOriginated = Number.isFinite(input.totalOriginated) ? input.totalOriginated : 0;
  const overdueOutstanding = Number.isFinite(input.overdueOutstanding) ? input.overdueOutstanding : 0;
  const totalOutstanding = Number.isFinite(input.totalOutstanding) ? input.totalOutstanding : 0;

  return {
    roiRate: totalOriginated > 0 ? (realizedProfit / totalOriginated) * 100 : 0,
    delinquencyRate: totalOutstanding > 0
      ? (Math.max(overdueOutstanding, 0) / totalOutstanding) * 100
      : 0,
  };
}

export function computeOwnerReturn(input: {
  cashBalance: number;
  capitalExposed: number;
  cashAdded: number;
  cashWithdrawn: number;
}): OwnerReturn {
  const cashBalance = Number.isFinite(input.cashBalance) ? input.cashBalance : 0;
  const capitalExposed = Number.isFinite(input.capitalExposed) ? input.capitalExposed : 0;
  const cashAdded = Number.isFinite(input.cashAdded) ? Math.max(input.cashAdded, 0) : 0;
  const cashWithdrawn = Number.isFinite(input.cashWithdrawn) ? Math.max(input.cashWithdrawn, 0) : 0;
  const ownerGain = cashBalance + capitalExposed + cashWithdrawn - cashAdded;

  return {
    ownerGain,
    ownerRoiRate: cashAdded > 0 ? (ownerGain / cashAdded) * 100 : 0,
  };
}

export function createDashboardLedgerAccumulator(): DashboardLedgerAccumulator {
  return {
    cashBalance: 0,
    cashAdjustmentNet: 0,
    cashAdded: 0,
    cashWithdrawn: 0,
    totalReceived: 0,
    receivedThisMonth: 0,
    profitTotal: 0,
    profitThisMonth: 0,
  };
}

export function applyDashboardLedgerTransaction(
  accumulator: DashboardLedgerAccumulator,
  transaction: DashboardLedgerTransaction,
  currentMonthKey: string,
): DashboardLedgerAccumulator {
  if (!Number.isFinite(transaction.amountSigned)) {
    return accumulator;
  }

  const impact = getDashboardTransactionImpact(transaction.type);

  if (impact.affectsBalance) {
    accumulator.cashBalance += transaction.amountSigned;
  }

  if (impact.isAdjustment) {
    accumulator.cashAdjustmentNet += transaction.amountSigned;
    if (transaction.amountSigned > 0) {
      accumulator.cashAdded += transaction.amountSigned;
    } else {
      accumulator.cashWithdrawn -= transaction.amountSigned;
    }
  }

  if (impact.affectsRevenue) {
    accumulator.totalReceived += transaction.amountSigned;
    if (transaction.monthKey === currentMonthKey) {
      accumulator.receivedThisMonth += transaction.amountSigned;
    }
  }

  if (impact.affectsProfit) {
    accumulator.profitTotal += transaction.amountSigned;
    if (transaction.monthKey === currentMonthKey) {
      accumulator.profitThisMonth += transaction.amountSigned;
    }
  }

  return accumulator;
}

export function applyDashboardAdjustments(
  baseMetrics: DashboardMetricsBase,
  transactions: DashboardTransaction[],
): DashboardMetricsWithAdjustments {
  let cashAdjustmentNet = 0;
  let balanceDelta = 0;

  transactions.forEach((transaction) => {
    const { isAdjustment, affectsBalance } = getDashboardTransactionImpact(transaction.type);
    if (!Number.isFinite(transaction.amountSigned)) return;

    if (isAdjustment) {
      cashAdjustmentNet += transaction.amountSigned;
      if (affectsBalance) {
        balanceDelta += transaction.amountSigned;
      }
    }
  });

  return {
    ...baseMetrics,
    cashAdjustmentNet,
    cashBalance: baseMetrics.cashBalanceBase + balanceDelta,
  };
}
