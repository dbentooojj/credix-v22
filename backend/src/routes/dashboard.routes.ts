import {
  FinanceTransactionStatus,
  FinanceTransactionType,
  LoanStatus,
  PaymentMethod,
  Prisma,
} from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { env } from "../config/env";
import {
  addDays,
  dateToIso,
  dateToMonthKey,
  getIsoTodayInTimeZone,
  normalizeTimeZone,
} from "../lib/date-time";
import {
  applyDashboardLedgerTransaction,
  computeCapitalAtRisk,
  computeOwnerReturn,
  computePaidAmountAtReference,
  computePortfolioRates,
  computeOutstandingAmount,
  createDashboardLedgerAccumulator,
  getDashboardTransactionImpact,
  type DashboardTransactionType,
} from "../lib/dashboard-metrics-rules";
import {
  CASH_ADJUSTMENT_CATEGORY,
  INSTALLMENT_PAYMENT_CATEGORY,
  LOAN_DISBURSEMENT_CATEGORY,
  buildInstallmentIncomeDescription,
  parseInstallmentIncomeDescription,
} from "../lib/installment-income-transaction";
import { toSafeNumber } from "../lib/numbers";
import { requireAuthApi } from "../middleware/auth";
import { prisma } from "../lib/prisma";
import { buildPortfolioCapitalEvolution, type PortfolioCapitalMovement } from "../lib/portfolio-capital-evolution";
import { cashAdjustmentCreateSchema } from "../schemas/cash-adjustment.schemas";
import { assertAvailableBalance, INTERNAL_TRANSFER_CATEGORY, lockFinancialOwner, requireActiveAccount, TRANSFER_REVERSAL_CATEGORY } from "../lib/financial-accounts";

const router = Router();

const dashboardQuerySchema = z.object({
  period: z.enum(["3m", "6m", "12m"]).optional(),
  metric: z.enum(["recebido", "emprestado", "lucro"]).optional(),
  tz: z.string().optional(),
  recentMovementsPage: z.coerce.number().int().positive().optional(),
  recentMovementsPageSize: z.coerce.number().int().min(1).max(20).optional(),
});

type InstallmentDerivedStatus = "PAGA" | "ATRASADA" | "VENCE_HOJE" | "EM_DIA";
type KpiInsightTone = "positive" | "negative" | "neutral";
type KpiInsight = { text: string; tone: KpiInsightTone };

type InstallmentWithRefs = {
  id: number;
  loanId: number;
  clientId: number;
  installmentNumber: number;
  dueDate: Date;
  paymentMethod: PaymentMethod | null;
  amount: Prisma.Decimal;
  lateFeeAmount: Prisma.Decimal;
  principalAmount: Prisma.Decimal | null;
  interestAmount: Prisma.Decimal | null;
  client: {
    id: number;
    name: string;
    phone: string;
  };
  loan: {
    id: number;
    status: LoanStatus;
    installmentsCount: number;
    principalAmount: Prisma.Decimal;
    totalAmount: Prisma.Decimal;
    paymentMethod: PaymentMethod;
    startDate: Date;
    writtenOffAt: Date | null;
  };
};

type InstallmentPaymentSplit = {
  principalAmount: number;
  interestAmount: number;
};

function monthLabel(monthKey: string): string {
  const [year, month] = monthKey.split("-");
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, 1));
  return new Intl.DateTimeFormat("pt-BR", { month: "short", year: "numeric", timeZone: "UTC" }).format(date);
}

function buildMonthSeries(currentMonthKey: string, count: number, direction: "past" | "future" = "past"): string[] {
  const [year, month] = currentMonthKey.split("-").map(Number);
  const firstMonth = direction === "future" ? month - 1 : month - count;
  return Array.from({ length: count }, (_, index) =>
    dateToMonthKey(new Date(Date.UTC(year, firstMonth + index, 1))),
  );
}

function getPreviousMonthKey(monthKey: string): string {
  const [year, month] = monthKey.split("-").map(Number);
  const cursor = new Date(Date.UTC(year, month - 2, 1));
  return dateToMonthKey(cursor);
}

function getMonthEndIso(monthKey: string): string {
  const [year, month] = monthKey.split("-").map(Number);
  const monthEnd = new Date(Date.UTC(year, month, 0));
  return dateToIso(monthEnd);
}

function formatCurrencyPtBr(value: number): string {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

function formatPercentPtBr(value: number): string {
  return Math.abs(value).toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function splitAmount(total: number, parts: number): number[] {
  const safeParts = Math.max(1, Math.trunc(parts || 0));
  const cents = Math.round(round2(total) * 100);
  const base = Math.floor(cents / safeParts);
  const remainder = cents - (base * safeParts);

  return Array.from({ length: safeParts }, (_item, index) => {
    const current = base + (index === safeParts - 1 ? remainder : 0);
    return round2(current / 100);
  });
}

function parseDateOnly(value: string): Date {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

function isFinanceStorageUnavailableError(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2021" || error.code === "P2022") {
      return true;
    }
  }

  return (
    error instanceof Prisma.PrismaClientInitializationError
    || error instanceof Prisma.PrismaClientRustPanicError
  );
}

async function readCompletedFinanceTransactions(ownerUserId: number) {
  try {
    const rows = await prisma.financeTransaction.findMany({
      where: {
        ownerUserId,
        status: FinanceTransactionStatus.COMPLETED,
      },
      select: {
        id: true,
        type: true,
        amount: true,
        date: true,
        category: true,
        description: true,
        reversalOfId: true,
      },
      orderBy: [{ date: "asc" }, { id: "asc" }],
    });
    const reversedIds = new Set(rows.map((row) => row.reversalOfId).filter((id): id is number => id !== null));
    return rows.filter((row) => row.reversalOfId === null && !reversedIds.has(row.id));
  } catch (error) {
    if (isFinanceStorageUnavailableError(error)) {
      return [];
    }

    throw error;
  }
}

async function readOpenFinanceTransactions(ownerUserId: number) {
  try {
    return await prisma.financeTransaction.findMany({
      where: {
        ownerUserId,
        status: {
          in: [FinanceTransactionStatus.SCHEDULED, FinanceTransactionStatus.PENDING],
        },
      },
      select: {
        id: true,
        type: true,
        amount: true,
        date: true,
        category: true,
        description: true,
        status: true,
      },
      orderBy: [{ date: "asc" }, { id: "asc" }],
    });
  } catch (error) {
    if (isFinanceStorageUnavailableError(error)) {
      return [];
    }

    throw error;
  }
}

function formatDateDayMonthPtBr(value: Date): string {
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    timeZone: "UTC",
  }).format(value);
}

function getFinanceMovementMeta(transaction: {
  type: FinanceTransactionType;
  category: string;
}): {
  direction: "in" | "out";
  typeLabel: string;
  moduleLabel: string;
  href: string;
} {
  if (transaction.category === LOAN_DISBURSEMENT_CATEGORY) {
    return {
      direction: "out",
      typeLabel: "Desembolso",
      moduleLabel: "Emprestimos",
      href: "/admin/loans.html",
    };
  }

  if (transaction.category === CASH_ADJUSTMENT_CATEGORY) {
    return {
      direction: transaction.type === FinanceTransactionType.INCOME ? "in" : "out",
      typeLabel: "Ajuste",
      moduleLabel: "Financeiro",
      href: "/admin/dashboard.html",
    };
  }

  return transaction.type === FinanceTransactionType.INCOME
    ? {
      direction: "in",
      typeLabel: "Entrada",
      moduleLabel: "Financeiro",
      href: "/admin/contas-a-receber.html",
    }
    : {
      direction: "out",
      typeLabel: "Saida",
      moduleLabel: "Financeiro",
      href: "/admin/contas-a-pagar.html",
    };
}

function getInstallmentStatus(
  dueDateIso: string,
  todayIso: string,
  paidAmount: number,
  installmentAmount: number,
): { status: InstallmentDerivedStatus; statusLabel: string; outstanding: number } {
  const epsilon = 0.009;
  const outstanding = computeOutstandingAmount(installmentAmount, paidAmount);
  const isPaid = outstanding <= epsilon;

  if (isPaid) {
    return { status: "PAGA", statusLabel: "Pago", outstanding: 0 };
  }

  if (dueDateIso < todayIso) {
    return { status: "ATRASADA", statusLabel: "Em atraso", outstanding };
  }

  if (dueDateIso === todayIso) {
    return { status: "VENCE_HOJE", statusLabel: "Vence hoje", outstanding };
  }

  return { status: "EM_DIA", statusLabel: "Em dia", outstanding };
}

function getRelativeDueLabel(dueDateIso: string, todayIso: string): string {
  const dueDate = new Date(`${dueDateIso}T00:00:00Z`);
  const today = new Date(`${todayIso}T00:00:00Z`);
  const diffDays = Math.round((dueDate.getTime() - today.getTime()) / (24 * 60 * 60 * 1000));

  if (diffDays < 0) {
    const abs = Math.abs(diffDays);
    return abs === 1 ? "ha 1 dia" : `ha ${abs} dias`;
  }

  if (diffDays === 0) return "hoje";
  if (diffDays === 1) return "em 1 dia";
  return `em ${diffDays} dias`;
}

function normalizeInstallmentSplit(
  totalAmount: number,
  split: InstallmentPaymentSplit,
): InstallmentPaymentSplit {
  const safeTotal = round2(Math.max(totalAmount, 0));
  if (safeTotal <= 0) {
    return { principalAmount: 0, interestAmount: 0 };
  }

  let principalAmount = round2(Math.max(split.principalAmount, 0));
  let interestAmount = round2(Math.max(split.interestAmount, 0));
  const splitTotal = round2(principalAmount + interestAmount);

  if (Math.abs(splitTotal - safeTotal) <= 0.01) {
    return { principalAmount, interestAmount };
  }

  if (splitTotal <= 0) {
    return { principalAmount: safeTotal, interestAmount: 0 };
  }

  principalAmount = round2((safeTotal * principalAmount) / splitTotal);
  interestAmount = round2(safeTotal - principalAmount);
  return { principalAmount, interestAmount };
}

function resolveInstallmentDueSplit(installment: InstallmentWithRefs): InstallmentPaymentSplit {
  const installmentAmount = toSafeNumber(installment.amount);

  if (installment.principalAmount !== null || installment.interestAmount !== null) {
    const principalAmount = installment.principalAmount !== null
      ? toSafeNumber(installment.principalAmount)
      : Math.max(installmentAmount - toSafeNumber(installment.interestAmount), 0);
    const interestAmount = installment.interestAmount !== null
      ? toSafeNumber(installment.interestAmount)
      : Math.max(installmentAmount - principalAmount, 0);

    return normalizeInstallmentSplit(installmentAmount, {
      principalAmount,
      interestAmount,
    });
  }

  const installmentsCount = Math.max(1, Math.trunc(installment.loan.installmentsCount || 0));
  const principalTotal = toSafeNumber(installment.loan.principalAmount);
  const interestTotal = Math.max(round2(toSafeNumber(installment.loan.totalAmount) - principalTotal), 0);
  const principalValues = splitAmount(principalTotal, installmentsCount);
  const interestValues = splitAmount(interestTotal, installmentsCount);
  const installmentIndex = Math.min(
    Math.max(Math.trunc(installment.installmentNumber || 1), 1),
    installmentsCount,
  ) - 1;

  return normalizeInstallmentSplit(installmentAmount, {
    principalAmount: principalValues[installmentIndex] ?? installmentAmount,
    interestAmount: interestValues[installmentIndex] ?? 0,
  });
}

function resolveInstallmentPaymentSplit(
  installment: InstallmentWithRefs,
  paymentAmount: number,
  paymentLateFee = 0,
): InstallmentPaymentSplit {
  const safePaymentAmount = round2(Math.max(paymentAmount, 0));
  if (safePaymentAmount <= 0) {
    return { principalAmount: 0, interestAmount: 0 };
  }

  const installmentAmount = Math.max(toSafeNumber(installment.amount) - toSafeNumber(installment.lateFeeAmount), 0);
  if (installmentAmount <= 0) {
    return { principalAmount: 0, interestAmount: safePaymentAmount };
  }

  const dueSplit = resolveInstallmentDueSplit(installment);
  const ratio = Math.max(safePaymentAmount - paymentLateFee, 0) / installmentAmount;
  const principalAmount = round2(dueSplit.principalAmount * ratio);

  return normalizeInstallmentSplit(safePaymentAmount, {
    principalAmount,
    interestAmount: round2(safePaymentAmount - principalAmount),
  });
}

router.use(requireAuthApi);

router.get("/", async (req, res) => {
  const userId = Number(req.user?.sub);
  if (!Number.isFinite(userId)) {
    return res.status(401).json({ message: "Nao autenticado" });
  }

  const parsedQuery = dashboardQuerySchema.parse(req.query);
  const period = parsedQuery.period ?? "6m";
  const metric = parsedQuery.metric ?? "recebido";
  const timeZone = normalizeTimeZone(parsedQuery.tz);
  const requestedRecentMovementsPage = parsedQuery.recentMovementsPage ?? 1;
  const recentMovementsPageSize = parsedQuery.recentMovementsPageSize ?? 6;

  const todayIso = getIsoTodayInTimeZone(timeZone);
  const currentMonthKey = todayIso.slice(0, 7);
  const previousMonthKey = getPreviousMonthKey(currentMonthKey);
  const monthCount = period === "3m" ? 3 : period === "12m" ? 12 : 6;
  const monthKeys = buildMonthSeries(currentMonthKey, monthCount);
  const sparklineMonthKeys = buildMonthSeries(currentMonthKey, 6);
  const profitChartMonthKeys = buildMonthSeries(currentMonthKey, 12);
  const forecastMonthKeys = buildMonthSeries(currentMonthKey, 12, "future");
  const next7Iso = addDays(todayIso, 7);

  const [loans, installments, payments, financeTransactions, openFinanceTransactions] = await Promise.all([
    prisma.loan.findMany({
      where: { ownerUserId: userId },
      select: {
        id: true,
        principalAmount: true,
        totalAmount: true,
        startDate: true,
        status: true,
        writtenOffAt: true,
        writtenOffPrincipal: true,
        writtenOffReceivable: true,
      },
    }),
    prisma.installment.findMany({
      where: { ownerUserId: userId },
      select: {
        id: true,
        loanId: true,
        clientId: true,
        installmentNumber: true,
        dueDate: true,
        paymentMethod: true,
        amount: true,
        lateFeeAmount: true,
        principalAmount: true,
        interestAmount: true,
        client: {
          select: {
            id: true,
            name: true,
            phone: true,
          },
        },
        loan: {
          select: {
            id: true,
            status: true,
            installmentsCount: true,
            principalAmount: true,
            totalAmount: true,
            paymentMethod: true,
            startDate: true,
            writtenOffAt: true,
          },
        },
      },
    }) as Promise<InstallmentWithRefs[]>,
    prisma.payment.findMany({
      where: { ownerUserId: userId },
      select: {
        id: true,
        loanId: true,
        installmentId: true,
        amount: true,
        lateFeeAmount: true,
        paymentDate: true,
      },
    }),
    readCompletedFinanceTransactions(userId),
    readOpenFinanceTransactions(userId),
  ]);

  const monthKeySet = new Set(monthKeys);
  const installmentById = new Map(installments.map((installment) => [installment.id, installment]));
  const paymentByInstallment = new Map<number, number>();
  const paymentMetaByInstallment = new Map<number, Array<{ amount: number; lateFeeAmount: number; paymentDateIso: string }>>();
  const receivedByMonth = new Map<string, number>();
  const receivedByMonthAll = new Map<string, number>();
  const portfolioReceivedByMonth = new Map<string, number>();
  const portfolioReceivedByMonthAll = new Map<string, number>();
  const loanedByMonthAll = new Map<string, number>();
  const profitByMonthAll = new Map<string, number>();
  const portfolioProfitByMonthAll = new Map<string, number>();
  const balanceByMonthAll = new Map<string, number>();
  const capitalMovements: PortfolioCapitalMovement[] = [];
  const installmentIncomeTransactions = new Map<string, {
    amountSigned: number;
    monthKey: string;
    dateIso: string;
  }>();
  const processedInstallmentIncomeDescriptions = new Set<string>();
  const ledgerAccumulator = createDashboardLedgerAccumulator();

  const applyLedgerEntry = (entry: {
    type: DashboardTransactionType;
    amountSigned: number;
    monthKey: string;
  }) => {
    if (!Number.isFinite(entry.amountSigned)) return;

    const impact = getDashboardTransactionImpact(entry.type);
    applyDashboardLedgerTransaction(ledgerAccumulator, entry, currentMonthKey);

    if (impact.affectsBalance) {
      balanceByMonthAll.set(
        entry.monthKey,
        (balanceByMonthAll.get(entry.monthKey) ?? 0) + entry.amountSigned,
      );
    }

    if (impact.affectsRevenue) {
      receivedByMonthAll.set(
        entry.monthKey,
        (receivedByMonthAll.get(entry.monthKey) ?? 0) + entry.amountSigned,
      );
      if (monthKeySet.has(entry.monthKey)) {
        receivedByMonth.set(
          entry.monthKey,
          (receivedByMonth.get(entry.monthKey) ?? 0) + entry.amountSigned,
        );
      }
    }

    if (impact.affectsProfit) {
      profitByMonthAll.set(
        entry.monthKey,
        (profitByMonthAll.get(entry.monthKey) ?? 0) + entry.amountSigned,
      );
    }
  };

  let portfolioTotalReceived = 0;
  let portfolioReceivedThisMonth = 0;
  let portfolioProfitTotal = 0;
  let portfolioProfitThisMonth = 0;

  const applyPortfolioReceipt = (entry: {
    receivedAmount: number;
    profitAmount: number;
    monthKey: string;
  }) => {
    if (entry.receivedAmount > 0) {
      portfolioTotalReceived += entry.receivedAmount;
      portfolioReceivedByMonthAll.set(
        entry.monthKey,
        (portfolioReceivedByMonthAll.get(entry.monthKey) ?? 0) + entry.receivedAmount,
      );

      if (entry.monthKey === currentMonthKey) {
        portfolioReceivedThisMonth += entry.receivedAmount;
      }

      if (monthKeySet.has(entry.monthKey)) {
        portfolioReceivedByMonth.set(
          entry.monthKey,
          (portfolioReceivedByMonth.get(entry.monthKey) ?? 0) + entry.receivedAmount,
        );
      }
    }

    if (entry.profitAmount > 0) {
      portfolioProfitTotal += entry.profitAmount;
      portfolioProfitByMonthAll.set(
        entry.monthKey,
        (portfolioProfitByMonthAll.get(entry.monthKey) ?? 0) + entry.profitAmount,
      );

      if (entry.monthKey === currentMonthKey) {
        portfolioProfitThisMonth += entry.profitAmount;
      }
    }
  };

  financeTransactions.forEach((transaction) => {
    const monthKey = dateToMonthKey(transaction.date);
    const amountSigned = toSafeNumber(transaction.amount)
      * (transaction.type === FinanceTransactionType.INCOME ? 1 : -1);

    // O empréstimo é a fonte de verdade do desembolso. Lançamentos financeiros
    // antigos podem estar ausentes ou duplicados, então o caixa é calculado a
    // partir dos contratos e esses espelhos contábeis são ignorados aqui.
    if (transaction.category === LOAN_DISBURSEMENT_CATEGORY || transaction.category === INTERNAL_TRANSFER_CATEGORY || transaction.category === TRANSFER_REVERSAL_CATEGORY) {
      return;
    }

    if (transaction.category === CASH_ADJUSTMENT_CATEGORY) {
      capitalMovements.push({ date: dateToIso(transaction.date), investedChange: amountSigned, resultChange: 0 });
    } else if (transaction.type === FinanceTransactionType.EXPENSE) {
      capitalMovements.push({ date: dateToIso(transaction.date), investedChange: 0, resultChange: amountSigned });
    }

    const dashboardType: DashboardTransactionType = transaction.category === CASH_ADJUSTMENT_CATEGORY
      ? "adjustment"
      : transaction.type === FinanceTransactionType.INCOME
        ? "revenue"
        : "expense";

    if (transaction.category === INSTALLMENT_PAYMENT_CATEGORY && dashboardType === "revenue") {
      installmentIncomeTransactions.set(transaction.description.trim(), {
        amountSigned,
        monthKey,
        dateIso: dateToIso(transaction.date),
      });
      return;
    }

    applyLedgerEntry({
      type: dashboardType,
      amountSigned,
      monthKey,
    });
  });

  const disbursedLoans = loans.filter((loan) => loan.status !== LoanStatus.PENDENTE);
  const lostLoans = loans.filter((loan) => loan.status === LoanStatus.PERDIDO);
  const lostPrincipal = lostLoans.reduce((sum, loan) => sum + toSafeNumber(loan.writtenOffPrincipal), 0);
  const lostReceivable = lostLoans.reduce((sum, loan) => sum + toSafeNumber(loan.writtenOffReceivable), 0);
  const lostPrincipalByMonth = new Map<string, number>();
  lostLoans.forEach((loan) => {
    if (!loan.writtenOffAt) return;
    const monthKey = dateToMonthKey(loan.writtenOffAt);
    lostPrincipalByMonth.set(
      monthKey,
      (lostPrincipalByMonth.get(monthKey) ?? 0) + toSafeNumber(loan.writtenOffPrincipal),
    );
    capitalMovements.push({
      date: dateToIso(loan.writtenOffAt),
      investedChange: 0,
      resultChange: -toSafeNumber(loan.writtenOffPrincipal),
    });
  });
  const totalOriginated = disbursedLoans.reduce(
    (sum, loan) => sum + toSafeNumber(loan.principalAmount),
    0,
  );

  disbursedLoans.forEach((loan) => {
    const monthKey = dateToMonthKey(loan.startDate);
    const principal = toSafeNumber(loan.principalAmount);

    loanedByMonthAll.set(monthKey, (loanedByMonthAll.get(monthKey) ?? 0) + principal);
    applyLedgerEntry({
      type: "loan",
      amountSigned: -principal,
      monthKey,
    });
  });

  payments.forEach((payment) => {
    const paymentAmount = toSafeNumber(payment.amount);
    const paymentDateIso = dateToIso(payment.paymentDate);
    const paymentMonthKey = dateToMonthKey(payment.paymentDate);

    if (payment.installmentId) {
      paymentByInstallment.set(
        payment.installmentId,
        (paymentByInstallment.get(payment.installmentId) ?? 0) + paymentAmount,
      );
      const paymentHistory = paymentMetaByInstallment.get(payment.installmentId) ?? [];
      paymentHistory.push({
        amount: paymentAmount,
        lateFeeAmount: toSafeNumber(payment.lateFeeAmount),
        paymentDateIso,
      });
      paymentMetaByInstallment.set(payment.installmentId, paymentHistory);

      processedInstallmentIncomeDescriptions.add(buildInstallmentIncomeDescription(payment.installmentId, payment.loanId));
      processedInstallmentIncomeDescriptions.add(buildInstallmentIncomeDescription(payment.installmentId, payment.loanId, payment.id));

      const installment = installmentById.get(payment.installmentId);
      if (!installment) {
        applyPortfolioReceipt({
          receivedAmount: paymentAmount,
          profitAmount: 0,
          monthKey: paymentMonthKey,
        });

        applyLedgerEntry({
          type: "revenue",
          amountSigned: paymentAmount,
          monthKey: paymentMonthKey,
        });
        return;
      }

      const paymentSplit = resolveInstallmentPaymentSplit(installment, paymentAmount, toSafeNumber(payment.lateFeeAmount));
      capitalMovements.push({ date: paymentDateIso, investedChange: 0, resultChange: paymentSplit.interestAmount });
      applyPortfolioReceipt({
        receivedAmount: paymentAmount,
        profitAmount: paymentSplit.interestAmount,
        monthKey: paymentMonthKey,
      });

      if (paymentSplit.interestAmount > 0) {
        applyLedgerEntry({
          type: "revenue",
          amountSigned: paymentSplit.interestAmount,
          monthKey: paymentMonthKey,
        });
      }
      if (paymentSplit.principalAmount > 0) {
        applyLedgerEntry({
          type: "repayment",
          amountSigned: paymentSplit.principalAmount,
          monthKey: paymentMonthKey,
        });
      }
    } else {
      applyPortfolioReceipt({
        receivedAmount: paymentAmount,
        profitAmount: 0,
        monthKey: paymentMonthKey,
      });

      applyLedgerEntry({
        type: "revenue",
        amountSigned: paymentAmount,
        monthKey: paymentMonthKey,
      });
    }
  });

  installmentIncomeTransactions.forEach((entry, description) => {
    if (processedInstallmentIncomeDescriptions.has(description)) {
      return;
    }

    const parsedInstallmentIncome = parseInstallmentIncomeDescription(description);
    const installment = parsedInstallmentIncome
      ? installmentById.get(parsedInstallmentIncome.installmentId) ?? null
      : null;

    if (installment) {
      const paymentSplit = resolveInstallmentPaymentSplit(installment, entry.amountSigned);
      capitalMovements.push({ date: entry.dateIso, investedChange: 0, resultChange: paymentSplit.interestAmount });
      applyPortfolioReceipt({
        receivedAmount: entry.amountSigned,
        profitAmount: paymentSplit.interestAmount,
        monthKey: entry.monthKey,
      });
    } else {
      applyPortfolioReceipt({
        receivedAmount: entry.amountSigned,
        profitAmount: 0,
        monthKey: entry.monthKey,
      });
    }

    applyLedgerEntry({
      type: "revenue",
      amountSigned: entry.amountSigned,
      monthKey: entry.monthKey,
    });
  });

  const cashAdjustments = financeTransactions.filter(
    (transaction) => transaction.category === CASH_ADJUSTMENT_CATEGORY,
  );
  const latestCashAdjustment = cashAdjustments.length > 0
    ? cashAdjustments[cashAdjustments.length - 1]
    : null;
  const totalReceived = ledgerAccumulator.totalReceived;
  const receivedThisMonth = ledgerAccumulator.receivedThisMonth;
  const profitTotal = ledgerAccumulator.profitTotal;
  const cashAdjustmentNet = ledgerAccumulator.cashAdjustmentNet;
  const ledgerCashBalance = ledgerAccumulator.cashBalance;

  let totalLoaned = 0;
  const installmentCapitalRisk: Array<{ loanId: number; principalOutstanding: number; isOverdue: boolean }> = [];
  let contractedInterestOutstanding = 0;
  let totalOverdue = 0;
  let totalToReceiveOutstanding = 0;
  let openReceivableFuture = 0;
  let openReceivableOverdue = 0;
  let receivableMonthLoanTotal = 0;
  let receivableMonthLoanCount = 0;

  let dueTodayCount = 0;
  let dueTodayValue = 0;
  let overdueInstallmentsCount = 0;
  let overdueThisMonthCount = 0;
  let overdueThisMonthValue = 0;
  let next7Count = 0;
  let next7Value = 0;
  const activeLoanIds = new Set<number>();
  const activeClientIds = new Set<number>();
  const overdueClientIds = new Set<number>();
  const overdueByMonth = new Map<string, number>();
  const openByMonth = new Map<string, number>();
  const openPrincipalByMonth = new Map<string, number>();

  const upcomingCandidates: Array<{
    installmentId: number;
    installmentNumber: number;
    loanInstallmentsCount: number;
    loanId: number;
    debtorId: number;
    debtorName: string;
    phone: string;
    paymentMethod: PaymentMethod;
    amount: number;
    dueDate: string;
    dueRelative: string;
    status: "ATRASADA" | "VENCE_HOJE" | "EM_DIA";
    statusLabel: string;
    statusColor: "red" | "yellow" | "green";
  }> = [];

  const overdueByDebtor = new Map<number, { debtorName: string; total: number; count: number }>();

  installments.forEach((installment) => {
    if (installment.loan.status === LoanStatus.PENDENTE || installment.loan.status === LoanStatus.PERDIDO) {
      return;
    }

    const dueDateIso = dateToIso(installment.dueDate);
    const amount = toSafeNumber(installment.amount);
    const paidAmount = paymentByInstallment.get(installment.id) ?? 0;

    const current = getInstallmentStatus(dueDateIso, todayIso, paidAmount, amount);
    const outstanding = current.outstanding;
    const monthKey = dueDateIso.slice(0, 7);
    const includeInMonthlyReceivable = current.status === "ATRASADA" || monthKey === currentMonthKey;

    if (outstanding > 0) {
      totalToReceiveOutstanding += outstanding;
      activeLoanIds.add(installment.loanId);
      activeClientIds.add(installment.clientId);

      const dueSplit = resolveInstallmentDueSplit(installment);
      const paidSplit = resolveInstallmentPaymentSplit(installment, Math.min(paidAmount, amount));
      const principalOutstanding = Math.max(dueSplit.principalAmount - paidSplit.principalAmount, 0);
      totalLoaned += principalOutstanding;
      installmentCapitalRisk.push({
        loanId: installment.loanId,
        principalOutstanding,
        isOverdue: current.status === "ATRASADA",
      });
      contractedInterestOutstanding += Math.max(dueSplit.interestAmount - paidSplit.interestAmount, 0);

      if (current.status !== "ATRASADA" && forecastMonthKeys.includes(monthKey)) {
        const principal = Math.min(principalOutstanding, outstanding);
        openByMonth.set(monthKey, round2((openByMonth.get(monthKey) ?? 0) + outstanding));
        openPrincipalByMonth.set(monthKey, round2((openPrincipalByMonth.get(monthKey) ?? 0) + principal));
      }
    }

    if (outstanding > 0 && includeInMonthlyReceivable) {
      receivableMonthLoanTotal += outstanding;
      receivableMonthLoanCount += 1;
    }

    if (current.status === "ATRASADA" && monthKeySet.has(monthKey)) {
      overdueByMonth.set(monthKey, (overdueByMonth.get(monthKey) ?? 0) + outstanding);
    }

    if (current.status !== "PAGA" && dueDateIso <= next7Iso) {
      const statusColor = current.status === "ATRASADA" ? "red" : current.status === "VENCE_HOJE" ? "yellow" : "green";

      upcomingCandidates.push({
        installmentId: installment.id,
        installmentNumber: installment.installmentNumber,
        loanInstallmentsCount: installment.loan.installmentsCount,
        loanId: installment.loanId,
        debtorId: installment.clientId,
        debtorName: installment.client.name,
        phone: installment.client.phone,
        paymentMethod: installment.paymentMethod ?? installment.loan.paymentMethod ?? PaymentMethod.PIX,
        amount: outstanding,
        dueDate: dueDateIso,
        dueRelative: getRelativeDueLabel(dueDateIso, todayIso),
        status: current.status,
        statusLabel: current.statusLabel,
        statusColor,
      });
    }

    if (current.status === "ATRASADA") {
      totalOverdue += outstanding;
      openReceivableOverdue += outstanding;
      overdueInstallmentsCount += 1;
      overdueClientIds.add(installment.clientId);

      if (monthKey === currentMonthKey) {
        overdueThisMonthCount += 1;
        overdueThisMonthValue += outstanding;
      }

      const previous = overdueByDebtor.get(installment.clientId) ?? {
        debtorName: installment.client.name,
        total: 0,
        count: 0,
      };
      previous.total += outstanding;
      previous.count += 1;
      overdueByDebtor.set(installment.clientId, previous);
    }

    if (current.status === "EM_DIA") {
      openReceivableFuture += outstanding;
    }

    if (current.status === "VENCE_HOJE") {
      dueTodayCount += 1;
      dueTodayValue += outstanding;
    }

    if (current.status === "EM_DIA" && dueDateIso > todayIso && dueDateIso <= next7Iso) {
      next7Count += 1;
      next7Value += outstanding;
    }
  });

  const totalToReceive = totalToReceiveOutstanding;
  const totalOpenReceivable = totalToReceive;
  const capitalAtRisk = computeCapitalAtRisk(installmentCapitalRisk);
  const { delinquencyRate, roiRate } = computePortfolioRates({
    realizedProfit: profitTotal,
    totalOriginated,
    overdueOutstanding: capitalAtRisk,
    totalOutstanding: totalLoaned,
  });
  const { roiRate: portfolioRoiRate } = computePortfolioRates({
    realizedProfit: portfolioProfitTotal,
    totalOriginated,
    overdueOutstanding: capitalAtRisk,
    totalOutstanding: totalLoaned,
  });
  const cashBalance = ledgerCashBalance;
  const { ownerGain, ownerRoiRate } = computeOwnerReturn({
    cashBalance,
    capitalExposed: totalLoaned,
    cashAdded: ledgerAccumulator.cashAdded,
    cashWithdrawn: ledgerAccumulator.cashWithdrawn,
  });
  const capitalInvested = cashAdjustmentNet;
  const activeLoansCount = activeLoanIds.size;
  const activeClientsCount = activeClientIds.size;
  const overdueClientsCount = overdueClientIds.size;

  const chartPoints = monthKeys.map((monthKey) => ({
    month: monthKey,
    label: monthLabel(monthKey),
    value: receivedByMonth.get(monthKey) ?? 0,
    loaned: loanedByMonthAll.get(monthKey) ?? 0,
    received: receivedByMonth.get(monthKey) ?? 0,
    overdue: overdueByMonth.get(monthKey) ?? 0,
    open: openByMonth.get(monthKey) ?? 0,
    lost: lostPrincipalByMonth.get(monthKey) ?? 0,
  }));

  const portfolioChartPoints = monthKeys.map((monthKey) => ({
    month: monthKey,
    label: monthLabel(monthKey),
    value: portfolioReceivedByMonth.get(monthKey) ?? 0,
    loaned: loanedByMonthAll.get(monthKey) ?? 0,
    received: portfolioReceivedByMonth.get(monthKey) ?? 0,
    overdue: overdueByMonth.get(monthKey) ?? 0,
    open: openByMonth.get(monthKey) ?? 0,
    lost: lostPrincipalByMonth.get(monthKey) ?? 0,
  }));

  const hasChartData = chartPoints.some(
    (point) => point.loaned > 0 || point.received > 0 || point.overdue > 0 || point.open > 0 || point.lost > 0,
  );

  const buildMonthlySeries = (keys: string[], source: Map<string, number>): number[] => (
    keys.map((monthKey) => source.get(monthKey) ?? 0)
  );

  const buildCumulativeSeriesFromFlows = (currentTotal: number, monthlyFlows: number[]): number[] => {
    const sumFlows = monthlyFlows.reduce((sum, value) => sum + value, 0);
    const base = Math.max(currentTotal - sumFlows, 0);
    const series: number[] = [];
    let running = base;
    monthlyFlows.forEach((value) => {
      running += value;
      series.push(running);
    });
    return series;
  };

  const toSparklinePoints = (keys: string[], values: number[]) => keys.map((monthKey, index) => ({
    month: monthKey,
    label: monthLabel(monthKey),
    value: values[index] ?? 0,
  }));

  const computeSnapshotAt = (
    asOfIso: string,
  ): {
    toReceive: number;
    overdue: number;
    openFuture: number;
    openReceivable: number;
    totalLoaned: number;
  } => {
    let toReceiveAtReference = 0;
    let overdueAtReference = 0;
    let openFutureAtReference = 0;
    let openReceivableAtReference = 0;
    let totalLoanedAtReference = 0;

    installments.forEach((installment) => {
      if (installment.loan.status === LoanStatus.PENDENTE) return;
      if (installment.loan.writtenOffAt && dateToIso(installment.loan.writtenOffAt) <= asOfIso) return;

      const loanStartIso = dateToIso(installment.loan.startDate);
      if (loanStartIso > asOfIso) return;

      const dueDateIso = dateToIso(installment.dueDate);
      const installmentAmount = toSafeNumber(installment.amount);
      const paymentHistory = paymentMetaByInstallment.get(installment.id) ?? [];
      const paidAmountAtReference = computePaidAmountAtReference(paymentHistory, asOfIso);
      const feesChargedAtReference = paymentHistory.filter((payment) => payment.paymentDateIso <= asOfIso)
        .reduce((sum, payment) => sum + payment.lateFeeAmount, 0);
      const effectiveAmountAtReference = installmentAmount - toSafeNumber(installment.lateFeeAmount) + feesChargedAtReference;
      const outstandingAtReference = Math.max(effectiveAmountAtReference - paidAmountAtReference, 0);
      if (outstandingAtReference <= 0) return;

      toReceiveAtReference += outstandingAtReference;
      openReceivableAtReference += outstandingAtReference;

      const dueSplit = resolveInstallmentDueSplit(installment);
      const paidPrincipalAtReference = paymentHistory.filter((payment) => payment.paymentDateIso <= asOfIso)
        .reduce((sum, payment) => sum + resolveInstallmentPaymentSplit(installment, payment.amount, payment.lateFeeAmount).principalAmount, 0);
      totalLoanedAtReference += Math.max(
        dueSplit.principalAmount - paidPrincipalAtReference,
        0,
      );

      if (dueDateIso < asOfIso) {
        overdueAtReference += outstandingAtReference;
      } else if (dueDateIso > asOfIso) {
        openFutureAtReference += outstandingAtReference;
      }
    });

    return {
      toReceive: toReceiveAtReference,
      overdue: overdueAtReference,
      openFuture: openFutureAtReference,
      openReceivable: openReceivableAtReference,
      totalLoaned: totalLoanedAtReference,
    };
  };

  const sparklineSnapshotByMonth = new Map<string, {
    toReceive: number;
    overdue: number;
    openFuture: number;
    openReceivable: number;
    totalLoaned: number;
  }>();
  sparklineMonthKeys.forEach((monthKey) => {
    if (monthKey === currentMonthKey) {
      sparklineSnapshotByMonth.set(monthKey, {
        toReceive: totalToReceive,
        overdue: totalOverdue,
        openFuture: openReceivableFuture,
        openReceivable: totalOpenReceivable,
        totalLoaned,
      });
      return;
    }

    sparklineSnapshotByMonth.set(monthKey, computeSnapshotAt(getMonthEndIso(monthKey)));
  });

  const previousSnapshot = sparklineSnapshotByMonth.get(previousMonthKey)
    ?? computeSnapshotAt(getMonthEndIso(previousMonthKey));

  const evolutionPoints = buildPortfolioCapitalEvolution(capitalMovements, todayIso)
    .map((point) => ({ ...point, label: monthLabel(point.month) }));

  const receivedMonthlySeries = buildMonthlySeries(sparklineMonthKeys, receivedByMonthAll);
  const portfolioReceivedMonthlySeries = buildMonthlySeries(sparklineMonthKeys, portfolioReceivedByMonthAll);
  const loanedMonthlyFlows = buildMonthlySeries(sparklineMonthKeys, loanedByMonthAll);
  const profitMonthlyFlows = buildMonthlySeries(sparklineMonthKeys, profitByMonthAll);
  const portfolioProfitMonthlyFlows = buildMonthlySeries(sparklineMonthKeys, portfolioProfitByMonthAll);
  const portfolioProfitChartMonthlyFlows = buildMonthlySeries(profitChartMonthKeys, portfolioProfitByMonthAll);
  const balanceMonthlyFlows = buildMonthlySeries(sparklineMonthKeys, balanceByMonthAll);
  const totalToReceiveSeries = sparklineMonthKeys.map((monthKey) => sparklineSnapshotByMonth.get(monthKey)?.toReceive ?? 0);
  const totalOverdueSeries = sparklineMonthKeys.map((monthKey) => sparklineSnapshotByMonth.get(monthKey)?.overdue ?? 0);
  const totalOpenReceivableSeries = sparklineMonthKeys.map((monthKey) => (
    sparklineSnapshotByMonth.get(monthKey)?.openReceivable ?? 0
  ));
  const totalLoanedSeries = sparklineMonthKeys.map((monthKey) => (
    sparklineSnapshotByMonth.get(monthKey)?.totalLoaned ?? 0
  ));
  const cashBalanceSeries = buildCumulativeSeriesFromFlows(cashBalance, balanceMonthlyFlows);
  const totalReceivedSeries = buildCumulativeSeriesFromFlows(totalReceived, receivedMonthlySeries);
  const portfolioTotalReceivedSeries = buildCumulativeSeriesFromFlows(portfolioTotalReceived, portfolioReceivedMonthlySeries);
  const totalOriginatedSeries = buildCumulativeSeriesFromFlows(totalOriginated, loanedMonthlyFlows);
  const profitTotalSeries = buildCumulativeSeriesFromFlows(profitTotal, profitMonthlyFlows);
  const portfolioProfitTotalSeries = buildCumulativeSeriesFromFlows(portfolioProfitTotal, portfolioProfitMonthlyFlows);
  const roiRateSeries = totalOriginatedSeries.map((originatedValue, index) => {
    const profitValue = profitTotalSeries[index] ?? 0;
    return originatedValue > 0 ? (profitValue / originatedValue) * 100 : 0;
  });
  const portfolioRoiRateSeries = totalOriginatedSeries.map((originatedValue, index) => {
    const profitValue = portfolioProfitTotalSeries[index] ?? 0;
    return originatedValue > 0 ? (profitValue / originatedValue) * 100 : 0;
  });
  const epsilon = 0.00001;

  const previousCumulativeValue = (series: number[]): number => (
    series.length >= 2 ? series[series.length - 2] : 0
  );

  const buildProjectionInsight = (projectionValue: number, previousValue: number): KpiInsight => {
    if (Math.abs(previousValue) < epsilon) {
      return {
        tone: Math.abs(projectionValue) < epsilon ? "neutral" : projectionValue >= 0 ? "positive" : "negative",
        text: `Proj.: ${formatCurrencyPtBr(projectionValue)}`,
      };
    }

    const pct = ((projectionValue - previousValue) / Math.abs(previousValue)) * 100;
    if (Math.abs(pct) < 0.005) {
      return {
        tone: "neutral",
        text: `Proj.: ${formatCurrencyPtBr(projectionValue)} (0,00%)`,
      };
    }

    const sign = pct > 0 ? "+" : "-";
    return {
      tone: pct > 0 ? "positive" : "negative",
      text: `Proj.: ${formatCurrencyPtBr(projectionValue)} (${sign}${formatPercentPtBr(Math.abs(pct))}%)`,
    };
  };
  const buildOverdueLast30Insight = (currentValue: number, value30DaysAgo: number): KpiInsight => {
    if (Math.abs(value30DaysAgo) < epsilon) {
      return {
        tone: Math.abs(currentValue) < epsilon ? "neutral" : "negative",
        text: Math.abs(currentValue) < epsilon ? "30d: 0,00%" : "30d: sem base",
      };
    }

    const pct = ((currentValue - value30DaysAgo) / Math.abs(value30DaysAgo)) * 100;
    if (Math.abs(pct) < 0.005) {
      return {
        tone: "neutral",
        text: "30d: 0,00%",
      };
    }

    const sign = pct > 0 ? "+" : "-";
    return {
      tone: pct < 0 ? "positive" : "negative",
      text: `30d: ${sign}${formatPercentPtBr(Math.abs(pct))}%`,
    };
  };
  const buildProfitAverage3MInsight = (currentMonthProfit: number, average3Months: number): KpiInsight => {
    if (Math.abs(average3Months) < epsilon) {
      return {
        tone: Math.abs(currentMonthProfit) < epsilon ? "neutral" : currentMonthProfit > 0 ? "positive" : "negative",
        text: Math.abs(currentMonthProfit) < epsilon ? "3M: sem historico" : "3M: sem base",
      };
    }

    const pct = ((currentMonthProfit - average3Months) / Math.abs(average3Months)) * 100;
    if (Math.abs(pct) < 0.005) {
      return {
        tone: "neutral",
        text: "3M: 0,00%",
      };
    }

    const sign = pct > 0 ? "+" : "-";
    return {
      tone: pct > 0 ? "positive" : "negative",
      text: `3M: ${sign}${formatPercentPtBr(Math.abs(pct))}%`,
    };
  };
  const [currentYear, currentMonth, currentDay] = todayIso.split("-").map(Number);
  const daysInCurrentMonth = new Date(Date.UTC(currentYear, currentMonth, 0)).getUTCDate();
  const elapsedDays = Math.min(Math.max(currentDay, 1), daysInCurrentMonth);
  const projectedReceivedThisMonth = elapsedDays > 0
    ? (receivedThisMonth / elapsedDays) * daysInCurrentMonth
    : receivedThisMonth;
  const projectedPortfolioReceivedThisMonth = elapsedDays > 0
    ? (portfolioReceivedThisMonth / elapsedDays) * daysInCurrentMonth
    : portfolioReceivedThisMonth;
  const previousMonthReceived = receivedByMonthAll.get(previousMonthKey) ?? 0;
  const previousPortfolioMonthReceived = portfolioReceivedByMonthAll.get(previousMonthKey) ?? 0;
  const overdueSnapshot30Days = computeSnapshotAt(addDays(todayIso, -30));
  const overdue30DaysAgo = overdueSnapshot30Days.overdue;

  const previous3MonthKeys = buildMonthSeries(previousMonthKey, 3);
  const previous3MonthProfitAverage = previous3MonthKeys.length
    ? previous3MonthKeys.reduce((sum, monthKey) => sum + (profitByMonthAll.get(monthKey) ?? 0), 0) / previous3MonthKeys.length
    : 0;
  const previous3MonthPortfolioProfitAverage = previous3MonthKeys.length
    ? previous3MonthKeys.reduce((sum, monthKey) => sum + (portfolioProfitByMonthAll.get(monthKey) ?? 0), 0) / previous3MonthKeys.length
    : 0;
  const currentMonthProfit = profitByMonthAll.get(currentMonthKey) ?? 0;
  const previousMonthProfit = profitByMonthAll.get(previousMonthKey) ?? 0;
  const currentPortfolioMonthProfit = portfolioProfitByMonthAll.get(currentMonthKey) ?? 0;
  const previousPortfolioMonthProfit = portfolioProfitByMonthAll.get(previousMonthKey) ?? 0;

  const receivedProjectionInsight = buildProjectionInsight(projectedReceivedThisMonth, previousMonthReceived);
  const portfolioReceivedProjectionInsight = buildProjectionInsight(
    projectedPortfolioReceivedThisMonth,
    previousPortfolioMonthReceived,
  );
  const overdueLast30Insight = buildOverdueLast30Insight(totalOverdue, overdue30DaysAgo);
  const profitAverageInsight = buildProfitAverage3MInsight(currentMonthProfit, previous3MonthProfitAverage);
  const portfolioProfitAverageInsight = buildProfitAverage3MInsight(
    currentPortfolioMonthProfit,
    previous3MonthPortfolioProfitAverage,
  );
  const previousCashBalance = previousCumulativeValue(cashBalanceSeries);
  const cashAdjustmentInsight: KpiInsight | undefined = latestCashAdjustment
    ? (() => {
      const signedAmount = toSafeNumber(latestCashAdjustment.amount)
        * (latestCashAdjustment.type === FinanceTransactionType.INCOME ? 1 : -1);
      const actionLabel = signedAmount >= 0 ? "entrada" : "retirada";
      return {
        tone: signedAmount >= 0 ? "positive" : "negative",
        text: `Ultimo ajuste: ${actionLabel} em ${formatDateDayMonthPtBr(latestCashAdjustment.date)}`,
      };
    })()
    : undefined;

  const kpiCards = {
    cashBalance: {
      currentValue: cashBalance,
      previousValue: previousCashBalance,
      series: toSparklinePoints(sparklineMonthKeys, cashBalanceSeries),
      insight: cashAdjustmentInsight,
    },
    totalToReceive: {
      currentValue: totalToReceive,
      previousValue: previousSnapshot.toReceive,
      series: toSparklinePoints(sparklineMonthKeys, totalToReceiveSeries),
    },
    totalOverdue: {
      currentValue: totalOverdue,
      previousValue: previousSnapshot.overdue,
      series: toSparklinePoints(sparklineMonthKeys, totalOverdueSeries),
      insight: overdueLast30Insight,
    },
    totalOpenReceivable: {
      currentValue: totalOpenReceivable,
      previousValue: previousSnapshot.openReceivable,
      series: toSparklinePoints(sparklineMonthKeys, totalOpenReceivableSeries),
    },
    receivedThisMonth: {
      currentValue: receivedThisMonth,
      previousValue: receivedByMonthAll.get(previousMonthKey) ?? 0,
      series: toSparklinePoints(sparklineMonthKeys, receivedMonthlySeries),
      insight: receivedProjectionInsight,
    },
    totalLoaned: {
      currentValue: totalLoaned,
      previousValue: previousSnapshot.totalLoaned,
      series: toSparklinePoints(sparklineMonthKeys, totalLoanedSeries),
    },
    profitThisMonth: {
      currentValue: currentMonthProfit,
      previousValue: previousMonthProfit,
      series: toSparklinePoints(sparklineMonthKeys, profitMonthlyFlows),
      insight: profitAverageInsight,
    },
    roiRate: {
      currentValue: roiRate,
      previousValue: previousCumulativeValue(roiRateSeries),
      series: toSparklinePoints(sparklineMonthKeys, roiRateSeries),
    },
    profitTotal: {
      currentValue: profitTotal,
      previousValue: previousCumulativeValue(profitTotalSeries),
      series: toSparklinePoints(sparklineMonthKeys, profitTotalSeries),
      insight: profitAverageInsight,
    },
    totalReceived: {
      currentValue: totalReceived,
      previousValue: previousCumulativeValue(totalReceivedSeries),
      series: toSparklinePoints(sparklineMonthKeys, totalReceivedSeries),
    },
  };

  const portfolioKpiCards = {
    totalToReceive: {
      currentValue: totalToReceive,
      previousValue: previousSnapshot.toReceive,
      series: toSparklinePoints(sparklineMonthKeys, totalToReceiveSeries),
    },
    totalOverdue: {
      currentValue: totalOverdue,
      previousValue: previousSnapshot.overdue,
      series: toSparklinePoints(sparklineMonthKeys, totalOverdueSeries),
      insight: overdueLast30Insight,
    },
    totalOpenReceivable: {
      currentValue: totalOpenReceivable,
      previousValue: previousSnapshot.openReceivable,
      series: toSparklinePoints(sparklineMonthKeys, totalOpenReceivableSeries),
    },
    receivedThisMonth: {
      currentValue: portfolioReceivedThisMonth,
      previousValue: previousPortfolioMonthReceived,
      series: toSparklinePoints(sparklineMonthKeys, portfolioReceivedMonthlySeries),
      insight: portfolioReceivedProjectionInsight,
    },
    totalLoaned: {
      currentValue: totalLoaned,
      previousValue: previousSnapshot.totalLoaned,
      series: toSparklinePoints(sparklineMonthKeys, totalLoanedSeries),
    },
    profitThisMonth: {
      currentValue: currentPortfolioMonthProfit,
      previousValue: previousPortfolioMonthProfit,
      series: toSparklinePoints(profitChartMonthKeys, portfolioProfitChartMonthlyFlows),
      insight: portfolioProfitAverageInsight,
    },
    roiRate: {
      currentValue: portfolioRoiRate,
      previousValue: previousCumulativeValue(portfolioRoiRateSeries),
      series: toSparklinePoints(sparklineMonthKeys, portfolioRoiRateSeries),
    },
    profitTotal: {
      currentValue: portfolioProfitTotal,
      previousValue: previousCumulativeValue(portfolioProfitTotalSeries),
      series: toSparklinePoints(sparklineMonthKeys, portfolioProfitTotalSeries),
      insight: portfolioProfitAverageInsight,
    },
    totalReceived: {
      currentValue: portfolioTotalReceived,
      previousValue: previousCumulativeValue(portfolioTotalReceivedSeries),
      series: toSparklinePoints(sparklineMonthKeys, portfolioTotalReceivedSeries),
    },
  };

  const upcomingDue = upcomingCandidates
    .filter((item) => item.status !== "ATRASADA")
    .sort((a, b) => {
      if (a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
      return a.debtorName.localeCompare(b.debtorName);
    })
    .map((item) => ({
      ...item,
      pixKey: env.PIX_KEY ?? null,
      paymentLink: env.PAYMENT_LINK ?? null,
    }));

  const overduePayments = upcomingCandidates
    .filter((item) => item.status === "ATRASADA")
    .sort((a, b) => {
      if (a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
      return a.debtorName.localeCompare(b.debtorName);
    })
    .map((item) => ({
      ...item,
      pixKey: env.PIX_KEY ?? null,
      paymentLink: env.PAYMENT_LINK ?? null,
    }));

  const openFinanceReceivableTransactions = openFinanceTransactions
    .filter((transaction) => transaction.type === FinanceTransactionType.INCOME);
  const openFinancePayableTransactions = openFinanceTransactions
    .filter((transaction) => transaction.type === FinanceTransactionType.EXPENSE);
  const includeOpenFinanceInCurrentMonth = (transactionDate: Date) => {
    const dateIso = dateToIso(transactionDate);
    return dateIso < todayIso || dateIso.slice(0, 7) === currentMonthKey;
  };
  const openFinanceReceivableMonthTransactions = openFinanceReceivableTransactions
    .filter((transaction) => includeOpenFinanceInCurrentMonth(transaction.date));
  const openFinancePayableMonthTransactions = openFinancePayableTransactions
    .filter((transaction) => includeOpenFinanceInCurrentMonth(transaction.date));
  const financeReceivableOpenTotal = openFinanceReceivableTransactions
    .reduce((sum, transaction) => sum + toSafeNumber(transaction.amount), 0);
  const financePayableOpenTotal = openFinancePayableTransactions
    .reduce((sum, transaction) => sum + toSafeNumber(transaction.amount), 0);
  const financeReceivableMonthTotal = openFinanceReceivableMonthTransactions
    .reduce((sum, transaction) => sum + toSafeNumber(transaction.amount), 0);
  const financePayableMonthTotal = openFinancePayableMonthTransactions
    .reduce((sum, transaction) => sum + toSafeNumber(transaction.amount), 0);
  const accountsReceivableTotal = receivableMonthLoanTotal + financeReceivableMonthTotal;
  const accountsPayableTotal = financePayableMonthTotal;
  const projectedBalance = cashBalance + accountsReceivableTotal - accountsPayableTotal;

  const receiptsTodayItems = upcomingCandidates
    .filter((item) => item.status === "VENCE_HOJE")
    .map((item) => ({
      id: `installment-${item.installmentId}`,
      source: "installment",
      title: `${item.debtorName} parcela ${item.installmentNumber}/${item.loanInstallmentsCount}`,
      subtitle: `Vencimento: ${formatDateDayMonthPtBr(new Date(`${item.dueDate}T00:00:00Z`))}`,
      typeLabel: "Parcela",
      moduleLabel: "Emprestimos",
      amount: item.amount,
      href: "/admin/installments.html?status=pending&due=today",
    }));

  const financeReceiptsToday = openFinanceReceivableTransactions
    .filter((transaction) => dateToIso(transaction.date) === todayIso)
    .map((transaction) => ({
      id: `finance-income-${transaction.id}`,
      source: "finance",
      title: transaction.description,
      subtitle: `Categoria: ${transaction.category}`,
      typeLabel: "Conta a receber",
      moduleLabel: "Financeiro",
      amount: toSafeNumber(transaction.amount),
      href: "/admin/contas-a-receber.html",
    }));

  const paymentsTodayItems = openFinancePayableTransactions
    .filter((transaction) => dateToIso(transaction.date) <= todayIso)
    .map((transaction) => {
      const dueDateIso = dateToIso(transaction.date);
      const isOverdue = dueDateIso < todayIso;

      return {
        id: `finance-expense-${transaction.id}`,
        title: transaction.description,
        subtitle: `Vencimento: ${formatDateDayMonthPtBr(transaction.date)} | Categoria: ${transaction.category}`,
        typeLabel: isOverdue ? "Conta vencida" : "Conta a pagar",
        moduleLabel: "Financeiro",
        amount: toSafeNumber(transaction.amount),
        href: "/admin/contas-a-pagar.html",
      };
    });

  const overdueIncomingFinance = openFinanceReceivableTransactions
    .filter((transaction) => dateToIso(transaction.date) < todayIso);

  const dueTodayOutgoingFinance = openFinancePayableTransactions
    .filter((transaction) => dateToIso(transaction.date) === todayIso);

  const overdueOutgoingFinance = openFinancePayableTransactions
    .filter((transaction) => dateToIso(transaction.date) < todayIso);

  const upcoming7OutgoingFinance = openFinancePayableTransactions
    .filter((transaction) => {
      const dateIso = dateToIso(transaction.date);
      return dateIso > todayIso && dateIso <= next7Iso;
    });

  const receiptsToday = [...receiptsTodayItems, ...financeReceiptsToday]
    .sort((a, b) => b.amount - a.amount);
  const paymentsToday = [...paymentsTodayItems]
    .sort((a, b) => b.amount - a.amount);
  const overdueIncomingCount = overduePayments.length + overdueIncomingFinance.length;
  const overdueIncomingValue = overduePayments.reduce((sum, item) => sum + item.amount, 0)
    + overdueIncomingFinance.reduce((sum, item) => sum + toSafeNumber(item.amount), 0);
  const dueTodayOutgoingCount = dueTodayOutgoingFinance.length;
  const dueTodayOutgoingValue = dueTodayOutgoingFinance
    .reduce((sum, item) => sum + toSafeNumber(item.amount), 0);
  const overdueOutgoingCount = overdueOutgoingFinance.length;
  const overdueOutgoingValue = overdueOutgoingFinance.reduce((sum, item) => sum + toSafeNumber(item.amount), 0);
  const upcoming7OutgoingCount = upcoming7OutgoingFinance.length;
  const upcoming7OutgoingValue = upcoming7OutgoingFinance
    .reduce((sum, item) => sum + toSafeNumber(item.amount), 0);

  const ranking = [...overdueByDebtor.entries()]
    .map(([debtorId, data]) => ({
      debtorId,
      debtorName: data.debtorName,
      totalOverdue: data.total,
      installmentsCount: data.count,
      href: `/admin/debtors.html?debtorId=${debtorId}`,
    }))
    .sort((a, b) => b.totalOverdue - a.totalOverdue)
    .slice(0, 3);

  const recentInstallmentPayments = payments
    .map((payment) => {
      const amount = toSafeNumber(payment.amount);
      if (amount <= 0) return null;

      const paymentIso = dateToIso(payment.paymentDate);
      const installment = payment.installmentId
        ? installmentById.get(payment.installmentId) ?? null
        : null;

      if (installment) {
        return {
          id: `payment-${payment.id}`,
          occurredAt: paymentIso,
          direction: "in" as const,
          amount,
          typeLabel: "Recebimento",
          moduleLabel: "Emprestimos",
          title: `${installment.client.name} parcela ${installment.installmentNumber}/${installment.loan.installmentsCount}`,
          subtitle: `Baixado em ${formatDateDayMonthPtBr(payment.paymentDate)}`,
          href: "/admin/installments.html?status=paid",
        };
      }

      return {
        id: `payment-${payment.id}`,
        occurredAt: paymentIso,
        direction: "in" as const,
        amount,
        typeLabel: "Recebimento",
        moduleLabel: "Emprestimos",
        title: `Pagamento #${payment.id}`,
        subtitle: `Baixado em ${formatDateDayMonthPtBr(payment.paymentDate)}`,
        href: "/admin/installments.html?status=paid",
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  const recentFinanceMovements = financeTransactions
    .filter((transaction) => transaction.category !== INSTALLMENT_PAYMENT_CATEGORY)
    .map((transaction) => {
      const meta = getFinanceMovementMeta(transaction);
      return {
        id: `finance-${transaction.id}`,
        occurredAt: dateToIso(transaction.date),
        direction: meta.direction,
        amount: toSafeNumber(transaction.amount),
        typeLabel: meta.typeLabel,
        moduleLabel: meta.moduleLabel,
        title: transaction.description,
        subtitle: `Categoria: ${transaction.category}`,
        href: meta.href,
      };
    });

  const sortedRecentMovements = [...recentInstallmentPayments, ...recentFinanceMovements]
    .sort((a, b) => {
      if (a.occurredAt !== b.occurredAt) return b.occurredAt.localeCompare(a.occurredAt);
      return b.id.localeCompare(a.id);
    });

  const recentMovementsTotalItems = sortedRecentMovements.length;
  const recentMovementsTotalPages = Math.max(1, Math.ceil(recentMovementsTotalItems / recentMovementsPageSize));
  const recentMovementsPage = Math.min(
    Math.max(requestedRecentMovementsPage, 1),
    recentMovementsTotalPages,
  );
  const recentMovementsStartIndex = (recentMovementsPage - 1) * recentMovementsPageSize;
  const recentMovements = sortedRecentMovements.slice(
    recentMovementsStartIndex,
    recentMovementsStartIndex + recentMovementsPageSize,
  );

  return res.json({
    meta: {
      generatedAt: new Date().toISOString(),
      timezone: timeZone,
      period,
      metric,
    },
    kpis: {
      cashBalance,
      cashAdjustmentNet,
      capitalInvested,
      totalLoaned,
      capitalAtRisk,
      lostPrincipal,
      lostReceivable,
      lostLoansCount: lostLoans.length,
      totalOriginated,
      totalToReceive,
      totalOpenReceivable,
      contractedInterestOutstanding,
      activeLoansCount,
      activeClientsCount,
      overdueInstallmentsCount,
      overdueClientsCount,
      accountsReceivableTotal,
      accountsPayableTotal,
      projectedBalance,
      financeReceivableOpenTotal,
      financePayableOpenTotal,
      financeReceivableMonthTotal,
      financePayableMonthTotal,
      receivableMonthLoanTotal,
      openReceivableFuture,
      openReceivableOverdue,
      totalReceived,
      receivedThisMonth,
      totalOverdue,
      profitThisMonth: currentMonthProfit,
      profitTotal,
      roiRate,
      ownerGain,
      ownerRoiRate,
      delinquencyRate,
    },
    portfolio: {
      kpis: {
        totalLoaned,
        capitalAtRisk,
        lostPrincipal,
        lostReceivable,
        lostLoansCount: lostLoans.length,
        totalOriginated,
        totalToReceive,
        totalOpenReceivable,
        openReceivableFuture,
        openReceivableOverdue,
        contractedInterestOutstanding,
        capitalInvested,
        activeLoansCount,
        activeClientsCount,
        overdueInstallmentsCount,
        overdueClientsCount,
        totalOverdue,
        totalReceived: portfolioTotalReceived,
        receivedThisMonth: portfolioReceivedThisMonth,
        profitThisMonth: currentPortfolioMonthProfit,
        profitTotal: portfolioProfitTotal,
        delinquencyRate,
        roiRate: portfolioRoiRate,
        ownerGain,
        ownerRoiRate,
      },
      chart: {
        points: portfolioChartPoints,
      },
      forecast: {
        points: forecastMonthKeys.map((month) => {
          const value = openByMonth.get(month) ?? 0;
          const principal = openPrincipalByMonth.get(month) ?? 0;
          return { month, label: monthLabel(month), value, principal, interest: round2(value - principal) };
        }),
      },
      evolution: {
        points: evolutionPoints,
      },
      kpiCards: portfolioKpiCards,
    },
    kpiCards,
    cashAdjustment: {
      added: ledgerAccumulator.cashAdded,
      withdrawn: ledgerAccumulator.cashWithdrawn,
      net: cashAdjustmentNet,
      last: latestCashAdjustment
        ? {
          id: latestCashAdjustment.id,
          type: latestCashAdjustment.type === FinanceTransactionType.INCOME ? "income" : "expense",
          amount: toSafeNumber(latestCashAdjustment.amount),
          date: dateToIso(latestCashAdjustment.date),
          description: latestCashAdjustment.description,
        }
        : null,
    },
    overviewSummary: {
      cashBalance: {
        value: cashBalance,
        note: "Disponivel agora",
        href: "/admin/dashboard.html",
      },
      accountsReceivable: {
        value: accountsReceivableTotal,
        loanValue: receivableMonthLoanTotal,
        financeValue: financeReceivableMonthTotal,
        itemsCount: receivableMonthLoanCount + openFinanceReceivableMonthTransactions.length,
        note: "Mes atual + atrasados",
        href: "/admin/contas-a-receber.html",
      },
      accountsPayable: {
        value: accountsPayableTotal,
        financeValue: financePayableMonthTotal,
        itemsCount: openFinancePayableMonthTransactions.length,
        note: "Mes atual + atrasados",
        href: "/admin/contas-a-pagar.html",
      },
      projectedBalance: {
        value: projectedBalance,
        note: "Caixa + entradas e saidas do mes",
        receivableValue: accountsReceivableTotal,
        payableValue: accountsPayableTotal,
        href: "/admin/visao-geral.html",
      },
    },
    dailySummary: {
      dueToday: {
        count: dueTodayCount,
        totalValue: dueTodayValue,
        href: "/admin/installments.html?status=pending&due=today",
      },
      overdue: {
        count: overdueInstallmentsCount,
        totalValue: totalOverdue,
        href: "/admin/installments.html?status=overdue",
      },
      overdueThisMonth: {
        count: overdueThisMonthCount,
        totalValue: overdueThisMonthValue,
        href: "/admin/installments.html?status=overdue&due=month",
      },
      next7Days: {
        count: next7Count,
        totalValue: next7Value,
        href: "/admin/installments.html?status=pending&due=next7",
      },
    },
    dailyOperations: {
      receiptsToday: {
        totalValue: receiptsToday.reduce((sum, item) => sum + item.amount, 0),
        items: receiptsToday,
      },
      paymentsToday: {
        totalValue: paymentsToday.reduce((sum, item) => sum + item.amount, 0),
        items: paymentsToday,
      },
      alerts: {
        dueTodayOutgoingCount,
        dueTodayOutgoingValue,
        overdueIncomingCount,
        overdueIncomingValue,
        overdueOutgoingCount,
        overdueOutgoingValue,
        upcoming7OutgoingCount,
        upcoming7OutgoingValue,
        incomingHref: "/admin/installments.html?status=overdue&due=month",
        outgoingHref: "/admin/contas-a-pagar.html",
      },
    },
    chart: {
      metric,
      period,
      points: chartPoints,
      hasData: hasChartData,
      emptyMessage: "Sem dados no periodo.",
    },
    recentMovements,
    recentMovementsPagination: {
      page: recentMovementsPage,
      pageSize: recentMovementsPageSize,
      totalItems: recentMovementsTotalItems,
      totalPages: recentMovementsTotalPages,
      hasPreviousPage: recentMovementsPage > 1,
      hasNextPage: recentMovementsPage < recentMovementsTotalPages,
    },
    upcomingDue,
    overduePayments,
    ranking,
  });
});

router.post("/cash-adjustments", async (req, res) => {
  const userId = Number(req.user?.sub);
  if (!Number.isFinite(userId)) {
    return res.status(401).json({ message: "Nao autenticado" });
  }

  const payload = cashAdjustmentCreateSchema.parse(req.body);
  const adjustmentType = payload.type === "income"
    ? FinanceTransactionType.INCOME
    : FinanceTransactionType.EXPENSE;
  const dateIso = payload.date ?? getIsoTodayInTimeZone(normalizeTimeZone(undefined));

  let created;
  try {
    created = await prisma.$transaction(async (tx) => {
      await lockFinancialOwner(tx, userId);
      await requireActiveAccount(tx, userId, payload.financialAccountId);
      if (adjustmentType === FinanceTransactionType.EXPENSE) await assertAvailableBalance(tx, userId, payload.financialAccountId, payload.amount);
      return tx.financeTransaction.create({
      data: {
        ownerUserId: userId,
        financialAccountId: payload.financialAccountId,
        type: adjustmentType,
        amount: payload.amount,
        category: CASH_ADJUSTMENT_CATEGORY,
        date: parseDateOnly(dateIso),
        description: payload.description.trim(),
        status: FinanceTransactionStatus.COMPLETED,
      },
      });
    });
  } catch (error) {
    if (isFinanceStorageUnavailableError(error)) {
      return res.status(503).json({
        message: "Modulo financeiro indisponivel. Execute as migracoes e reinicie o servico.",
      });
    }
    throw error;
  }

  return res.status(201).json({
    data: {
      id: created.id,
      type: created.type === FinanceTransactionType.INCOME ? "income" : "expense",
      amount: toSafeNumber(created.amount),
      date: dateToIso(created.date),
      description: created.description,
    },
  });
});

export { router as dashboardRoutes };





