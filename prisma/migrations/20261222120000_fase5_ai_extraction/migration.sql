-- Fase 5.2 — Extração de carimbo/legenda com revisão humana (DEC-031).
--
-- AiExtractionSuggestion guarda a proposta da IA para uma revisão; somente o
-- aceite humano aplica campos ao Document. Tenant-scoped direto pelo contrato
-- e pela organização, com RLS `tenant_isolation`.

-- CreateEnum
CREATE TYPE "AiExtractionStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REJECTED');

-- CreateTable
CREATE TABLE "AiExtractionSuggestion" (
    "id" SERIAL NOT NULL,
    "organizationId" INTEGER NOT NULL,
    "contractId" INTEGER NOT NULL,
    "documentId" INTEGER NOT NULL,
    "revisionId" INTEGER NOT NULL,
    "usageLogId" INTEGER,
    "status" "AiExtractionStatus" NOT NULL DEFAULT 'PENDING',
    "provider" VARCHAR(40) NOT NULL,
    "model" VARCHAR(120) NOT NULL,
    "fields" JSONB NOT NULL,
    "reviewedById" INTEGER,
    "reviewedAt" TIMESTAMP(3),
    "reviewNote" TEXT,
    "appliedFields" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiExtractionSuggestion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AiExtractionSuggestion_contractId_status_idx" ON "AiExtractionSuggestion"("contractId", "status");

-- CreateIndex
CREATE INDEX "AiExtractionSuggestion_revisionId_status_idx" ON "AiExtractionSuggestion"("revisionId", "status");

-- CreateIndex
CREATE INDEX "AiExtractionSuggestion_documentId_idx" ON "AiExtractionSuggestion"("documentId");

-- AddForeignKey
ALTER TABLE "AiExtractionSuggestion" ADD CONSTRAINT "AiExtractionSuggestion_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiExtractionSuggestion" ADD CONSTRAINT "AiExtractionSuggestion_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiExtractionSuggestion" ADD CONSTRAINT "AiExtractionSuggestion_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiExtractionSuggestion" ADD CONSTRAINT "AiExtractionSuggestion_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "Revision"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiExtractionSuggestion" ADD CONSTRAINT "AiExtractionSuggestion_usageLogId_fkey" FOREIGN KEY ("usageLogId") REFERENCES "AiUsageLog"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiExtractionSuggestion" ADD CONSTRAINT "AiExtractionSuggestion_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- RLS — AiExtractionSuggestion (tenant-scoped direto pelo contrato)
ALTER TABLE "AiExtractionSuggestion" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "AiExtractionSuggestion"
  USING (
    "contractId" = app_current_contract_id()
    OR EXISTS (
      SELECT 1 FROM "Contract" ct
      JOIN "Client" c ON c."id" = ct."clientId"
      WHERE ct."id" = "AiExtractionSuggestion"."contractId"
        AND c."organizationId" = app_current_organization_id()
    )
  )
  WITH CHECK (
    "contractId" = app_current_contract_id()
    OR EXISTS (
      SELECT 1 FROM "Contract" ct
      JOIN "Client" c ON c."id" = ct."clientId"
      WHERE ct."id" = "AiExtractionSuggestion"."contractId"
        AND c."organizationId" = app_current_organization_id()
    )
  );
