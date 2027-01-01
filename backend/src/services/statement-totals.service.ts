import { FinanceTransactionType, type Prisma, type PrismaClient } from "@prisma/client";
import { dateToIso } from "../lib/date-time";
import { INTERNAL_TRANSFER_CATEGORY, TRANSFER_REVERSAL_CATEGORY } from "../lib/financial-accounts";

export function statementFilters(base: Prisma.FinanceTransactionWhereInput, hideTransfers: boolean): Prisma.FinanceTransactionWhereInput {
  if (!hideTransfers) return base;
  // Estornos não têm transferId. Preserve também qualquer filtro de categoria da busca.
  return {
    AND: [base, { transferId: null, category: { notIn: [INTERNAL_TRANSFER_CATEGORY, TRANSFER_REVERSAL_CATEGORY] } }],
  };
}

export async function statementTotals(db: PrismaClient, where: Prisma.FinanceTransactionWhereInput) {
  const groups = await db.financeTransaction.groupBy({
    by: ["date", "type"],
    where,
    _sum: { amount: true },
  });
  return sumStatementAmounts(groups.map((row) => ({
    date: row.date,
    type: row.type === FinanceTransactionType.INCOME ? "income" : "expense",
    amount: Number(row._sum.amount),
  })));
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
