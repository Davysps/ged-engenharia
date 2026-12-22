-- Fase 5.3 — política RLS idempotente da tabela DocumentChunk (DEC-032).
-- Aplicada pelo script de RLS local e pelos testes quando o `prisma db push`
-- criou a tabela sem executar o SQL versionado da migration.
ALTER TABLE "DocumentChunk" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "DocumentChunk";
CREATE POLICY tenant_isolation ON "DocumentChunk"
  USING (
    "contractId" = app_current_contract_id()
    OR EXISTS (
      SELECT 1 FROM "Contract" ct
      JOIN "Client" c ON c."id" = ct."clientId"
      WHERE ct."id" = "DocumentChunk"."contractId"
        AND c."organizationId" = app_current_organization_id()
    )
  )
  WITH CHECK (
    "contractId" = app_current_contract_id()
    OR EXISTS (
      SELECT 1 FROM "Contract" ct
      JOIN "Client" c ON c."id" = ct."clientId"
      WHERE ct."id" = "DocumentChunk"."contractId"
        AND c."organizationId" = app_current_organization_id()
    )
  );
