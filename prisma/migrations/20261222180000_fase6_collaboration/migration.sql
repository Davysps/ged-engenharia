-- Fase 6.4 — Colaboração em tempo real: comentários por contrato/documento (DEC-037).
--
-- CollaborationComment é tenant-scoped direto por contractId/organizationId e
-- herda RLS do contrato/organização (mesmo padrão de DocumentChunk).

-- CreateEnum
CREATE TYPE "CollaborationCommentStatus" AS ENUM ('OPEN', 'RESOLVED');

-- CreateTable
CREATE TABLE "CollaborationComment" (
    "id" SERIAL NOT NULL,
    "organizationId" INTEGER NOT NULL,
    "contractId" INTEGER NOT NULL,
    "documentId" INTEGER NOT NULL,
    "revisionId" INTEGER,
    "authorId" INTEGER NOT NULL,
    "body" TEXT NOT NULL,
    "status" "CollaborationCommentStatus" NOT NULL DEFAULT 'OPEN',
    "resolvedAt" TIMESTAMP(3),
    "resolvedById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CollaborationComment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CollaborationComment_contractId_idx" ON "CollaborationComment"("contractId");
CREATE INDEX "CollaborationComment_documentId_idx" ON "CollaborationComment"("documentId");
CREATE INDEX "CollaborationComment_revisionId_idx" ON "CollaborationComment"("revisionId");
CREATE INDEX "CollaborationComment_authorId_idx" ON "CollaborationComment"("authorId");
CREATE INDEX "CollaborationComment_organizationId_idx" ON "CollaborationComment"("organizationId");

-- AddForeignKey
ALTER TABLE "CollaborationComment" ADD CONSTRAINT "CollaborationComment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CollaborationComment" ADD CONSTRAINT "CollaborationComment_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CollaborationComment" ADD CONSTRAINT "CollaborationComment_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CollaborationComment" ADD CONSTRAINT "CollaborationComment_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "Revision"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CollaborationComment" ADD CONSTRAINT "CollaborationComment_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CollaborationComment" ADD CONSTRAINT "CollaborationComment_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- RLS — CollaborationComment (tenant-scoped direto pelo contrato)
ALTER TABLE "CollaborationComment" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "CollaborationComment"
  USING (
    "contractId" = app_current_contract_id()
    OR EXISTS (
      SELECT 1 FROM "Contract" ct
      JOIN "Client" c ON c."id" = ct."clientId"
      WHERE ct."id" = "CollaborationComment"."contractId"
        AND c."organizationId" = app_current_organization_id()
    )
  )
  WITH CHECK (
    "contractId" = app_current_contract_id()
    OR EXISTS (
      SELECT 1 FROM "Contract" ct
      JOIN "Client" c ON c."id" = ct."clientId"
      WHERE ct."id" = "CollaborationComment"."contractId"
        AND c."organizationId" = app_current_organization_id()
    )
  );
