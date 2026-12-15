-- Fase 1B / DEC-021: Row Level Security (RLS) como defesa final do isolamento.
--
-- Contrato de contexto (definido pela aplicação por requisição/job):
--   app.organization_id  -> organização dona do dado
--   app.contract_id      -> contrato em foco (tenant root operacional)
--   app.user_id          -> usuário autenticado (auditoria/portal do cliente)
--
-- As políticas abaixo são permissivas: liberam a linha quando o contexto de
-- organização OU de contrato confere. Sem contexto, `current_setting(..., true)`
-- retorna NULL e nenhuma linha é liberada.
--
-- IMPORTANTE (rollout): `ENABLE ROW LEVEL SECURITY` não afeta o dono da tabela.
-- A aplicação só fica efetivamente sujeita às políticas quando o `DATABASE_URL`
-- aponta para um role SEM BYPASSRLS e que NÃO seja dono das tabelas — ver
-- `prisma/rls/app_role.sql` e docs/bramen/05-DECISOES.md (DEC-021).

-- ---------------------------------------------------------------------------
-- Contexto
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_current_organization_id() RETURNS integer
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.organization_id', true), '')::integer $$;

CREATE OR REPLACE FUNCTION app_current_contract_id() RETURNS integer
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.contract_id', true), '')::integer $$;

-- ---------------------------------------------------------------------------
-- Organização / assinatura
-- ---------------------------------------------------------------------------
ALTER TABLE "Organization" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "Organization"
  USING ("id" = app_current_organization_id())
  WITH CHECK ("id" = app_current_organization_id());

ALTER TABLE "OrganizationMembership" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "OrganizationMembership"
  USING ("organizationId" = app_current_organization_id())
  WITH CHECK ("organizationId" = app_current_organization_id());

ALTER TABLE "OrganizationInvitation" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "OrganizationInvitation"
  USING ("organizationId" = app_current_organization_id())
  WITH CHECK ("organizationId" = app_current_organization_id());

ALTER TABLE "Subscription" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "Subscription"
  USING ("organizationId" = app_current_organization_id())
  WITH CHECK ("organizationId" = app_current_organization_id());

-- ---------------------------------------------------------------------------
-- Carteira de clientes
-- ---------------------------------------------------------------------------
ALTER TABLE "Client" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "Client"
  USING ("organizationId" = app_current_organization_id())
  WITH CHECK ("organizationId" = app_current_organization_id());

ALTER TABLE "ClientMembership" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ClientMembership"
  USING (
    "clientId" IN (
      SELECT c."id" FROM "Client" c
      WHERE c."organizationId" = app_current_organization_id()
    )
  )
  WITH CHECK (
    "clientId" IN (
      SELECT c."id" FROM "Client" c
      WHERE c."organizationId" = app_current_organization_id()
    )
  );

ALTER TABLE "ClientInvitation" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ClientInvitation"
  USING (
    "clientId" IN (
      SELECT c."id" FROM "Client" c
      WHERE c."organizationId" = app_current_organization_id()
    )
  )
  WITH CHECK (
    "clientId" IN (
      SELECT c."id" FROM "Client" c
      WHERE c."organizationId" = app_current_organization_id()
    )
  );

ALTER TABLE "Project" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "Project"
  USING (
    "clientId" IN (
      SELECT c."id" FROM "Client" c
      WHERE c."organizationId" = app_current_organization_id()
    )
  )
  WITH CHECK (
    "clientId" IN (
      SELECT c."id" FROM "Client" c
      WHERE c."organizationId" = app_current_organization_id()
    )
  );

-- ---------------------------------------------------------------------------
-- Contrato (tenant root operacional)
-- ---------------------------------------------------------------------------
ALTER TABLE "Contract" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "Contract"
  USING (
    "clientId" IN (
      SELECT c."id" FROM "Client" c
      WHERE c."organizationId" = app_current_organization_id()
    )
  )
  WITH CHECK (
    "clientId" IN (
      SELECT c."id" FROM "Client" c
      WHERE c."organizationId" = app_current_organization_id()
    )
  );

ALTER TABLE "ContractDiscipline" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ContractDiscipline"
  USING (
    "contractId" = app_current_contract_id()
    OR EXISTS (
      SELECT 1 FROM "Contract" ct
      JOIN "Client" c ON c."id" = ct."clientId"
      WHERE ct."id" = "ContractDiscipline"."contractId"
        AND c."organizationId" = app_current_organization_id()
    )
  )
  WITH CHECK (
    "contractId" = app_current_contract_id()
    OR EXISTS (
      SELECT 1 FROM "Contract" ct
      JOIN "Client" c ON c."id" = ct."clientId"
      WHERE ct."id" = "ContractDiscipline"."contractId"
        AND c."organizationId" = app_current_organization_id()
    )
  );

ALTER TABLE "ContractMembership" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ContractMembership"
  USING (
    "contractId" = app_current_contract_id()
    OR EXISTS (
      SELECT 1 FROM "Contract" ct
      JOIN "Client" c ON c."id" = ct."clientId"
      WHERE ct."id" = "ContractMembership"."contractId"
        AND c."organizationId" = app_current_organization_id()
    )
  )
  WITH CHECK (
    "contractId" = app_current_contract_id()
    OR EXISTS (
      SELECT 1 FROM "Contract" ct
      JOIN "Client" c ON c."id" = ct."clientId"
      WHERE ct."id" = "ContractMembership"."contractId"
        AND c."organizationId" = app_current_organization_id()
    )
  );

ALTER TABLE "Document" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "Document"
  USING (
    "contractId" = app_current_contract_id()
    OR EXISTS (
      SELECT 1 FROM "Contract" ct
      JOIN "Client" c ON c."id" = ct."clientId"
      WHERE ct."id" = "Document"."contractId"
        AND c."organizationId" = app_current_organization_id()
    )
  )
  WITH CHECK (
    "contractId" = app_current_contract_id()
    OR EXISTS (
      SELECT 1 FROM "Contract" ct
      JOIN "Client" c ON c."id" = ct."clientId"
      WHERE ct."id" = "Document"."contractId"
        AND c."organizationId" = app_current_organization_id()
    )
  );

ALTER TABLE "Transmittal" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "Transmittal"
  USING (
    "contractId" = app_current_contract_id()
    OR EXISTS (
      SELECT 1 FROM "Contract" ct
      JOIN "Client" c ON c."id" = ct."clientId"
      WHERE ct."id" = "Transmittal"."contractId"
        AND c."organizationId" = app_current_organization_id()
    )
  )
  WITH CHECK (
    "contractId" = app_current_contract_id()
    OR EXISTS (
      SELECT 1 FROM "Contract" ct
      JOIN "Client" c ON c."id" = ct."clientId"
      WHERE ct."id" = "Transmittal"."contractId"
        AND c."organizationId" = app_current_organization_id()
    )
  );

ALTER TABLE "WorkPackage" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "WorkPackage"
  USING (
    "contractId" = app_current_contract_id()
    OR EXISTS (
      SELECT 1 FROM "Contract" ct
      JOIN "Client" c ON c."id" = ct."clientId"
      WHERE ct."id" = "WorkPackage"."contractId"
        AND c."organizationId" = app_current_organization_id()
    )
  )
  WITH CHECK (
    "contractId" = app_current_contract_id()
    OR EXISTS (
      SELECT 1 FROM "Contract" ct
      JOIN "Client" c ON c."id" = ct."clientId"
      WHERE ct."id" = "WorkPackage"."contractId"
        AND c."organizationId" = app_current_organization_id()
    )
  );

ALTER TABLE "AuditLog" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "AuditLog"
  USING (
    "contractId" = app_current_contract_id()
    OR EXISTS (
      SELECT 1 FROM "Contract" ct
      JOIN "Client" c ON c."id" = ct."clientId"
      WHERE ct."id" = "AuditLog"."contractId"
        AND c."organizationId" = app_current_organization_id()
    )
  );

-- AuditLog é append-only: políticas restritivas bloqueiam UPDATE/DELETE mesmo
-- para quem tem USING de tenant válido (defesa adicional à regra de domínio).
CREATE POLICY append_only_no_update ON "AuditLog" AS RESTRICTIVE FOR UPDATE USING (false);
CREATE POLICY append_only_no_delete ON "AuditLog" AS RESTRICTIVE FOR DELETE USING (false);

-- ---------------------------------------------------------------------------
-- Entidades filhas (herdam o isolamento do pai)
-- ---------------------------------------------------------------------------
ALTER TABLE "Revision" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "Revision"
  USING (
    EXISTS (
      SELECT 1 FROM "Document" d
      WHERE d."id" = "Revision"."documentId"
        AND (
          d."contractId" = app_current_contract_id()
          OR EXISTS (
            SELECT 1 FROM "Contract" ct
            JOIN "Client" c ON c."id" = ct."clientId"
            WHERE ct."id" = d."contractId"
              AND c."organizationId" = app_current_organization_id()
          )
        )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM "Document" d
      WHERE d."id" = "Revision"."documentId"
        AND (
          d."contractId" = app_current_contract_id()
          OR EXISTS (
            SELECT 1 FROM "Contract" ct
            JOIN "Client" c ON c."id" = ct."clientId"
            WHERE ct."id" = d."contractId"
              AND c."organizationId" = app_current_organization_id()
          )
        )
    )
  );

ALTER TABLE "ApprovalWorkflow" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ApprovalWorkflow"
  USING (
    EXISTS (
      SELECT 1 FROM "Revision" r
      JOIN "Document" d ON d."id" = r."documentId"
      WHERE r."id" = "ApprovalWorkflow"."revisionId"
        AND (
          d."contractId" = app_current_contract_id()
          OR EXISTS (
            SELECT 1 FROM "Contract" ct
            JOIN "Client" c ON c."id" = ct."clientId"
            WHERE ct."id" = d."contractId"
              AND c."organizationId" = app_current_organization_id()
          )
        )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM "Revision" r
      JOIN "Document" d ON d."id" = r."documentId"
      WHERE r."id" = "ApprovalWorkflow"."revisionId"
        AND (
          d."contractId" = app_current_contract_id()
          OR EXISTS (
            SELECT 1 FROM "Contract" ct
            JOIN "Client" c ON c."id" = ct."clientId"
            WHERE ct."id" = d."contractId"
              AND c."organizationId" = app_current_organization_id()
          )
        )
    )
  );

ALTER TABLE "TransmittalItem" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "TransmittalItem"
  USING (
    EXISTS (
      SELECT 1 FROM "Transmittal" t
      WHERE t."id" = "TransmittalItem"."transmittalId"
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
      WHERE t."id" = "TransmittalItem"."transmittalId"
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

ALTER TABLE "TimeLog" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "TimeLog"
  USING (
    EXISTS (
      SELECT 1 FROM "Document" d
      WHERE d."id" = "TimeLog"."documentId"
        AND (
          d."contractId" = app_current_contract_id()
          OR EXISTS (
            SELECT 1 FROM "Contract" ct
            JOIN "Client" c ON c."id" = ct."clientId"
            WHERE ct."id" = d."contractId"
              AND c."organizationId" = app_current_organization_id()
          )
        )
    )
    OR EXISTS (
      SELECT 1 FROM "WorkPackage" w
      WHERE w."id" = "TimeLog"."workPackageId"
        AND (
          w."contractId" = app_current_contract_id()
          OR EXISTS (
            SELECT 1 FROM "Contract" ct
            JOIN "Client" c ON c."id" = ct."clientId"
            WHERE ct."id" = w."contractId"
              AND c."organizationId" = app_current_organization_id()
          )
        )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM "Document" d
      WHERE d."id" = "TimeLog"."documentId"
        AND (
          d."contractId" = app_current_contract_id()
          OR EXISTS (
            SELECT 1 FROM "Contract" ct
            JOIN "Client" c ON c."id" = ct."clientId"
            WHERE ct."id" = d."contractId"
              AND c."organizationId" = app_current_organization_id()
          )
        )
    )
    OR EXISTS (
      SELECT 1 FROM "WorkPackage" w
      WHERE w."id" = "TimeLog"."workPackageId"
        AND (
          w."contractId" = app_current_contract_id()
          OR EXISTS (
            SELECT 1 FROM "Contract" ct
            JOIN "Client" c ON c."id" = ct."clientId"
            WHERE ct."id" = w."contractId"
              AND c."organizationId" = app_current_organization_id()
          )
        )
    )
  );

ALTER TABLE "DocumentLink" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "DocumentLink"
  USING (
    EXISTS (
      SELECT 1 FROM "Document" d
      WHERE d."id" = "DocumentLink"."sourceDocId"
        AND (
          d."contractId" = app_current_contract_id()
          OR EXISTS (
            SELECT 1 FROM "Contract" ct
            JOIN "Client" c ON c."id" = ct."clientId"
            WHERE ct."id" = d."contractId"
              AND c."organizationId" = app_current_organization_id()
          )
        )
    )
    AND EXISTS (
      SELECT 1 FROM "Document" d
      WHERE d."id" = "DocumentLink"."targetDocId"
        AND (
          d."contractId" = app_current_contract_id()
          OR EXISTS (
            SELECT 1 FROM "Contract" ct
            JOIN "Client" c ON c."id" = ct."clientId"
            WHERE ct."id" = d."contractId"
              AND c."organizationId" = app_current_organization_id()
          )
        )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM "Document" d
      WHERE d."id" = "DocumentLink"."sourceDocId"
        AND (
          d."contractId" = app_current_contract_id()
          OR EXISTS (
            SELECT 1 FROM "Contract" ct
            JOIN "Client" c ON c."id" = ct."clientId"
            WHERE ct."id" = d."contractId"
              AND c."organizationId" = app_current_organization_id()
          )
        )
    )
    AND EXISTS (
      SELECT 1 FROM "Document" d
      WHERE d."id" = "DocumentLink"."targetDocId"
        AND (
          d."contractId" = app_current_contract_id()
          OR EXISTS (
            SELECT 1 FROM "Contract" ct
            JOIN "Client" c ON c."id" = ct."clientId"
            WHERE ct."id" = d."contractId"
              AND c."organizationId" = app_current_organization_id()
          )
        )
    )
  );
