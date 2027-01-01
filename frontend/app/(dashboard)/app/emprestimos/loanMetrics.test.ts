import assert from "node:assert/strict";
import test from "node:test";
import { getLoanMetrics } from "./loanMetrics";

const installment = {
  amount: 600, principal: 500, interest: 100, lateFee: 0,
  number: 1, paid: 0, outstanding: 600, overdue: false,
};

test("desconta pagamentos parciais e separa o saldo vencido do saldo total", () => {
  const result = getLoanMetrics(1000, 1200, 2, [
    { ...installment, paid: 200, outstanding: 400, overdue: true },
    { ...installment, number: 2 },
  ]);
  assert.deepEqual(result, { active: 1, capital: 83333, balance: 100000, overdue: 40000 });
});

test("não conta contratos sem saldo e não desconta um recebimento duas vezes", () => {
  const closed = { active: 0, capital: 0, balance: 0, overdue: 0 };
  assert.deepEqual(getLoanMetrics(500, 600, 1, []), closed);
  assert.deepEqual(getLoanMetrics(500, 600, 1, [{ ...installment, outstanding: 0 }]), closed);
  assert.deepEqual(
    getLoanMetrics(500, 600, 1, [{ ...installment, outstanding: null, paid: 200 }]),
    getLoanMetrics(500, 600, 1, [{ ...installment, outstanding: 400, paid: 200 }]),
  );
});

test("contratos antigos preservam os centavos restantes na última parcela", () => {
  const last = {
    ...installment, principal: null, interest: null, number: 3,
    amount: "40.02", outstanding: "40.02",
  };
  assert.deepEqual(getLoanMetrics(100, 120, 3, [last]), {
    active: 1, capital: 3334, balance: 4002, overdue: 0,
  });
});
