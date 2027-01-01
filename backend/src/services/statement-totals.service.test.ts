import assert from "node:assert/strict";
import test from "node:test";
import { INTERNAL_TRANSFER_CATEGORY, TRANSFER_REVERSAL_CATEGORY } from "../lib/financial-accounts";
import { statementFilters, sumStatementAmounts } from "./statement-totals.service";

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
