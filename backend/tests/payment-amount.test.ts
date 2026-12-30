import "express-async-errors";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import { after, before, test } from "node:test";
import type { PrismaClient } from "@prisma/client";
import cookieParser from "cookie-parser";
import express from "express";
import { addDays, DEFAULT_TIME_ZONE, getIsoTodayInTimeZone } from "../src/lib/date-time";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!testDatabaseUrl || !new URL(testDatabaseUrl).pathname.startsWith("/credix_payment_amount_test_")) {
  throw new Error("TEST_DATABASE_URL deve apontar para um banco temporario de teste de pagamentos.");
}
process.env.DATABASE_URL = testDatabaseUrl;
process.env.JWT_SECRET = "payment-amount-test-secret-not-for-production";
process.env.NODE_ENV = "test";

let prisma: PrismaClient;
let server: Server | undefined;
let baseUrl: string;
let cookie: string;
let loanId: number;
let installmentId: number;
let financialAccountId: number;
const todayIso = getIsoTodayInTimeZone(DEFAULT_TIME_ZONE);

async function pay(amount: number, idempotencyKey = randomUUID()) {
  return fetch(`${baseUrl}/api/payments`, {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ loanId, installmentId, financialAccountId, idempotencyKey, amount, paymentDate: todayIso, method: "PIX" }),
  });
}

before(async () => {
  ({ prisma } = require("../src/lib/prisma") as typeof import("../src/lib/prisma"));
  const { paymentsRoutes } = require("../src/routes/payments.routes") as typeof import("../src/routes/payments.routes");
  const { dashboardRoutes } = require("../src/routes/dashboard.routes") as typeof import("../src/routes/dashboard.routes");
  const { errorHandler } = require("../src/middleware/error-handler") as typeof import("../src/middleware/error-handler");
  const { createSession } = require("../src/lib/jwt") as typeof import("../src/lib/jwt");
  const { env } = require("../src/config/env") as typeof import("../src/config/env");

  const user = await prisma.user.create({
    data: { name: "Payment test", email: "payment-amount@test.invalid", passwordHash: "test-only" },
  });
  cookie = `${env.COOKIE_NAME}=${(await createSession(user.id)).token}`;
  financialAccountId = (await prisma.financialAccount.findFirstOrThrow({ where: { ownerUserId: user.id, isOriginal: true } })).id;
  const client = await prisma.client.create({ data: { ownerUserId: user.id, name: "Client", phone: "11999999999" } });
  const loan = await prisma.loan.create({
    data: {
      ownerUserId: user.id, clientId: client.id, principalAmount: 100.01, totalAmount: 100.01,
      interestRate: 0, installmentsCount: 1, startDate: new Date("2099-01-01"),
      firstDueDate: new Date("2099-02-01"), dueDate: new Date("2099-02-01"),
    },
  });
  loanId = loan.id;
  const installment = await prisma.installment.create({
    data: {
      ownerUserId: user.id, clientId: client.id, loanId, installmentNumber: 1,
      amount: 100.01, dueDate: new Date("2099-02-01"),
    },
  });
  installmentId = installment.id;

  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use("/api/payments", paymentsRoutes);
  app.use("/api/dashboard", dashboardRoutes);
  app.use(errorHandler);
  server = await new Promise<Server>((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (server) await new Promise<void>((resolve, reject) => server!.close((error) => error ? reject(error) : resolve()));
  await prisma?.$disconnect();
});

test("recusa valores acima do saldo e precisão inválida", async () => {
  for (const amount of [100.001, 100.02]) {
    const response = await pay(amount);
    assert.equal(response.status, 400);
    await response.json();
    assert.equal(await prisma.payment.count(), 0);
    assert.equal(await prisma.financeTransaction.count(), 0);
    const installment = await prisma.installment.findUniqueOrThrow({ where: { id: installmentId } });
    assert.equal(installment.status, "PENDENTE");
    assert.equal(installment.paymentDate, null);
  }
});

test("recusa pagamento com data futura", async () => {
  const response = await fetch(`${baseUrl}/api/payments`, {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({
      loanId,
      installmentId,
      financialAccountId,
      amount: 10,
      paymentDate: addDays(todayIso, 2),
      method: "PIX",
    }),
  });

  assert.equal(response.status, 400);
  assert.equal((await response.json()).message, "A data do pagamento não pode ser futura.");
  assert.equal(await prisma.payment.count(), 0);
  assert.equal(await prisma.financeTransaction.count(), 0);
});

test("aceita pagamento parcial e idempotência", async () => {
  const key = randomUUID();
  const response = await pay(40, key);
  assert.equal(response.status, 201);
  assert.equal((await pay(40, key)).status, 201);
  const payment = await prisma.payment.findFirstOrThrow({ where: { installmentId } });
  assert.equal(payment.amount.toString(), "40");
  const installment = await prisma.installment.findUniqueOrThrow({ where: { id: installmentId } });
  assert.equal(installment.status, "PENDENTE");
  assert.equal(await prisma.financeTransaction.count({ where: { ownerUserId: payment.ownerUserId } }), 1);
  assert.equal(await prisma.payment.count({ where: { installmentId } }), 1);
});

test("expoe recebido e saldo em aberto e protege parcela com pagamento parcial", async () => {
  const { getTableData } = require("../src/services/table-sync.service") as typeof import("../src/services/table-sync.service");
  const payment = await prisma.payment.findFirstOrThrow({ where: { installmentId } });
  const rows = await getTableData("installments", payment.ownerUserId);
  const row = rows.find((item) => Number(item.id) === installmentId);

  assert.ok(row);
  assert.equal(row.amount, 100.01);
  assert.equal(row.paid_amount, 40);
  assert.equal(row.outstanding_amount, 60.01);

  const response = await fetch(`${baseUrl}/api/payments/installments/${installmentId}`, {
    method: "DELETE",
    headers: { cookie },
  });
  assert.equal(response.status, 400);
  assert.equal(
    (await response.json()).message,
    "Nao e possivel excluir uma parcela com recebimentos. Estorne os pagamentos antes de excluir.",
  );
  assert.equal(await prisma.payment.count({ where: { installmentId } }), 1);
  assert.equal(await prisma.financeTransaction.count(), 1);
});

test("completa a parcela e recusa pagamento excedente", async () => {
  assert.equal((await pay(60.01)).status, 201);
  assert.equal((await prisma.installment.findUniqueOrThrow({ where: { id: installmentId } })).status, "PAGO");
  assert.equal(await prisma.payment.count({ where: { installmentId } }), 2);
  assert.equal(await prisma.financeTransaction.count(), 2);
  const payment = await prisma.payment.findFirstOrThrow({ where: { installmentId } });
  const { getTableData } = require("../src/services/table-sync.service") as typeof import("../src/services/table-sync.service");
  const rows = await getTableData("installments", payment.ownerUserId);
  const row = rows.find((item) => Number(item.id) === installmentId);
  assert.ok(row);
  assert.equal(row.paid_amount, 100.01);
  assert.equal(row.outstanding_amount, 0);
  assert.equal((await pay(1)).status, 400);
});

test("registra juros na baixa individual e restaura a parcela no estorno", async () => {
  const originalLoan = await prisma.loan.findUniqueOrThrow({ where: { id: loanId } });
  const loan = await prisma.loan.create({ data: {
    ownerUserId: originalLoan.ownerUserId, clientId: originalLoan.clientId,
    principalAmount: 100, totalAmount: 100, interestRate: 0,
    installmentsCount: 1, startDate: new Date("2099-01-01"),
    firstDueDate: new Date("2099-02-01"), dueDate: new Date("2099-02-01"),
  } });
  await prisma.financeTransaction.create({ data: {
    ownerUserId: originalLoan.ownerUserId, financialAccountId,
    type: "INCOME", amount: 100, category: "Ajuste de caixa",
    date: new Date("2099-01-01"), description: "Capital de teste", status: "COMPLETED",
  } });
  const installment = await prisma.installment.create({ data: {
    ownerUserId: originalLoan.ownerUserId, clientId: originalLoan.clientId,
    loanId: loan.id, installmentNumber: 1, amount: 100,
    principalAmount: 100, interestAmount: 0, dueDate: new Date("2099-02-01"),
  } });
  const idempotencyKey = randomUUID();
  const send = (amount: number, extraAmount: number) => fetch(`${baseUrl}/api/payments`, {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({
      loanId: loan.id, installmentId: installment.id, financialAccountId,
      idempotencyKey, amount, extraAmount, paymentDate: todayIso, method: "PIX",
    }),
  });

  assert.equal((await send(60, 10)).status, 400);
  assert.equal((await send(110, 10)).status, 201);
  assert.equal((await send(110, 10)).status, 201);
  assert.equal((await send(110, 5)).status, 409);
  assert.equal(await prisma.payment.count({ where: { installmentId: installment.id } }), 1);
  const paid = await prisma.installment.findUniqueOrThrow({ where: { id: installment.id } });
  const payment = await prisma.payment.findFirstOrThrow({ where: { installmentId: installment.id } });
  assert.equal(Number(paid.amount), 110);
  assert.equal(Number(paid.interestAmount), 10);
  assert.equal(Number(paid.lateFeeAmount), 10);
  assert.equal(paid.status, "PAGO");
  assert.equal(Number(payment.amount), 110);
  assert.equal(Number(payment.lateFeeAmount), 10);
  const receipt = await prisma.financeTransaction.findFirstOrThrow({ where: { requestKey: idempotencyKey } });
  assert.equal(Number(receipt.amount), 110);

  const revert = await fetch(`${baseUrl}/api/payments/installments/${installment.id}/revert`, {
    method: "POST", headers: { cookie },
  });
  assert.equal(revert.status, 200, JSON.stringify(await revert.json()));
  const restored = await prisma.installment.findUniqueOrThrow({ where: { id: installment.id } });
  assert.equal(Number(restored.amount), 100);
  assert.equal(Number(restored.interestAmount), 0);
  assert.equal(Number(restored.lateFeeAmount), 0);
  assert.equal(restored.status, "PENDENTE");
});

test("divide o acréscimo entre empréstimos do mesmo cliente e registra um recebimento por parcela", async () => {
  const ownerUserId = (await prisma.loan.findUniqueOrThrow({ where: { id: loanId } })).ownerUserId;
  const clientId = (await prisma.loan.findUniqueOrThrow({ where: { id: loanId } })).clientId;
  const ids: number[] = [];
  const loanIds: number[] = [];
  for (let index = 0; index < 4; index++) {
    const loan = await prisma.loan.create({ data: {
      ownerUserId, clientId, principalAmount: 750, totalAmount: 750, interestRate: 0,
      installmentsCount: 1, startDate: new Date("2099-01-01"),
      firstDueDate: new Date("2099-03-01"), dueDate: new Date("2099-03-01"),
    } });
    loanIds.push(loan.id);
    const installment = await prisma.installment.create({ data: {
      ownerUserId, clientId, loanId: loan.id, installmentNumber: 1,
      amount: 750, principalAmount: 750, interestAmount: 0, dueDate: new Date("2099-03-01"),
    } });
    ids.push(installment.id);
  }
  const key = randomUUID();
  const body = { installmentIds: ids, financialAccountId, extraAmount: 1000, paymentDate: todayIso, method: "PIX", idempotencyKey: key };
  const send = (payload: typeof body) => fetch(`${baseUrl}/api/payments/bulk`, {
    method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(payload),
  });

  const invalid = await send({ ...body, installmentIds: [ids[0], installmentId] });
  assert.equal(invalid.status, 400);
  assert.equal(await prisma.payment.count({ where: { installmentId: ids[0] } }), 0);

  const [response, concurrentResponse] = await Promise.all([send(body), send(body)]);
  assert.equal(response.status, 201);
  assert.equal(concurrentResponse.status, 201);
  const result = await response.json();
  assert.equal(result.data.paymentIds.length, 4);
  assert.equal((await send(body)).status, 201);
  assert.equal(await prisma.payment.count({ where: { installmentId: { in: ids } } }), 4);
  const installments = await prisma.installment.findMany({ where: { id: { in: ids } }, orderBy: { id: "asc" } });
  const payments = await prisma.payment.findMany({ where: { installmentId: { in: ids } }, orderBy: { installmentId: "asc" } });
  assert.ok(installments.every((item) => Number(item.amount) === 1000 && Number(item.lateFeeAmount) === 250 && item.status === "PAGO"));
  assert.ok(payments.every((payment) => Number(payment.amount) === 1000 && Number(payment.lateFeeAmount) === 250));
  assert.equal(await prisma.financeTransaction.count({ where: { ownerUserId, requestKey: { startsWith: key } } }), 4);
  assert.ok((await prisma.loan.findMany({ where: { id: { in: loanIds } } })).every((loan) => Number(loan.totalAmount) === 750 && loan.status === "QUITADO"));

  const revert = await fetch(`${baseUrl}/api/payments/installments/${ids[0]}/revert`, { method: "POST", headers: { cookie } });
  assert.equal(revert.status, 200);
  const restored = await prisma.installment.findUniqueOrThrow({ where: { id: ids[0] } });
  assert.equal(Number(restored.amount), 750);
  assert.equal(Number(restored.lateFeeAmount), 0);
  assert.equal(Number(restored.interestAmount), 0);
  assert.equal(restored.status, "PENDENTE");
});

test("divide centavos restantes de forma estável", () => {
  const { splitExtraCents } = require("../src/lib/bulk-payment") as typeof import("../src/lib/bulk-payment");
  assert.deepEqual([...splitExtraCents(100001, [4, 2, 3, 1])], [[1, 25001], [2, 25000], [3, 25000], [4, 25000]]);
});

async function createBulkPair(due: string) {
  const { ownerUserId, clientId } = await prisma.loan.findUniqueOrThrow({ where: { id: loanId } });
  const dueDate = new Date(due);
  const ids: number[] = [];
  // Cria o contrato mais recente primeiro para testar a prioridade pela data de início.
  for (const [amount, days] of [[500, 30], [1000, 32]]) {
    const loan = await prisma.loan.create({ data: {
      ownerUserId, clientId, principalAmount: amount, totalAmount: amount, interestRate: 0,
      installmentsCount: 1, startDate: new Date(addDays(due, -days)), firstDueDate: dueDate, dueDate,
      installments: { create: { ownerUserId, clientId, installmentNumber: 1, amount, dueDate } },
    }, include: { installments: true } });
    ids.push(loan.installments[0].id);
  }
  return ids;
}

function receiveBulk(installmentIds: number[], amount: number, idempotencyKey = randomUUID(), extraAmount = 0) {
  return fetch(`${baseUrl}/api/payments/bulk`, {
    method: "POST", headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ installmentIds, amount, financialAccountId, extraAmount, paymentDate: todayIso, method: "PIX", idempotencyKey }),
  });
}

test("recebe 1.200 de 1.500 pelo contrato mais antigo e mantém apenas 300 em atraso até a quitação", async () => {
  const ids = await createBulkPair(addDays(todayIso, -1));
  const key = randomUUID();
  const response = await receiveBulk(ids, 1200, key);
  assert.equal(response.status, 201);
  assert.equal((await receiveBulk([...ids].reverse(), 1200, key)).status, 201);
  const rows = await prisma.installment.findMany({
    where: { id: { in: ids } }, include: { payments: true, loan: true }, orderBy: { loan: { startDate: "asc" } },
  });
  assert.deepEqual(rows.map((row) => row.payments.map((payment) => Number(payment.amount))), [[1000], [200]]);
  assert.deepEqual(rows.map((row) => row.status), ["PAGO", "ATRASADO"]);
  assert.deepEqual(rows.map((row) => row.loan.status), ["QUITADO", "ATRASADO"]);
  assert.equal(rows[1].paymentDate, null);
  const entries = await prisma.financeTransaction.findMany({ where: { requestKey: { startsWith: key } }, orderBy: { amount: "desc" } });
  assert.deepEqual(entries.map((entry) => Number(entry.amount)), [1000, 200]);
  const overdue = async () => {
    const dashboard = await fetch(`${baseUrl}/api/dashboard`, { headers: { cookie } });
    assert.equal(dashboard.status, 200);
    return (await dashboard.json()).overduePayments.filter((item: { installmentId: number }) => ids.includes(item.installmentId));
  };
  const pending = await overdue();
  assert.equal(pending.length, 1);
  assert.equal(pending[0].installmentId, ids[0]);
  assert.equal(pending[0].amount, 300);
  assert.equal((await receiveBulk([ids[0]], 300)).status, 201);
  assert.deepEqual(await overdue(), []);
});

test("lote parcial preserva parcelas não atingidas, valida o saldo e permite completar os centavos", async () => {
  const ids = await createBulkPair(addDays(todayIso, 3));
  for (const value of [0, -1, 0.000000001, 0.001, 1500.01]) {
    assert.equal((await receiveBulk(ids, value)).status, 400);
  }
  assert.equal((await receiveBulk(ids, 1200, randomUUID(), 10)).status, 400);
  const key = randomUUID();
  const responses = await Promise.all([receiveBulk(ids, 999.99, key), receiveBulk(ids, 999.99, key)]);
  assert.deepEqual(responses.map((response) => response.status), [201, 201]);
  assert.equal((await receiveBulk(ids, 999, key)).status, 409);
  assert.equal((await receiveBulk([ids[1]], 999.99, key)).status, 409);
  const payments = await prisma.payment.findMany({ where: { installmentId: { in: ids } } });
  assert.deepEqual(payments.map((payment) => [payment.installmentId, Number(payment.amount)]), [[ids[1], 999.99]]);
  const partial = await prisma.installment.findUniqueOrThrow({ where: { id: ids[1] } });
  assert.equal(partial.status, "PENDENTE");
  assert.equal(partial.paymentDate, null);
  assert.equal((await receiveBulk(ids, 500.02)).status, 400);
  assert.equal((await receiveBulk(ids, 500.01)).status, 201);
  assert.equal(await prisma.installment.count({ where: { id: { in: ids }, status: "PAGO" } }), 2);
  await prisma.financeTransaction.create({ data: {
    ownerUserId: partial.ownerUserId, financialAccountId, amount: 1500, type: "INCOME", status: "COMPLETED",
    date: new Date(todayIso), category: "Ajuste de caixa", description: "Saldo para estorno",
  } });
  const revert = await fetch(`${baseUrl}/api/payments/installments/${ids[1]}/revert`, { method: "POST", headers: { cookie } });
  assert.equal(revert.status, 200, await revert.text());
  assert.equal((await receiveBulk(ids, 999.99, key)).status, 409);
  assert.equal(await prisma.payment.count({ where: { installmentId: ids[1] } }), 0);
});

test("recusa lotes acima do limite e desfaz o lote se uma parcela já estiver paga", async () => {
  const base = await prisma.loan.findUniqueOrThrow({ where: { id: loanId } });
  const loan = await prisma.loan.create({ data: {
    ownerUserId: base.ownerUserId, clientId: base.clientId, principalAmount: 200,
    totalAmount: 200, interestRate: 0, installmentsCount: 2,
    startDate: new Date("2099-01-01"), firstDueDate: new Date("2099-05-01"),
    dueDate: new Date("2099-05-01"),
    installments: { create: [1, 2].map((number) => ({
      ownerUserId: base.ownerUserId, clientId: base.clientId,
      installmentNumber: number, amount: 100, principalAmount: 100, interestAmount: 0,
      dueDate: new Date("2099-05-01"), status: number === 2 ? "PAGO" as const : "PENDENTE" as const,
    })) },
  }, include: { installments: { orderBy: { id: "asc" } } } });
  const ids = loan.installments.map((item) => item.id);
  const transactionCountBefore = await prisma.financeTransaction.count();
  const send = (installmentIds: number[]) => fetch(`${baseUrl}/api/payments/bulk`, {
    method: "POST", headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ installmentIds, financialAccountId, extraAmount: 10,
      paymentDate: todayIso, method: "PIX", idempotencyKey: randomUUID() }),
  });
  assert.equal((await send(Array.from({ length: 31 }, (_,index) => index + 1))).status, 400);
  assert.equal((await send([ids[0], 2147483647])).status, 404);
  assert.equal((await send(ids)).status, 409);
  const unchanged = await prisma.installment.findUniqueOrThrow({ where: { id: ids[0] } });
  assert.equal(unchanged.status, "PENDENTE");
  assert.equal(Number(unchanged.amount), 100);
  assert.equal(Number(unchanged.lateFeeAmount), 0);
  assert.equal(await prisma.payment.count({ where: { installmentId: { in: ids } } }), 0);
  assert.equal(await prisma.financeTransaction.count(), transactionCountBefore);
});

test("recebe o saldo restante de uma parcela parcial junto com outra parcela", async () => {
  const base = await prisma.loan.findUniqueOrThrow({ where: { id: loanId } });
  const ids: number[] = [];
  for (let index = 0; index < 2; index++) {
    const loan = await prisma.loan.create({ data: {
      ownerUserId: base.ownerUserId, clientId: base.clientId, principalAmount: 500, totalAmount: 500,
      interestRate: 0, installmentsCount: 1, startDate: new Date("2099-01-01"),
      firstDueDate: new Date("2099-04-01"), dueDate: new Date("2099-04-01"),
    } });
    const installment = await prisma.installment.create({ data: {
      ownerUserId: base.ownerUserId, clientId: base.clientId, loanId: loan.id,
      installmentNumber: 1, amount: 500, principalAmount: 500, interestAmount: 0, dueDate: new Date("2099-04-01"),
    } });
    ids.push(installment.id);
  }
  const firstLoanId = (await prisma.installment.findUniqueOrThrow({ where: { id: ids[0] } })).loanId;
  const partial = await fetch(`${baseUrl}/api/payments`, { method: "POST", headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ loanId: firstLoanId, installmentId: ids[0], financialAccountId,
      amount: 200, paymentDate: todayIso, method: "PIX", idempotencyKey: randomUUID() }) });
  assert.equal(partial.status, 201);
  const group = await fetch(`${baseUrl}/api/payments/bulk`, { method: "POST", headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ installmentIds: ids, financialAccountId, extraAmount: 100,
      paymentDate: todayIso, method: "PIX", idempotencyKey: randomUUID() }) });
  assert.equal(group.status, 201);
  const rows = await prisma.installment.findMany({ where: { id: { in: ids } }, include: { payments: true }, orderBy: { id: "asc" } });
  assert.deepEqual(rows.map((row) => Number(row.amount)), [550, 550]);
  assert.deepEqual(rows.map((row) => row.payments.reduce((sum, payment) => sum + Number(payment.amount), 0)), [550, 550]);
  assert.deepEqual(rows.map((row) => Number(row.lateFeeAmount)), [50, 50]);
});
