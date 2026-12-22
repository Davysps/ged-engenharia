-- Fase 5.1 — Gateway de IA agnóstico, feature flag por organização/contrato
-- e log de custo/tokens por chamada (DEC-030).
--
-- Organization/Contract ganham flags e teto mensal de orçamento (em centavos
-- de USD); AiUsageLog é tenant-scoped direto pelo contrato (com organização
-- para agregações de orçamento) e recebe RLS no mesmo contrato das tabelas da
-- Fase 4.4.

-- CreateEnum
CREATE TYPE "AiUsageStatus" AS ENUM ('SUCCESS', 'ERROR', 'BLOCKED');

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN     "aiEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "aiMonthlyBudgetCents" INTEGER;

-- AlterTable
ALTER TABLE "Contract" ADD COLUMN     "aiEnabled" BOOLEAN,
ADD COLUMN     "aiMonthlyBudgetCents" INTEGER;

-- CreateTable
CREATE TABLE "AiUsageLog" (
    "id" SERIAL NOT NULL,
    "organizationId" INTEGER NOT NULL,
    "contractId" INTEGER NOT NULL,
    "userId" INTEGER,
    "feature" VARCHAR(80) NOT NULL,
    "provider" VARCHAR(40) NOT NULL,
    "model" VARCHAR(120) NOT NULL,
    "status" "AiUsageStatus" NOT NULL DEFAULT 'SUCCESS',
    "promptTokens" INTEGER NOT NULL DEFAULT 0,
    "completionTokens" INTEGER NOT NULL DEFAULT 0,
    "totalTokens" INTEGER NOT NULL DEFAULT 0,
    "costUsd" DECIMAL(12,6) NOT NULL DEFAULT 0,
    "latencyMs" INTEGER,
    "errorMessage" TEXT,
    "requestId" VARCHAR(80),
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiUsageLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AiUsageLog_contractId_createdAt_idx" ON "AiUsageLog"("contractId", "createdAt");

-- CreateIndex
CREATE INDEX "AiUsageLog_organizationId_createdAt_idx" ON "AiUsageLog"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "AiUsageLog_feature_createdAt_idx" ON "AiUsageLog"("feature", "createdAt");

-- CreateIndex
CREATE INDEX "AiUsageLog_status_idx" ON "AiUsageLog"("status");

-- AddForeignKey
ALTER TABLE "AiUsageLog" ADD CONSTRAINT "AiUsageLog_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiUsageLog" ADD CONSTRAINT "AiUsageLog_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiUsageLog" ADD CONSTRAINT "AiUsageLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- RLS — AiUsageLog (tenant-scoped direto pelo contrato)
ALTER TABLE "AiUsageLog" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "AiUsageLog"
  USING (
    "contractId" = app_current_contract_id()
    OR EXISTS (
      SELECT 1 FROM "Contract" ct
      JOIN "Client" c ON c."id" = ct."clientId"
      WHERE ct."id" = "AiUsageLog"."contractId"
        AND c."organizationId" = app_current_organization_id()
    )
  )
  WITH CHECK (
    "contractId" = app_current_contract_id()
    OR EXISTS (
      SELECT 1 FROM "Contract" ct
      JOIN "Client" c ON c."id" = ct."clientId"
      WHERE ct."id" = "AiUsageLog"."contractId"
        AND c."organizationId" = app_current_organization_id()
    )
  );
