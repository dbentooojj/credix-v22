import { FinanceTransactionType, type Prisma } from "@prisma/client";
import { dateToIso } from "../lib/date-time";
import { INTERNAL_TRANSFER_CATEGORY, TRANSFER_REVERSAL_CATEGORY } from "../lib/financial-accounts";

export function statementFilters(base: Prisma.FinanceTransactionWhereInput, hideTransfers: boolean): Prisma.FinanceTransactionWhereInput {
  if (!hideTransfers) return base;
  // Estornos não têm transferId. Preserve também qualquer filtro de categoria da busca.
  return {
    AND: [base, { transferId: null, category: { notIn: [INTERNAL_TRANSFER_CATEGORY, TRANSFER_REVERSAL_CATEGORY] } }],
  };
}

type StatementScope = {
  accountId?: number;
  startDate?: string;
  endDate?: string;
  type?: string;
  category?: string;
  search?: string;
  hideTransfers: boolean;
};

// A busca e os filtros da lista nunca limitam o histórico usado nos saldos de caixa.
export async function statementBalances(db: Prisma.TransactionClient, ownerUserId: number, scope: StatementScope) {
  const { accountId, startDate, endDate } = scope;
  const account = {
    ownerUserId,
    status: "COMPLETED" as const,
    ...(accountId ? { financialAccountId: accountId } : {}),
  };
  const signedCents = (row: { type: FinanceTransactionType; _sum: { amount: Prisma.Decimal | null } }) => {
    const cents = Math.round(Number(row._sum.amount) * 100);
    return row.type === FinanceTransactionType.INCOME ? cents : -cents;
  };
  const before = startDate ? await db.financeTransaction.groupBy({
    by: ["type"],
    where: { ...account, date: { lt: new Date(startDate) } },
    _sum: { amount: true },
  }) : [];
  const period = await db.financeTransaction.groupBy({
    by: ["date", "type"],
    orderBy: { date: "asc" },
    where: {
      ...account,
      date: {
        ...(startDate ? { gte: new Date(startDate) } : {}),
        ...(endDate ? { lte: new Date(endDate) } : {}),
      },
    },
    _sum: { amount: true },
  });
  const opening = before.reduce((total, row) => total + signedCents(row), 0);
  let balance = opening;
  const dailyClosingBalances: Record<string, number> = {};
  for (const row of period) {
    balance += signedCents(row);
    dailyClosingBalances[dateToIso(row.date)] = balance / 100;
  }
  return {
    openingBalance: opening / 100,
    closingBalance: balance / 100,
    dailyClosingBalances,
    filtered: Boolean(scope.type || scope.category || scope.search || (accountId && scope.hideTransfers)),
    firstDate: period.length ? dateToIso(period[0].date) : undefined,
    lastDate: period.length ? dateToIso(period[period.length - 1].date) : undefined,
  };
}

export async function statementTotals(db: Prisma.TransactionClient, where: Prisma.FinanceTransactionWhereInput) {
  const groups = await db.financeTransaction.groupBy({
    by: ["date", "type"],
    where,
    orderBy: { date: "desc" },
    _count: { _all: true },
    _sum: { amount: true },
  });
  const counts = new Map<string, number>();
  for (const row of groups) {
    const day = dateToIso(row.date);
    counts.set(day, (counts.get(day) ?? 0) + row._count._all);
  }
  const totals = sumStatementAmounts(groups.map((row) => ({
    date: row.date,
    type: row.type === FinanceTransactionType.INCOME ? "income" : "expense",
    amount: Number(row._sum.amount),
  })));
  return { ...totals, dailyCounts: Array.from(counts.values()) };
}

// As contagens seguem a mesma ordem decrescente de data da consulta das movimentações.
export function statementPagination(dailyCounts: number[], page: number, pageSize: number, keepDaysTogether: boolean) {
  const total = dailyCounts.reduce((sum, count) => sum + count, 0);
  if (!keepDaysTogether) {
    return { total, totalPages: Math.ceil(total / pageSize), offset: (page - 1) * pageSize, take: pageSize };
  }

  // Atingido o tamanho desejado, só começamos outra página na próxima data.
  const offsets = [0];
  let end = 0;
  for (const count of dailyCounts) {
    end += count;
    if (end - offsets[offsets.length - 1] >= pageSize) offsets.push(end);
  }
  if (offsets[offsets.length - 1] !== total) offsets.push(total);
  const offset = offsets[page - 1] ?? total;
  return { total, totalPages: offsets.length - 1, offset, take: (offsets[page] ?? total) - offset };
}

export function sumStatementAmounts(rows: { date: Date; type: "income" | "expense"; amount: number }[]) {
  let incomeCents = 0;
  let expenseCents = 0;
  const dailyCents: Record<string, number> = {};
  for (const row of rows) {
    const day = dateToIso(row.date);
    const cents = Math.round(row.amount * 100);
    const income = row.type === "income";
    if (income) incomeCents += cents;
    else expenseCents += cents;
    dailyCents[day] = (dailyCents[day] ?? 0) + (income ? cents : -cents);
  }
  return { incomeCents, expenseCents, dailyCents };
}
