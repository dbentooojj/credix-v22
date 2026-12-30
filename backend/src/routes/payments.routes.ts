import {
  InstallmentStatus,
  LoanStatus,
  PaymentMethod,
  Prisma,
} from "@prisma/client";
import { Router } from "express";
import {
  deleteInstallmentIncomeTransaction,
  upsertInstallmentIncomeTransaction,
} from "../lib/installment-income-transaction";
import { DEFAULT_TIME_ZONE, getIsoTodayInTimeZone, isDateBeforeTodayInTimeZone } from "../lib/date-time";
import { AppError } from "../middleware/error-handler";
import { requireAuthApi } from "../middleware/auth";
import { prisma } from "../lib/prisma";
import { createBulkPaymentSchema, createPaymentSchema } from "../schemas/payments.schemas";
import { splitExtraCents } from "../lib/bulk-payment";
import { assertAvailableBalance, lockFinancialOwner, requireActiveAccount } from "../lib/financial-accounts";

const router = Router();

function toDateOnly(input: string) {
  const raw = input.trim();
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match) {
    return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  }

  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    throw new AppError("Data de pagamento invalida", 400);
  }
  return parsed;
}

function readUserId(req: { user?: { sub?: string } }): number {
  const parsed = Number(req.user?.sub);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function readInstallmentId(raw: unknown): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new AppError("Parcela invalida", 400);
  }
  return Math.trunc(parsed);
}

async function refreshLoanStatus(tx: Prisma.TransactionClient, loanId: number, ownerUserId: number) {
  const loan = await tx.loan.findFirst({ where: { id: loanId, ownerUserId }, select: { status: true } });
  if (loan?.status === LoanStatus.PERDIDO) return;
  const installments = await tx.installment.findMany({
    where: { loanId, ownerUserId },
    select: { status: true, dueDate: true },
  });

  if (installments.length === 0) {
    await tx.loan.updateMany({
      where: { id: loanId, ownerUserId },
      data: { status: LoanStatus.PENDENTE },
    });
    return;
  }

  if (installments.every((i) => i.status === InstallmentStatus.PAGO)) {
    await tx.loan.updateMany({
      where: { id: loanId, ownerUserId },
      data: { status: LoanStatus.QUITADO },
    });
    return;
  }

  const hasOverdue = installments.some((i) => (
    i.status === InstallmentStatus.ATRASADO
    || (i.status !== InstallmentStatus.PAGO && isDateBeforeTodayInTimeZone(i.dueDate))
  ));

  await tx.loan.updateMany({
    where: { id: loanId, ownerUserId },
    data: { status: hasOverdue ? LoanStatus.ATRASADO : LoanStatus.EM_DIA },
  });
}

function isPaymentIdUniqueViolation(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  if (error.code !== "P2002") return false;

  const target = Array.isArray(error.meta?.target) ? error.meta.target : [];
  return target.includes("id");
}

async function syncPaymentIdSequence(db: { $executeRawUnsafe: (query: string, ...values: unknown[]) => Promise<unknown> }) {
  await db.$executeRawUnsafe(`
    SELECT setval(
      pg_get_serial_sequence('"Payment"', 'id'),
      COALESCE((SELECT MAX(id) FROM "Payment"), 0) + 1,
      false
    )
  `);
}

router.use(requireAuthApi);

router.get("/", async (req, res) => {
  const userId = readUserId(req);
  if (!Number.isFinite(userId)) {
    return res.status(401).json({ message: "Nao autenticado" });
  }

  const loanId = req.query.loanId ? Number(req.query.loanId) : undefined;

  const payments = await prisma.payment.findMany({
    where: {
      ownerUserId: userId,
      ...(loanId ? { loanId } : {}),
    },
    include: {
      loan: {
        select: {
          clientId: true,
        },
      },
    },
    orderBy: { paymentDate: "desc" },
  });

  return res.json({
    data: payments.map((payment) => ({
      id: payment.id,
      loanId: payment.loanId,
      installmentId: payment.installmentId,
      debtorId: payment.loan.clientId,
      amount: Number(payment.amount),
      lateFeeAmount: Number(payment.lateFeeAmount),
      paymentDate: payment.paymentDate.toISOString().slice(0, 10),
      method: payment.method,
      notes: payment.notes,
      createdAt: payment.createdAt,
    })),
  });
});

router.post("/bulk", async (req, res) => {
  const userId = readUserId(req);
  if (!Number.isFinite(userId)) return res.status(401).json({ message: "Nao autenticado" });
  const payload = createBulkPaymentSchema.parse(req.body);
  if (payload.paymentDate > getIsoTodayInTimeZone(DEFAULT_TIME_ZONE)) {
    throw new AppError("A data do pagamento não pode ser futura.", 400);
  }
  const paymentDate = toDateOnly(payload.paymentDate);
  const sortedIds = [...payload.installmentIds].sort((left, right) => left - right);
  const extraCents = Math.round(payload.extraAmount * 100);
  const feeById = splitExtraCents(extraCents, sortedIds);
  const receivedCents = payload.amount === undefined ? undefined : Math.round(payload.amount * 100);
  const prefix = `${payload.idempotencyKey}:`;
  // Um pagamento parcial pode acabar antes da última parcela selecionada.
  const batchKey = receivedCents === undefined ? prefix : `${prefix}${sortedIds.join(",")}:${receivedCents}:${extraCents}:`;

  const persist = () => prisma.$transaction(async (tx) => {
    await lockFinancialOwner(tx, userId);
    const repeated = await tx.payment.findMany({ where: { requestKey: { startsWith: prefix } }, orderBy: { id: "asc" } });
    if (repeated.length) {
      const sameAmount = receivedCents === undefined
        ? repeated.length === sortedIds.length
        : repeated.reduce((sum, payment) => sum + Math.round(Number(payment.amount) * 100), 0) === receivedCents;
      const valid = sameAmount && repeated.every((payment) => (
        payment.ownerUserId === userId
        && payment.installmentId !== null
        && payment.requestKey === `${batchKey}${payment.installmentId}`
        && sortedIds.includes(payment.installmentId)
        && Number(payment.lateFeeAmount) === (feeById.get(payment.installmentId) ?? 0) / 100
        && payment.financialAccountId === payload.financialAccountId
        && payment.paymentDate.toISOString().slice(0, 10) === payload.paymentDate
        && payment.method === payload.method
      ));
      if (!valid) throw new AppError("Chave de pagamento já utilizada.", 409);
      return repeated.map((payment) => payment.id);
    }
    if (await tx.financeTransaction.count({ where: { requestKey: { startsWith: prefix } } })) {
      throw new AppError("Pagamento desta chave já foi estornado.", 409);
    }

    await requireActiveAccount(tx, userId, payload.financialAccountId);
    const installments = await tx.installment.findMany({
      where: { id: { in: sortedIds }, ownerUserId: userId },
      orderBy: [{ loan: { startDate: "asc" } }, { loanId: "asc" }, { installmentNumber: "asc" }, { id: "asc" }],
      include: { loan: { select: { status: true, principalAmount: true, totalAmount: true } }, payments: { select: { amount: true } } },
    });
    if (installments.length !== sortedIds.length) throw new AppError("Uma ou mais parcelas não foram encontradas.", 404);
    const clientId = installments[0].clientId;
    const dueDate = installments[0].dueDate.toISOString().slice(0, 10);
    if (installments.some((item) => item.clientId !== clientId || item.dueDate.toISOString().slice(0, 10) !== dueDate)) {
      throw new AppError("Selecione parcelas do mesmo cliente e vencimento.", 400);
    }
    if (installments.some((item) => item.status === InstallmentStatus.PERDIDA || item.loan.status === LoanStatus.PERDIDO)) {
      throw new AppError("Parcelas baixadas como perda não podem ser recebidas.", 409);
    }

    const balances = installments.map((item) => {
      const dueCents = Math.round(Number(item.amount) * 100);
      const paidCents = item.payments.reduce((sum, payment) => sum + Math.round(Number(payment.amount) * 100), 0);
      const remainingCents = dueCents - paidCents;
      if (remainingCents <= 0 || item.status === InstallmentStatus.PAGO) {
        throw new AppError("A seleção contém uma parcela já quitada.", 409);
      }
      return { item, dueCents, remainingCents };
    });
    const totalCents = balances.reduce((sum, row) => sum + row.remainingCents, 0) + extraCents;
    let availableCents = receivedCents ?? totalCents;
    if (availableCents < 1) throw new AppError("Informe um valor de pelo menos R$ 0,01.", 400);
    if (availableCents > totalCents) throw new AppError("Valor acima do saldo das parcelas selecionadas.", 400);
    if (extraCents > 0 && availableCents !== totalCents) {
      throw new AppError("Os juros só podem ser adicionados ao quitar todas as parcelas.", 400);
    }

    const paymentIds: number[] = [];
    const affectedLoans = new Set<number>();
    for (const { item, dueCents, remainingCents } of balances) {
      if (availableCents === 0) break;
      const feeCents = feeById.get(item.id) ?? 0;
      const amountCents = Math.min(availableCents, remainingCents + feeCents);
      availableCents -= amountCents;
      const fullyPaid = amountCents === remainingCents + feeCents;
      affectedLoans.add(item.loanId);
      const originalInterestCents = item.interestAmount !== null
        ? Math.round(Number(item.interestAmount) * 100)
        : item.principalAmount !== null
          ? dueCents - Math.round(Number(item.principalAmount) * 100)
          : Math.round(dueCents * Math.max(Number(item.loan.totalAmount) - Number(item.loan.principalAmount), 0)
            / Math.max(Number(item.loan.totalAmount), 0.01));
      const requestKey = `${batchKey}${item.id}`;
      await tx.installment.update({ where: { id: item.id }, data: {
        ...(feeCents > 0 && {
          amount: (dueCents + feeCents) / 100,
          lateFeeAmount: (Math.round(Number(item.lateFeeAmount) * 100) + feeCents) / 100,
          interestAmount: (originalInterestCents + feeCents) / 100,
        }),
        status: fullyPaid ? InstallmentStatus.PAGO : (isDateBeforeTodayInTimeZone(item.dueDate) ? InstallmentStatus.ATRASADO : InstallmentStatus.PENDENTE),
        paymentDate: fullyPaid ? paymentDate : null,
        paymentMethod: payload.method as PaymentMethod,
        notes: payload.notes?.trim() || null,
      } });
      const payment = await tx.payment.create({ data: {
        ownerUserId: userId,
        financialAccountId: payload.financialAccountId,
        requestKey,
        loanId: item.loanId,
        installmentId: item.id,
        amount: amountCents / 100,
        lateFeeAmount: feeCents / 100,
        paymentDate,
        method: payload.method as PaymentMethod,
        notes: payload.notes?.trim() || "Recebimento em grupo",
      } });
      paymentIds.push(payment.id);
      await upsertInstallmentIncomeTransaction(tx, {
        ownerUserId: userId,
        financialAccountId: payload.financialAccountId,
        installmentId: item.id,
        paymentId: payment.id,
        requestKey,
        loanId: item.loanId,
        amount: amountCents / 100,
        date: paymentDate,
      });
    }
    for (const loanId of affectedLoans) {
      await refreshLoanStatus(tx, loanId, userId);
    }
    return paymentIds;
  }, { timeout: 30000 });

  let paymentIds: number[];
  try {
    paymentIds = await persist();
  } catch (error) {
    if (!isPaymentIdUniqueViolation(error)) throw error;
    await syncPaymentIdSequence(prisma);
    paymentIds = await persist();
  }
  return res.status(201).json({ message: "Pagamento em grupo registrado", data: { paymentIds } });
});

router.post("/", async (req, res) => {
  const userId = readUserId(req);
  if (!Number.isFinite(userId)) {
    return res.status(401).json({ message: "Nao autenticado" });
  }

  const payload = createPaymentSchema.parse(req.body);
  if (payload.paymentDate > getIsoTodayInTimeZone(DEFAULT_TIME_ZONE)) {
    throw new AppError("A data do pagamento não pode ser futura.", 400);
  }
  const paymentDate = toDateOnly(payload.paymentDate);
  const extraCents = Math.round(payload.extraAmount * 100);

  const persistPaymentInTransaction = () => prisma.$transaction(async (tx) => {
    await lockFinancialOwner(tx, userId);
    if (payload.idempotencyKey) {
      const repeated = await tx.payment.findUnique({ where: { requestKey: payload.idempotencyKey } });
      if (repeated) {
        if (repeated.ownerUserId !== userId || repeated.loanId !== payload.loanId || repeated.installmentId !== (payload.installmentId ?? null) || Number(repeated.amount) !== payload.amount || Math.round(Number(repeated.lateFeeAmount) * 100) !== extraCents || repeated.financialAccountId !== payload.financialAccountId || repeated.paymentDate.toISOString().slice(0, 10) !== paymentDate.toISOString().slice(0, 10) || repeated.method !== payload.method) throw new AppError("Chave de pagamento já utilizada.", 409);
        return repeated;
      }
      const oldReceipt = await tx.financeTransaction.findUnique({ where: { requestKey: payload.idempotencyKey } });
      if (oldReceipt) throw new AppError("Pagamento desta chave já foi estornado.", 409);
    }
    await requireActiveAccount(tx, userId, payload.financialAccountId);
    const loan = await tx.loan.findFirst({
      where: {
        id: payload.loanId,
        ownerUserId: userId,
      },
    });
    if (!loan) {
      throw new AppError("Emprestimo nao encontrado", 404);
    }
    if (loan.status === LoanStatus.PERDIDO) {
      throw new AppError("Emprestimo baixado como perdido nao aceita novos pagamentos.", 409);
    }
    if (extraCents > 0 && !payload.installmentId) {
      throw new AppError("Informe a parcela para adicionar juros.", 400);
    }

    if (payload.installmentId) {
      const existingPayments = await tx.payment.findMany({ where: { installmentId: payload.installmentId, ownerUserId: userId } });
      const installment = await tx.installment.findFirst({
        where: {
          id: payload.installmentId,
          loanId: payload.loanId,
          ownerUserId: userId,
        },
      });
      if (!installment || installment.loanId !== payload.loanId) {
        throw new AppError("Parcela nao encontrada para este emprestimo", 404);
      }
      const paidCents = existingPayments.reduce((sum, item) => sum + Math.round(Number(item.amount) * 100), 0);
      const dueCents = Math.round(Number(installment.amount) * 100);
      const incomingCents = Math.round(payload.amount * 100);
      const remainingCents = dueCents - paidCents;
      if (incomingCents <= 0 || incomingCents - extraCents <= 0 || incomingCents - extraCents > remainingCents) {
        throw new AppError("Valor acima do saldo restante da parcela.", 400);
      }
      if (extraCents > 0 && incomingCents - extraCents !== remainingCents) {
        throw new AppError("Os juros só podem ser adicionados ao quitar a parcela.", 400);
      }
      if (incomingCents - extraCents < remainingCents && !payload.idempotencyKey) throw new AppError("Informe a chave de idempotência para pagamento parcial.", 400);
      if (extraCents > 0) {
        const originalInterestCents = installment.interestAmount !== null
          ? Math.round(Number(installment.interestAmount) * 100)
          : installment.principalAmount !== null
            ? dueCents - Math.round(Number(installment.principalAmount) * 100)
            : Math.round(dueCents * Math.max(Number(loan.totalAmount) - Number(loan.principalAmount), 0)
              / Math.max(Number(loan.totalAmount), 0.01));
        await tx.installment.update({
          where: { id: installment.id },
          data: {
            amount: (dueCents + extraCents) / 100,
            lateFeeAmount: (Math.round(Number(installment.lateFeeAmount) * 100) + extraCents) / 100,
            interestAmount: (originalInterestCents + extraCents) / 100,
          },
        });
      }
    }

    const payment = await tx.payment.create({
          data: {
            ownerUserId: userId,
            financialAccountId: payload.financialAccountId,
            requestKey: payload.idempotencyKey,
            loanId: payload.loanId,
            installmentId: payload.installmentId,
            amount: payload.amount,
            lateFeeAmount: payload.extraAmount,
            paymentDate,
            method: payload.method as PaymentMethod,
            notes: payload.notes?.trim() || null,
          },
        });

    if (payload.installmentId) {
      const installment = await tx.installment.findUniqueOrThrow({ where: { id: payload.installmentId } });
      const payments = await tx.payment.findMany({ where: { installmentId: payload.installmentId, ownerUserId: userId } });
      const totalPaidCents = payments.reduce((sum, item) => sum + Math.round(Number(item.amount) * 100), 0);
      const fullyPaid = totalPaidCents >= Math.round(Number(installment.amount) * 100);
      await tx.installment.updateMany({
        where: {
          id: payload.installmentId,
          ownerUserId: userId,
        },
        data: {
          status: fullyPaid ? InstallmentStatus.PAGO : (isDateBeforeTodayInTimeZone(installment.dueDate) ? InstallmentStatus.ATRASADO : InstallmentStatus.PENDENTE),
          paymentDate: fullyPaid ? paymentDate : null,
          paymentMethod: payload.method as PaymentMethod,
          notes: payload.notes?.trim() || null,
        },
      });

      await upsertInstallmentIncomeTransaction(tx, {
        ownerUserId: userId,
        financialAccountId: payload.financialAccountId,
        installmentId: payload.installmentId,
        paymentId: payment.id,
        requestKey: payload.idempotencyKey,
        loanId: payload.loanId,
        amount: payload.amount,
        date: paymentDate,
      });
    }

    await refreshLoanStatus(tx, payload.loanId, userId);
    return payment;
  });

  let result: Awaited<ReturnType<typeof persistPaymentInTransaction>>;
  try {
    result = await persistPaymentInTransaction();
  } catch (error) {
    if (!isPaymentIdUniqueViolation(error)) throw error;
    await syncPaymentIdSequence(prisma);
    result = await persistPaymentInTransaction();
  }

  return res.status(201).json({
    message: "Pagamento registrado",
    data: {
      id: result.id,
      loanId: result.loanId,
      installmentId: result.installmentId,
      amount: Number(result.amount),
      paymentDate: result.paymentDate.toISOString().slice(0, 10),
      method: result.method,
      notes: result.notes,
    },
  });
});

router.post("/installments/:installmentId/revert", async (req, res) => {
  const userId = readUserId(req);
  if (!Number.isFinite(userId)) {
    return res.status(401).json({ message: "Nao autenticado" });
  }

  const installmentId = readInstallmentId(req.params.installmentId);

  const result = await prisma.$transaction(async (tx) => {
    await lockFinancialOwner(tx, userId);
    const installment = await tx.installment.findFirst({
      where: {
        id: installmentId,
        ownerUserId: userId,
      },
      select: {
        id: true,
        loanId: true,
        dueDate: true,
        amount: true,
        lateFeeAmount: true,
        interestAmount: true,
      },
    });

    if (!installment) {
      throw new AppError("Parcela nao encontrada", 404);
    }
    const loan = await tx.loan.findFirst({ where: { id: installment.loanId, ownerUserId: userId }, select: { status: true } });
    if (loan?.status === LoanStatus.PERDIDO) throw new AppError("Emprestimo baixado como perdido nao pode ter pagamentos estornados.", 409);

    const paymentsToRevert = await tx.payment.findMany({ where: { ownerUserId: userId, installmentId } });
    const revertedFeeCents = paymentsToRevert.reduce((sum, payment) => sum + Math.round(Number(payment.lateFeeAmount) * 100), 0);
    const byAccount = new Map<number, number>();
    for (const payment of paymentsToRevert) {
      if (payment.financialAccountId) byAccount.set(payment.financialAccountId, (byAccount.get(payment.financialAccountId) ?? 0) + Number(payment.amount));
    }
    for (const [accountId, amount] of byAccount) await assertAvailableBalance(tx, userId, accountId, amount);

    await tx.payment.deleteMany({
      where: {
        ownerUserId: userId,
        installmentId,
      },
    });

    const revertedStatus = isDateBeforeTodayInTimeZone(installment.dueDate)
      ? InstallmentStatus.ATRASADO
      : InstallmentStatus.PENDENTE;

    await tx.installment.update({
      where: { id: installmentId },
      data: {
        amount: (Math.round(Number(installment.amount) * 100) - revertedFeeCents) / 100,
        lateFeeAmount: (Math.round(Number(installment.lateFeeAmount) * 100) - revertedFeeCents) / 100,
        interestAmount: installment.interestAmount === null ? null
          : (Math.round(Number(installment.interestAmount) * 100) - revertedFeeCents) / 100,
        status: revertedStatus,
        paymentDate: null,
        paymentMethod: null,
        notes: null,
      },
    });

    await deleteInstallmentIncomeTransaction(tx, {
      ownerUserId: userId,
      installmentId,
      loanId: installment.loanId,
    });

    await refreshLoanStatus(tx, installment.loanId, userId);
    return {
      installmentId,
      loanId: installment.loanId,
      status: revertedStatus,
    };
  });

  return res.json({
    message: "Pagamento estornado",
    data: {
      installmentId: result.installmentId,
      loanId: result.loanId,
      status: result.status,
    },
  });
});

router.delete("/installments/:installmentId", async (req, res) => {
  const userId = readUserId(req);
  if (!Number.isFinite(userId)) {
    return res.status(401).json({ message: "Nao autenticado" });
  }

  const installmentId = readInstallmentId(req.params.installmentId);

  const result = await prisma.$transaction(async (tx) => {
    const installment = await tx.installment.findFirst({
      where: {
        id: installmentId,
        ownerUserId: userId,
      },
      select: {
        id: true,
        loanId: true,
        status: true,
      },
    });

    if (!installment) {
      throw new AppError("Parcela nao encontrada", 404);
    }
    const loan = await tx.loan.findFirst({ where: { id: installment.loanId, ownerUserId: userId }, select: { status: true } });
    if (loan?.status === LoanStatus.PERDIDO) throw new AppError("Parcela de emprestimo perdido nao pode ser excluida.", 409);

    if (installment.status === InstallmentStatus.PAGO) {
      throw new AppError("Nao e possivel excluir uma parcela paga. Estorne o pagamento antes de excluir.", 400);
    }

    const paymentsCount = await tx.payment.count({
      where: {
        ownerUserId: userId,
        installmentId,
      },
    });
    if (paymentsCount > 0) {
      throw new AppError("Nao e possivel excluir uma parcela com recebimentos. Estorne os pagamentos antes de excluir.", 400);
    }

    const loanInstallments = await tx.installment.findMany({
      where: {
        ownerUserId: userId,
        loanId: installment.loanId,
      },
      select: {
        id: true,
        dueDate: true,
        amount: true,
        installmentNumber: true,
      },
      orderBy: [
        { dueDate: "asc" },
        { installmentNumber: "asc" },
      ],
    });

    if (loanInstallments.length <= 1) {
      throw new AppError("Este emprestimo possui apenas uma parcela. Exclua o emprestimo inteiro na tela de emprestimos.", 400);
    }

    await tx.installment.delete({
      where: {
        id: installmentId,
      },
    });

    const remainingInstallments = loanInstallments.filter((item) => item.id !== installmentId);

    if (remainingInstallments.length === 0) {
      throw new AppError("Nao e possivel remover todas as parcelas do emprestimo.", 400);
    }

    const firstDueDate = remainingInstallments[0].dueDate;
    const dueDate = remainingInstallments[remainingInstallments.length - 1].dueDate;
    const totalAmount = remainingInstallments.reduce((sum, item) => sum + Number(item.amount), 0);
    const averageInstallment = totalAmount / remainingInstallments.length;
    const preservedSequenceTotal = remainingInstallments.reduce((max, item) => {
      const next = Number.isFinite(item.installmentNumber) ? item.installmentNumber : 0;
      return next > max ? next : max;
    }, 0);

    await tx.loan.updateMany({
      where: {
        id: installment.loanId,
        ownerUserId: userId,
      },
      data: {
        // Estrategia A: mantem numeracao original das parcelas (nao renumera).
        installmentsCount: Math.max(preservedSequenceTotal, 1),
        totalAmount,
        installmentAmount: averageInstallment,
        firstDueDate,
        dueDate,
      },
    });

    await refreshLoanStatus(tx, installment.loanId, userId);
    return {
      installmentId,
      loanId: installment.loanId,
      remainingInstallmentsCount: remainingInstallments.length,
      newLoanTotalAmount: totalAmount,
    };
  });

  return res.json({
    message: "Parcela excluida",
    data: result,
  });
});

export { router as paymentsRoutes };
