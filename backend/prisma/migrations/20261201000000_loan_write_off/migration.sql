ALTER TYPE "LoanStatus" ADD VALUE 'PERDIDO';
ALTER TYPE "InstallmentStatus" ADD VALUE 'PERDIDA';

ALTER TABLE "Loan"
  ADD COLUMN "writtenOffAt" DATE,
  ADD COLUMN "writeOffReason" TEXT,
  ADD COLUMN "writtenOffPrincipal" DECIMAL(14, 2),
  ADD COLUMN "writtenOffReceivable" DECIMAL(14, 2);
