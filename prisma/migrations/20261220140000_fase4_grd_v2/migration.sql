-- Fase 4.3 — GRD 2.0: múltiplos destinatários, acknowledgment por link sem
-- login, snapshot imutável dos itens, substituídos e log de distribuição.
--
-- Transmittal/TransmittalItem já são tenant-scoped (política existente em
-- 20261215130000_rls_tenant_isolation). As novas tabelas TransmittalRecipient
-- e TransmittalDistributionLog herdam o isolamento pelo Transmittal pai.

-- CreateEnum
CREATE TYPE "TransmittalRecipientType" AS ENUM ('INTERNO', 'EXTERNO');

-- CreateEnum
CREATE TYPE "TransmittalRecipientStatus" AS ENUM ('PENDENTE', 'CONFIRMADO', 'EXPIRADO', 'REVOGADO');

-- AlterTable
ALTER TABLE "Transmittal" ADD COLUMN     "acknowledgmentDueAt" TIMESTAMP(3),
ADD COLUMN     "snapshotHash" TEXT,
ADD COLUMN     "supersedesTransmittalId" INTEGER;

-- AlterTable
ALTER TABLE "TransmittalItem" ADD COLUMN     "codigoDocumento" TEXT,
ADD COLUMN     "disciplina" TEXT,
ADD COLUMN     "fileHash" TEXT,
ADD COLUMN     "filePath" TEXT,
ADD COLUMN     "format" "DocumentFormat",
ADD COLUMN     "informationState" "InformationState",
ADD COLUMN     "originalFileName" TEXT,
ADD COLUMN     "pageCount" INTEGER,
ADD COLUMN     "snapshotAt" TIMESTAMP(3),
ADD COLUMN     "suitabilityCode" "SuitabilityCode",
ADD COLUMN     "supersededRevisionId" INTEGER,
ADD COLUMN     "titulo" TEXT,
ADD COLUMN     "versionLabel" TEXT;

-- CreateTable
CREATE TABLE "TransmittalRecipient" (
    "id" SERIAL NOT NULL,
    "transmittalId" INTEGER NOT NULL,
    "nome" VARCHAR(150) NOT NULL,
    "email" VARCHAR(200),
    "organizacao" VARCHAR(150),
    "tipo" "TransmittalRecipientType" NOT NULL DEFAULT 'EXTERNO',
    "status" "TransmittalRecipientStatus" NOT NULL DEFAULT 'PENDENTE',
    "tokenHash" TEXT,
    "tokenExpiresAt" TIMESTAMP(3),
    "viewedAt" TIMESTAMP(3),
    "acknowledgedAt" TIMESTAMP(3),
    "acknowledgmentName" VARCHAR(150),
    "acknowledgmentIp" VARCHAR(64),
    "acknowledgmentNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TransmittalRecipient_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TransmittalDistributionLog" (
    "id" SERIAL NOT NULL,
    "transmittalId" INTEGER NOT NULL,
    "recipientId" INTEGER,
    "action" TEXT NOT NULL,
    "details" JSONB,
    "ipAddress" VARCHAR(64),
    "userId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TransmittalDistributionLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TransmittalRecipient_tokenHash_key" ON "TransmittalRecipient"("tokenHash");

-- CreateIndex
CREATE INDEX "TransmittalRecipient_transmittalId_idx" ON "TransmittalRecipient"("transmittalId");

-- CreateIndex
CREATE INDEX "TransmittalRecipient_status_idx" ON "TransmittalRecipient"("status");

-- CreateIndex
CREATE INDEX "TransmittalDistributionLog_transmittalId_idx" ON "TransmittalDistributionLog"("transmittalId");

-- CreateIndex
CREATE INDEX "TransmittalDistributionLog_recipientId_idx" ON "TransmittalDistributionLog"("recipientId");

-- CreateIndex
CREATE INDEX "TransmittalDistributionLog_action_idx" ON "TransmittalDistributionLog"("action");

-- CreateIndex
CREATE INDEX "Transmittal_supersedesTransmittalId_idx" ON "Transmittal"("supersedesTransmittalId");

-- CreateIndex
CREATE INDEX "TransmittalItem_supersededRevisionId_idx" ON "TransmittalItem"("supersededRevisionId");

-- AddForeignKey
ALTER TABLE "Transmittal" ADD CONSTRAINT "Transmittal_supersedesTransmittalId_fkey" FOREIGN KEY ("supersedesTransmittalId") REFERENCES "Transmittal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransmittalItem" ADD CONSTRAINT "TransmittalItem_supersededRevisionId_fkey" FOREIGN KEY ("supersededRevisionId") REFERENCES "Revision"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransmittalRecipient" ADD CONSTRAINT "TransmittalRecipient_transmittalId_fkey" FOREIGN KEY ("transmittalId") REFERENCES "Transmittal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransmittalDistributionLog" ADD CONSTRAINT "TransmittalDistributionLog_transmittalId_fkey" FOREIGN KEY ("transmittalId") REFERENCES "Transmittal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransmittalDistributionLog" ADD CONSTRAINT "TransmittalDistributionLog_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "TransmittalRecipient"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransmittalDistributionLog" ADD CONSTRAINT "TransmittalDistributionLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- RLS — TransmittalRecipient (herda isolamento pelo Transmittal pai)
ALTER TABLE "TransmittalRecipient" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "TransmittalRecipient"
  USING (
    EXISTS (
      SELECT 1 FROM "Transmittal" t
      WHERE t."id" = "TransmittalRecipient"."transmittalId"
        AND (
          t."contractId" = app_current_contract_id()
          OR EXISTS (
            SELECT 1 FROM "Contract" ct
            JOIN "Client" c ON c."id" = ct."clientId"
            WHERE ct."id" = t."contractId"
              AND c."organizationId" = app_current_organization_id()
          )
        )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM "Transmittal" t
      WHERE t."id" = "TransmittalRecipient"."transmittalId"
        AND (
          t."contractId" = app_current_contract_id()
          OR EXISTS (
            SELECT 1 FROM "Contract" ct
            JOIN "Client" c ON c."id" = ct."clientId"
            WHERE ct."id" = t."contractId"
              AND c."organizationId" = app_current_organization_id()
          )
        )
    )
  );

-- RLS — TransmittalDistributionLog (herda isolamento pelo Transmittal pai)
ALTER TABLE "TransmittalDistributionLog" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "TransmittalDistributionLog"
  USING (
    EXISTS (
      SELECT 1 FROM "Transmittal" t
      WHERE t."id" = "TransmittalDistributionLog"."transmittalId"
        AND (
          t."contractId" = app_current_contract_id()
          OR EXISTS (
            SELECT 1 FROM "Contract" ct
            JOIN "Client" c ON c."id" = ct."clientId"
            WHERE ct."id" = t."contractId"
              AND c."organizationId" = app_current_organization_id()
          )
        )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM "Transmittal" t
      WHERE t."id" = "TransmittalDistributionLog"."transmittalId"
        AND (
          t."contractId" = app_current_contract_id()
          OR EXISTS (
            SELECT 1 FROM "Contract" ct
            JOIN "Client" c ON c."id" = ct."clientId"
            WHERE ct."id" = t."contractId"
              AND c."organizationId" = app_current_organization_id()
          )
        )
    )
  );
