import assert from "node:assert/strict";
import test from "node:test";
import { computeWriteOffAmounts, planLoanReactivation } from "./loan-write-off";

test("baixa apenas o saldo aberto e preserva pagamentos parciais", () => {
  const result = computeWriteOffAmounts(300, 3, [
    { id: 1, installmentNumber: 1, amount: 120, principalAmount: 100, interestAmount: 20, paidAmount: 120 },
    { id: 2, installmentNumber: 2, amount: 120, principalAmount: 100, interestAmount: 20, paidAmount: 60 },
    { id: 3, installmentNumber: 3, amount: 120, principalAmount: 100, interestAmount: 20, paidAmount: 0 },
  ]);

  assert.deepEqual(result.installmentIds, [2, 3]);
  assert.equal(result.receivable, 180);
  assert.equal(result.principal, 150);
});

test("reconstitui a parte principal de parcelas antigas sem desdobramento", () => {
  const result = computeWriteOffAmounts(100, 2, [
    { id: 1, installmentNumber: 1, amount: 60, principalAmount: null, interestAmount: null, paidAmount: 0 },
    { id: 2, installmentNumber: 2, amount: 60, principalAmount: null, interestAmount: null, paidAmount: 30 },
  ]);

  assert.equal(result.receivable, 90);
  assert.equal(result.principal, 75);
});

test("reativa apenas parcelas perdidas e preserva as já pagas", () => {
  const result = planLoanReactivation([
    { id: 1, status: "PAGO", dueDate: new Date("2026-11-01T00:00:00.000Z") },
    { id: 2, status: "PERDIDA", dueDate: new Date("2026-11-30T00:00:00.000Z") },
    { id: 3, status: "PERDIDA", dueDate: new Date("2026-12-01T00:00:00.000Z") },
    { id: 4, status: "PERDIDA", dueDate: new Date("2026-12-10T00:00:00.000Z") },
  ], "2026-12-01");

  assert.deepEqual(result.overdueIds, [2]);
  assert.deepEqual(result.pendingIds, [3, 4]);
  assert.equal(result.hasOverdue, true);
});

test("empréstimo reativado sem parcelas vencidas fica em dia", () => {
  const result = planLoanReactivation([
    { id: 1, status: "PAGO", dueDate: new Date("2026-11-01T00:00:00.000Z") },
    { id: 2, status: "PERDIDA", dueDate: new Date("2026-12-01T00:00:00.000Z") },
  ], "2026-12-01");

  assert.deepEqual(result.overdueIds, []);
  assert.deepEqual(result.pendingIds, [2]);
  assert.equal(result.hasOverdue, false);
});
