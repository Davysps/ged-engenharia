-- Fase 4.4 — Portal do cliente (caixa de entrada/ciência), notificações por
-- e-mail (outbox), SSE e webhooks de saída com HMAC-SHA256, retry e DLQ.
--
-- As novas tabelas são tenant-scoped: EmailOutbox por organização/contrato,
-- OutboundWebhook e WebhookDelivery por contrato (mesmo padrão de
-- 20261220120000_fase4_workflow_templates).

-- CreateEnum
CREATE TYPE "EmailOutboxStatus" AS ENUM ('PENDENTE', 'ENVIANDO', 'ENVIADO', 'FALHA', 'CANCELADO');

-- CreateEnum
CREATE TYPE "WebhookDeliveryStatus" AS ENUM ('PENDENTE', 'ENVIANDO', 'ENTREGUE', 'FALHA', 'DESCARTADO');

-- CreateTable
CREATE TABLE "EmailOutbox" (
    "id" SERIAL NOT NULL,
    "organizationId" INTEGER,
    "contractId" INTEGER,
    "toEmail" VARCHAR(320) NOT NULL,
    "subject" TEXT NOT NULL,
    "textBody" TEXT NOT NULL,
    "htmlBody" TEXT NOT NULL,
    "template" VARCHAR(80) NOT NULL,
    "status" "EmailOutboxStatus" NOT NULL DEFAULT 'PENDENTE',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 5,
    "lastError" TEXT,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),
    "provider" VARCHAR(40),
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmailOutbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OutboundWebhook" (
    "id" SERIAL NOT NULL,
    "contractId" INTEGER NOT NULL,
    "nome" VARCHAR(150) NOT NULL,
    "url" VARCHAR(1000) NOT NULL,
    "secret" VARCHAR(128) NOT NULL,
    "events" TEXT[],
    "description" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" INTEGER NOT NULL,
    "rotatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OutboundWebhook_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebhookDelivery" (
    "id" SERIAL NOT NULL,
    "webhookId" INTEGER NOT NULL,
    "contractId" INTEGER NOT NULL,
    "deliveryId" VARCHAR(64) NOT NULL,
    "event" VARCHAR(100) NOT NULL,
    "payload" JSONB NOT NULL,
    "nonce" VARCHAR(64) NOT NULL,
    "status" "WebhookDeliveryStatus" NOT NULL DEFAULT 'PENDENTE',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 5,
    "lastStatusCode" INTEGER,
    "lastError" TEXT,
    "nextRetryAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "deadLetteredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WebhookDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EmailOutbox_status_nextAttemptAt_idx" ON "EmailOutbox"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "EmailOutbox_contractId_idx" ON "EmailOutbox"("contractId");

-- CreateIndex
CREATE INDEX "EmailOutbox_organizationId_idx" ON "EmailOutbox"("organizationId");

-- CreateIndex
CREATE INDEX "EmailOutbox_template_idx" ON "EmailOutbox"("template");

-- CreateIndex
CREATE INDEX "OutboundWebhook_contractId_idx" ON "OutboundWebhook"("contractId");

-- CreateIndex
CREATE INDEX "OutboundWebhook_contractId_isActive_idx" ON "OutboundWebhook"("contractId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "WebhookDelivery_deliveryId_key" ON "WebhookDelivery"("deliveryId");

-- CreateIndex
CREATE INDEX "WebhookDelivery_contractId_idx" ON "WebhookDelivery"("contractId");

-- CreateIndex
CREATE INDEX "WebhookDelivery_webhookId_idx" ON "WebhookDelivery"("webhookId");

-- CreateIndex
CREATE INDEX "WebhookDelivery_status_nextRetryAt_idx" ON "WebhookDelivery"("status", "nextRetryAt");

-- CreateIndex
CREATE INDEX "WebhookDelivery_event_idx" ON "WebhookDelivery"("event");

-- AddForeignKey
ALTER TABLE "EmailOutbox" ADD CONSTRAINT "EmailOutbox_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailOutbox" ADD CONSTRAINT "EmailOutbox_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OutboundWebhook" ADD CONSTRAINT "OutboundWebhook_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OutboundWebhook" ADD CONSTRAINT "OutboundWebhook_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebhookDelivery" ADD CONSTRAINT "WebhookDelivery_webhookId_fkey" FOREIGN KEY ("webhookId") REFERENCES "OutboundWebhook"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebhookDelivery" ADD CONSTRAINT "WebhookDelivery_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- RLS — EmailOutbox (organização OU contrato)
ALTER TABLE "EmailOutbox" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "EmailOutbox"
  USING (
    "organizationId" = app_current_organization_id()
    OR (
      "contractId" IS NOT NULL
      AND (
        "contractId" = app_current_contract_id()
        OR EXISTS (
          SELECT 1 FROM "Contract" ct
          JOIN "Client" c ON c."id" = ct."clientId"
          WHERE ct."id" = "EmailOutbox"."contractId"
            AND c."organizationId" = app_current_organization_id()
        )
      )
    )
  )
  WITH CHECK (
    "organizationId" = app_current_organization_id()
    OR (
      "contractId" IS NOT NULL
      AND (
        "contractId" = app_current_contract_id()
        OR EXISTS (
          SELECT 1 FROM "Contract" ct
          JOIN "Client" c ON c."id" = ct."clientId"
          WHERE ct."id" = "EmailOutbox"."contractId"
            AND c."organizationId" = app_current_organization_id()
        )
      )
    )
  );

-- RLS — OutboundWebhook (tenant-scoped direto)
ALTER TABLE "OutboundWebhook" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "OutboundWebhook"
  USING (
    "contractId" = app_current_contract_id()
    OR EXISTS (
      SELECT 1 FROM "Contract" ct
      JOIN "Client" c ON c."id" = ct."clientId"
      WHERE ct."id" = "OutboundWebhook"."contractId"
        AND c."organizationId" = app_current_organization_id()
    )
  )
  WITH CHECK (
    "contractId" = app_current_contract_id()
    OR EXISTS (
      SELECT 1 FROM "Contract" ct
      JOIN "Client" c ON c."id" = ct."clientId"
      WHERE ct."id" = "OutboundWebhook"."contractId"
        AND c."organizationId" = app_current_organization_id()
    )
  );

-- RLS — WebhookDelivery (tenant-scoped direto pelo contrato)
ALTER TABLE "WebhookDelivery" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "WebhookDelivery"
  USING (
    "contractId" = app_current_contract_id()
    OR EXISTS (
      SELECT 1 FROM "Contract" ct
      JOIN "Client" c ON c."id" = ct."clientId"
      WHERE ct."id" = "WebhookDelivery"."contractId"
        AND c."organizationId" = app_current_organization_id()
    )
  )
  WITH CHECK (
    "contractId" = app_current_contract_id()
    OR EXISTS (
      SELECT 1 FROM "Contract" ct
      JOIN "Client" c ON c."id" = ct."clientId"
      WHERE ct."id" = "WebhookDelivery"."contractId"
        AND c."organizationId" = app_current_organization_id()
    )
  );
