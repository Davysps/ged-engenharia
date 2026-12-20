-- Fase 4.1 — Templates de workflow configuráveis por contrato/tipo.
--
-- WorkflowTemplate é tenant-scoped direto (contractId) e WorkflowTemplateStage
-- herda o isolamento pelo pai. As políticas seguem o mesmo contrato de
-- contexto de 20261215130000_rls_tenant_isolation.

-- CreateEnum
CREATE TYPE "WorkflowStageMode" AS ENUM ('SEQUENCIAL', 'PARALELO');

-- AlterTable
ALTER TABLE "ApprovalWorkflow" ADD COLUMN     "dueAt" TIMESTAMP(3),
ADD COLUMN     "requiredRole" "ContractRole",
ADD COLUMN     "templateStageId" INTEGER;

-- CreateTable
CREATE TABLE "WorkflowTemplate" (
    "id" SERIAL NOT NULL,
    "contractId" INTEGER NOT NULL,
    "documentTypeId" INTEGER,
    "nome" TEXT NOT NULL,
    "descricao" TEXT,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkflowTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkflowTemplateStage" (
    "id" SERIAL NOT NULL,
    "templateId" INTEGER NOT NULL,
    "stage" "ApprovalStage" NOT NULL,
    "ordem" INTEGER NOT NULL,
    "mode" "WorkflowStageMode" NOT NULL DEFAULT 'SEQUENCIAL',
    "isOptional" BOOLEAN NOT NULL DEFAULT false,
    "slaHours" INTEGER,
    "requiredRole" "ContractRole",
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkflowTemplateStage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WorkflowTemplate_contractId_idx" ON "WorkflowTemplate"("contractId");

-- CreateIndex
CREATE INDEX "WorkflowTemplate_documentTypeId_idx" ON "WorkflowTemplate"("documentTypeId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkflowTemplate_contractId_nome_key" ON "WorkflowTemplate"("contractId", "nome");

-- CreateIndex
CREATE INDEX "WorkflowTemplateStage_templateId_idx" ON "WorkflowTemplateStage"("templateId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkflowTemplateStage_templateId_stage_key" ON "WorkflowTemplateStage"("templateId", "stage");

-- CreateIndex
CREATE INDEX "ApprovalWorkflow_templateStageId_idx" ON "ApprovalWorkflow"("templateStageId");

-- AddForeignKey
ALTER TABLE "WorkflowTemplate" ADD CONSTRAINT "WorkflowTemplate_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowTemplate" ADD CONSTRAINT "WorkflowTemplate_documentTypeId_fkey" FOREIGN KEY ("documentTypeId") REFERENCES "DocumentType"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowTemplate" ADD CONSTRAINT "WorkflowTemplate_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowTemplateStage" ADD CONSTRAINT "WorkflowTemplateStage_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "WorkflowTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalWorkflow" ADD CONSTRAINT "ApprovalWorkflow_templateStageId_fkey" FOREIGN KEY ("templateStageId") REFERENCES "WorkflowTemplateStage"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- RLS — WorkflowTemplate (tenant-scoped direto)
ALTER TABLE "WorkflowTemplate" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "WorkflowTemplate"
  USING (
    "contractId" = app_current_contract_id()
    OR EXISTS (
      SELECT 1 FROM "Contract" ct
      JOIN "Client" c ON c."id" = ct."clientId"
      WHERE ct."id" = "WorkflowTemplate"."contractId"
        AND c."organizationId" = app_current_organization_id()
    )
  )
  WITH CHECK (
    "contractId" = app_current_contract_id()
    OR EXISTS (
      SELECT 1 FROM "Contract" ct
      JOIN "Client" c ON c."id" = ct."clientId"
      WHERE ct."id" = "WorkflowTemplate"."contractId"
        AND c."organizationId" = app_current_organization_id()
    )
  );

-- RLS — WorkflowTemplateStage (herda isolamento pelo template)
ALTER TABLE "WorkflowTemplateStage" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "WorkflowTemplateStage"
  USING (
    EXISTS (
      SELECT 1 FROM "WorkflowTemplate" wt
      WHERE wt."id" = "WorkflowTemplateStage"."templateId"
        AND (
          wt."contractId" = app_current_contract_id()
          OR EXISTS (
            SELECT 1 FROM "Contract" ct
            JOIN "Client" c ON c."id" = ct."clientId"
            WHERE ct."id" = wt."contractId"
              AND c."organizationId" = app_current_organization_id()
          )
        )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM "WorkflowTemplate" wt
      WHERE wt."id" = "WorkflowTemplateStage"."templateId"
        AND (
          wt."contractId" = app_current_contract_id()
          OR EXISTS (
            SELECT 1 FROM "Contract" ct
            JOIN "Client" c ON c."id" = ct."clientId"
            WHERE ct."id" = wt."contractId"
              AND c."organizationId" = app_current_organization_id()
          )
        )
    )
  );
