-- Fase 6.4 — política RLS idempotente da tabela CollaborationComment (DEC-037).
-- Aplicada pelo script de RLS local e pelos testes quando o `prisma db push`
-- criou a tabela sem executar o SQL versionado da migration.
ALTER TABLE "CollaborationComment" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "CollaborationComment";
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
