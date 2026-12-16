-- Fase 3.1 (complemento) — RLS para DocumentType e DocumentTypeField.
--
-- DocumentType é tenant-scoped direto (contractId) e DocumentTypeField herda o
-- isolamento pelo pai (DocumentType). As políticas seguem o mesmo contrato de
-- contexto de 20261215130000_rls_tenant_isolation (app.organization_id /
-- app.contract_id definidos por transação via src/lib/db/rls.ts).

ALTER TABLE "DocumentType" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "DocumentType"
  USING (
    "contractId" = app_current_contract_id()
    OR EXISTS (
      SELECT 1 FROM "Contract" ct
      JOIN "Client" c ON c."id" = ct."clientId"
      WHERE ct."id" = "DocumentType"."contractId"
        AND c."organizationId" = app_current_organization_id()
    )
  )
  WITH CHECK (
    "contractId" = app_current_contract_id()
    OR EXISTS (
      SELECT 1 FROM "Contract" ct
      JOIN "Client" c ON c."id" = ct."clientId"
      WHERE ct."id" = "DocumentType"."contractId"
        AND c."organizationId" = app_current_organization_id()
    )
  );

ALTER TABLE "DocumentTypeField" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "DocumentTypeField"
  USING (
    EXISTS (
      SELECT 1 FROM "DocumentType" dt
      WHERE dt."id" = "DocumentTypeField"."documentTypeId"
        AND (
          dt."contractId" = app_current_contract_id()
          OR EXISTS (
            SELECT 1 FROM "Contract" ct
            JOIN "Client" c ON c."id" = ct."clientId"
            WHERE ct."id" = dt."contractId"
              AND c."organizationId" = app_current_organization_id()
          )
        )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM "DocumentType" dt
      WHERE dt."id" = "DocumentTypeField"."documentTypeId"
        AND (
          dt."contractId" = app_current_contract_id()
          OR EXISTS (
            SELECT 1 FROM "Contract" ct
            JOIN "Client" c ON c."id" = ct."clientId"
            WHERE ct."id" = dt."contractId"
              AND c."organizationId" = app_current_organization_id()
          )
        )
    )
  );
