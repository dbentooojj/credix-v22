import assert from "node:assert/strict";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import { INTERNAL_TRANSFER_CATEGORY, TRANSFER_REVERSAL_CATEGORY } from "../lib/financial-accounts";
import { statementBalances, statementFilters, statementPagination, statementTotals, sumStatementAmounts } from "./statement-totals.service";

const base = { ownerUserId: 7, category: { contains: "parcela" } };
const withoutTransfers = {
  transferId: null,
  category: { notIn: [INTERNAL_TRANSFER_CATEGORY, TRANSFER_REVERSAL_CATEGORY] },
};

test("consolidado exclui transferências e estornos apenas quando solicitado", () => {
  assert.deepEqual(statementFilters(base, false), base);
  assert.deepEqual(statementFilters(base, true), { AND: [base, withoutTransfers] });
});

test("conta individual preserva os demais filtros ao alternar transferências", () => {
  const account = { ...base, financialAccountId: 4 };
  assert.deepEqual(statementFilters(account, false), account);
  assert.deepEqual(statementFilters(account, true), { AND: [account, withoutTransfers] });
});

test("calcula saldos por dia e por período em centavos", () => {
  const date = new Date("2027-01-01");
  const result = sumStatementAmounts([
    { date, type: "income", amount: 230.10 },
    { date, type: "expense", amount: 30.11 },
    { date: new Date("2027-01-02"), type: "expense", amount: 0.20 },
  ]);
  assert.deepEqual(result, {
    incomeCents: 23010,
    expenseCents: 3031,
    dailyCents: { "2027-01-01": 19999, "2027-01-02": -20 },
  });
});

test("a página inclui o dia inteiro mesmo quando a 20ª movimentação cai entre entradas e saídas", async () => {
  const group = (day: string, type: string, count: number, amount: number) => ({
    date: new Date(day), type, _count: { _all: count }, _sum: { amount },
  });
  const db = {
    financeTransaction: {
      groupBy: async () => [
        group("2026-12-02", "INCOME", 16, 2500),
        group("2026-12-01", "INCOME", 6, 9030),
        group("2026-12-01", "EXPENSE", 2, 200),
        group("2026-11-30", "EXPENSE", 3, 900),
      ],
    },
  } as unknown as Prisma.TransactionClient;
  const { dailyCounts, dailyCents } = await statementTotals(db, base);
  assert.deepEqual(dailyCounts, [16, 8, 3]);
  assert.equal(dailyCents["2026-12-01"], 883000);
  assert.deepEqual(statementPagination(dailyCounts, 1, 20, true), { total: 27, totalPages: 2, offset: 0, take: 24 });
  assert.deepEqual(statementPagination(dailyCounts, 2, 20, true), { total: 27, totalPages: 2, offset: 24, take: 3 });
});

test("dias longos e limites exatos não duplicam lançamentos nem criam uma página vazia", () => {
  const counts = [45, 10, 10, 20];
  assert.deepEqual(statementPagination(counts, 1, 20, true), { total: 85, totalPages: 3, offset: 0, take: 45 });
  assert.deepEqual(statementPagination(counts, 2, 20, true), { total: 85, totalPages: 3, offset: 45, take: 20 });
  assert.deepEqual(statementPagination(counts, 3, 20, true), { total: 85, totalPages: 3, offset: 65, take: 20 });
  assert.deepEqual(statementPagination([], 1, 20, true), { total: 0, totalPages: 0, offset: 0, take: 0 });
});

test("a prévia compacta da carteira continua limitada a cinco movimentações", () => {
  assert.deepEqual(statementPagination([24, 2], 1, 5, false), { total: 26, totalPages: 6, offset: 0, take: 5 });
});

function balanceDatabase(before: number, income: number, expense: number) {
  const queries: Prisma.FinanceTransactionWhereInput[] = [];
  const db = {
    financeTransaction: {
      groupBy: async ({ where }: { where: Prisma.FinanceTransactionWhereInput }) => {
        queries.push(where);
        if (where.date && typeof where.date === "object" && "lt" in where.date) {
          return [{ type: "INCOME", _sum: { amount: before } }];
        }
        return [
          { type: "INCOME", _sum: { amount: income }, date: new Date("2027-01-02") },
          { type: "EXPENSE", _sum: { amount: expense }, date: new Date("2027-01-30") },
        ].filter(row => row._sum.amount);
      },
    },
  } as unknown as Prisma.TransactionClient;
  return { db, queries };
}

test("saldos usam apenas o titular, a conta, as datas e os lançamentos concluídos", async () => {
  const { db, queries } = balanceDatabase(5012, 255, 1300);
  const scope = { ownerUserId: 7, financialAccountId: 4, status: "COMPLETED" };
  const startDate = "2027-01-01";
  const endDate = "2027-01-31";
  const balances = await statementBalances(db, 7, {
    accountId: 4, startDate, endDate, type: "income", search: "cliente", category: "parcela", hideTransfers: true,
  });
  assert.deepEqual(queries, [
    { ...scope, date: { lt: new Date(startDate) } },
    { ...scope, date: { gte: new Date(startDate), lte: new Date(endDate) } },
  ]);
  assert.equal(balances.openingBalance, 5012);
  assert.equal(balances.closingBalance, 3967);
  assert.deepEqual(balances.dailyClosingBalances, { "2027-01-02": 5267, "2027-01-30": 3967 });
  assert.equal(balances.filtered, true);
});

test("histórico consolidado parte de zero e pode fechar negativo", async () => {
  const { db, queries } = balanceDatabase(10, 0.1, 0.3);
  const all = await statementBalances(db, 7, { hideTransfers: true });
  assert.deepEqual(queries, [{ ownerUserId: 7, status: "COMPLETED", date: {} }]);
  assert.deepEqual(all, {
    openingBalance: 0, closingBalance: -0.2, filtered: false, firstDate: "2027-01-02", lastDate: "2027-01-30",
    dailyClosingBalances: { "2027-01-02": 0.1, "2027-01-30": -0.2 },
  });
});

test("período sem lançamentos mantém o saldo anterior mesmo com transferências ocultas", async () => {
  const { db } = balanceDatabase(15.37, 0, 0);
  const balances = await statementBalances(db, 7, { accountId: 4, startDate: "2027-02-01", hideTransfers: true });
  assert.equal(balances.openingBalance, 15.37);
  assert.equal(balances.closingBalance, 15.37);
  assert.deepEqual(balances.dailyClosingBalances, {});
  assert.equal(balances.filtered, true);
});
