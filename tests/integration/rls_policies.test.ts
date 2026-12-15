import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client as PgClient } from 'pg';
import bcrypt from 'bcrypt';
import { prisma } from '../../src/prisma';
import {
  withRlsContext,
  type RlsContext,
  type RlsTransaction,
} from '../../src/lib/db/rls';
import { purgeOrganizationsBySlugPrefix, purgeUsersByEmailPrefix } from '../helpers/testData';

const ORG_PREFIX = 'org-rls-';
const USER_PREFIX = 'rls-';
const MIGRATION_SQL = resolve(
  process.cwd(),
  'prisma/migrations/20261215130000_rls_tenant_isolation/migration.sql'
);

const TENANT_TABLES = [
  'Organization',
  'OrganizationMembership',
  'OrganizationInvitation',
  'Subscription',
  'Client',
  'ClientMembership',
  'ClientInvitation',
  'Project',
  'Contract',
  'ContractDiscipline',
  'ContractMembership',
  'Document',
  'Transmittal',
  'WorkPackage',
  'AuditLog',
  'Revision',
  'ApprovalWorkflow',
  'TransmittalItem',
  'TimeLog',
  'DocumentLink',
];

/**
 * Role de teste sem BYPASSRLS: o dono do banco no Neon (`neondb_owner`) ignora
 * RLS por atributo, então o teste troca de role para comprovar as políticas
 * exatamente como o role de aplicação fará em produção.
 */
const PROBE_ROLE = 'bramen_rls_probe';

/**
 * O `prisma db push` usado no CI não executa o SQL das migrations, então a
 * suíte garante que as políticas existam aplicando o próprio arquivo versionado.
 */
async function ensureRlsPoliciesApplied(): Promise<void> {
  const [{ count }] = await prisma.$queryRaw<{ count: bigint }[]>`
    SELECT count(*) AS count FROM pg_policies
    WHERE schemaname = 'public' AND policyname = 'tenant_isolation'`;
  if (Number(count) > 0) return;

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL ausente no ambiente de teste.');

  const client = new PgClient({ connectionString });
  await client.connect();
  try {
    await client.query(readFileSync(MIGRATION_SQL, 'utf8'));
  } finally {
    await client.end();
  }
}

async function ensureProbeRole(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL ausente no ambiente de teste.');

  const client = new PgClient({ connectionString });
  await client.connect();
  try {
    await client.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${PROBE_ROLE}') THEN
          CREATE ROLE ${PROBE_ROLE} NOLOGIN NOBYPASSRLS;
        END IF;
      END
      $$;`);
    await client.query(`GRANT ${PROBE_ROLE} TO CURRENT_USER`);
    await client.query(`GRANT USAGE ON SCHEMA public TO ${PROBE_ROLE}`);
    await client.query(
      `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${PROBE_ROLE}`
    );
    await client.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${PROBE_ROLE}`);
  } finally {
    await client.end();
  }
}

async function dropProbeRole(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) return;

  const client = new PgClient({ connectionString });
  await client.connect();
  try {
    await client.query(`REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM ${PROBE_ROLE}`);
    await client.query(`REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM ${PROBE_ROLE}`);
    await client.query(`REVOKE ALL PRIVILEGES ON SCHEMA public FROM ${PROBE_ROLE}`);
    await client.query(`REVOKE ${PROBE_ROLE} FROM CURRENT_USER`);
    await client.query(`DROP ROLE IF EXISTS ${PROBE_ROLE}`);
  } finally {
    await client.end();
  }
}

class RollbackSignal extends Error {
  constructor(readonly result: unknown) {
    super('rollback');
  }
}

/**
 * Executa `fn` como o role de aplicação (`bramen_rls_probe`, sem BYPASSRLS) com
 * o contexto de tenant aplicado via `SET LOCAL`, e desfaz tudo no final.
 */
async function inRls<T>(scope: RlsContext, fn: (tx: RlsTransaction) => Promise<T>): Promise<T> {
  try {
    return await prisma.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL ROLE ${PROBE_ROLE}`);
        await tx.$queryRaw`SELECT
          set_config('app.organization_id', ${scope.organizationId != null ? String(scope.organizationId) : null}::text, true),
          set_config('app.contract_id', ${scope.contractId != null ? String(scope.contractId) : null}::text, true),
          set_config('app.user_id', ${scope.userId != null ? String(scope.userId) : null}::text, true)`;

        const result = await fn(tx);
        throw new RollbackSignal(result);
      },
      { timeout: 20000 }
    );
  } catch (error) {
    if (error instanceof RollbackSignal) return error.result as T;
    throw error;
  }
}

describe('RLS — isolamento por organização e contrato (DEC-021)', () => {
  let userAId: number;
  let orgAId: number;
  let orgBId: number;
  let clientAId: number;
  let contractA1Id: number;
  let contractA2Id: number;
  let contractBId: number;
  let documentA1Id: number;
  let documentBId: number;
  let auditAId: number;
  let invitationAId: number;

  beforeAll(async () => {
    await purgeOrganizationsBySlugPrefix(ORG_PREFIX);
    await purgeUsersByEmailPrefix(USER_PREFIX);
    await ensureRlsPoliciesApplied();
    await ensureProbeRole();

    const senhaHash = await bcrypt.hash('Senha123!', 10);
    const suffix = Date.now();

    const userA = await prisma.user.create({
      data: { nome: 'Usuario RLS A', email: `${USER_PREFIX}user-a-${suffix}@exemplo.com`, senhaHash },
    });
    userAId = userA.id;

    const orgA = await prisma.organization.create({
      data: { nome: 'Organizacao RLS A', slug: `${ORG_PREFIX}a-${suffix}` },
    });
    orgAId = orgA.id;

    const orgB = await prisma.organization.create({
      data: { nome: 'Organizacao RLS B', slug: `${ORG_PREFIX}b-${suffix}` },
    });
    orgBId = orgB.id;

    const clientA = await prisma.client.create({
      data: { nome: 'Cliente RLS A', organizationId: orgA.id },
    });
    clientAId = clientA.id;

    const clientB = await prisma.client.create({
      data: { nome: 'Cliente RLS B', organizationId: orgB.id },
    });

    const contractA1 = await prisma.contract.create({
      data: { codigo: `RLS-A1-${suffix}`, nome: 'Contrato RLS A1', clientId: clientA.id },
    });
    contractA1Id = contractA1.id;

    const contractA2 = await prisma.contract.create({
      data: { codigo: `RLS-A2-${suffix}`, nome: 'Contrato RLS A2', clientId: clientA.id },
    });
    contractA2Id = contractA2.id;

    const contractB = await prisma.contract.create({
      data: { codigo: `RLS-B1-${suffix}`, nome: 'Contrato RLS B1', clientId: clientB.id },
    });
    contractBId = contractB.id;

    const documentA1 = await prisma.document.create({
      data: {
        contractId: contractA1.id,
        codigoDocumento: `RLS-DOC-A1-${suffix}`,
        titulo: 'Documento RLS A1',
        createdById: userA.id,
      },
    });
    documentA1Id = documentA1.id;

    await prisma.document.create({
      data: {
        contractId: contractA2.id,
        codigoDocumento: `RLS-DOC-A2-${suffix}`,
        titulo: 'Documento RLS A2',
        createdById: userA.id,
      },
    });

    const documentB = await prisma.document.create({
      data: {
        contractId: contractB.id,
        codigoDocumento: `RLS-DOC-B1-${suffix}`,
        titulo: 'Documento RLS B1',
        createdById: userA.id,
      },
    });
    documentBId = documentB.id;

    const auditA = await prisma.auditLog.create({
      data: {
        action: 'UPLOAD_DOCUMENT',
        entity: 'Document',
        entityId: documentA1.id,
        contractId: contractA1.id,
        userId: userA.id,
      },
    });
    auditAId = auditA.id;

    await prisma.auditLog.create({
      data: {
        action: 'UPLOAD_DOCUMENT',
        entity: 'Document',
        entityId: documentB.id,
        contractId: contractB.id,
        userId: userA.id,
      },
    });

    const invitationA = await prisma.clientInvitation.create({
      data: {
        clientId: clientA.id,
        email: `${USER_PREFIX}convidado-${suffix}@exemplo.com`,
        role: 'CLIENT_VIEWER',
        tokenHash: `rls-test-${suffix}`,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        invitedByUserId: userA.id,
      },
    });
    invitationAId = invitationA.id;

    await prisma.clientMembership.create({
      data: { clientId: clientA.id, userId: userA.id, role: 'CLIENT_VIEWER' },
    });
  });

  afterAll(async () => {
    await purgeOrganizationsBySlugPrefix(ORG_PREFIX);
    await purgeUsersByEmailPrefix(USER_PREFIX);
    try {
      await dropProbeRole();
    } catch (error) {
      // Limpeza best-effort: role NOLOGIN sem BYPASSRLS não afeta segurança.
      console.warn('[RLS test] Não foi possível remover o role de teste:', error);
    }
  });

  it('existe uma política tenant_isolation em cada tabela com dados de tenant', async () => {
    const rows = await prisma.$queryRaw<{ tablename: string }[]>`
      SELECT tablename FROM pg_policies
      WHERE schemaname = 'public' AND policyname = 'tenant_isolation'`;

    const withPolicy = new Set(rows.map((row) => row.tablename));
    for (const table of TENANT_TABLES) {
      expect(withPolicy.has(table), `tabela sem política: ${table}`).toBe(true);
    }
  });

  it('sem contexto de tenant, nenhuma linha é liberada', async () => {
    const result = await inRls({}, async (tx) => {
      const documents = await tx.document.count();
      const clients = await tx.client.count();
      const contracts = await tx.contract.count();
      const audits = await tx.auditLog.count();
      return { documents, clients, contracts, audits };
    });

    expect(result).toEqual({ documents: 0, clients: 0, contracts: 0, audits: 0 });
  });

  it('contexto de contrato libera apenas os documentos daquele contrato', async () => {
    const result = await inRls({ contractId: contractA1Id }, async (tx) => {
      const documents = await tx.document.findMany({ select: { id: true, contractId: true } });
      return documents;
    });

    expect(result).toHaveLength(1);
    expect(result[0]?.id).toBe(documentA1Id);
    expect(result[0]?.contractId).toBe(contractA1Id);
  });

  it('contexto de organização libera todos os contratos da organização e nada de outra', async () => {
    const result = await inRls({ organizationId: orgAId }, async (tx) => {
      const contracts = await tx.contract.findMany({ select: { id: true, clientId: true } });
      const documents = await tx.document.findMany({ select: { id: true } });
      const clients = await tx.client.findMany({ select: { id: true } });
      const memberLinks = await tx.clientMembership.findMany({ select: { clientId: true } });
      const invitations = await tx.clientInvitation.findMany({ select: { clientId: true } });
      const audits = await tx.auditLog.findMany({ select: { id: true } });
      const projects = await tx.project.count();
      return { contracts, documents, clients, memberLinks, invitations, audits, projects };
    });

    const contractIds = result.contracts.map((row) => row.id).sort((a, b) => a - b);
    expect(contractIds).toEqual([contractA1Id, contractA2Id].sort((a, b) => a - b));
    expect(result.documents.map((row) => row.id)).not.toContain(documentBId);
    expect(result.documents).toHaveLength(2);
    expect(result.clients.map((row) => row.id)).toEqual([clientAId]);
    expect(result.memberLinks.every((row) => row.clientId === clientAId)).toBe(true);
    expect(result.invitations.map((row) => row.clientId)).toEqual([clientAId]);
    expect(result.audits.map((row) => row.id)).toEqual([auditAId]);
    expect(result.projects).toBe(0); // projeto não criado nesta suíte
  });

  it('gravação cross-tenant é bloqueada pela política WITH CHECK', async () => {
    await expect(
      inRls({ organizationId: orgAId }, async (tx) => {
        await tx.document.create({
          data: {
            contractId: contractBId,
            codigoDocumento: `RLS-HACK-${Date.now()}`,
            titulo: 'Tentativa cross-tenant',
            createdById: userAId,
          },
        });
        return 'created';
      })
    ).rejects.toThrow(/row-level security|violates/i);
  });

  it('convite de outra organização não é visível nem aceito', async () => {
    const result = await inRls({ organizationId: orgBId }, async (tx) => {
      const invitations = await tx.clientInvitation.count();
      return invitations;
    });
    expect(result).toBe(0);

    const invitation = await prisma.clientInvitation.findUniqueOrThrow({
      where: { id: invitationAId },
      select: { email: true },
    });
    expect(invitation.email).toContain(USER_PREFIX);
  });

  it('AuditLog permanece append-only mesmo com tenant válido', async () => {
    const result = await inRls({ contractId: contractA1Id }, async (tx) => {
      const before = await tx.auditLog.findMany({ select: { id: true, action: true } });
      // SQL cru para furar o bloqueio da extensão do Prisma e provar que o
      // banco também impede alteração (políticas restritivas append-only).
      const updated = await tx.$executeRaw`UPDATE "AuditLog" SET "action" = 'ALTERADO' WHERE "id" = ${auditAId}`;
      const deleted = await tx.$executeRaw`DELETE FROM "AuditLog" WHERE "id" = ${auditAId}`;
      const after = await tx.auditLog.findMany({ select: { id: true, action: true } });
      return { before, updated: Number(updated), deleted: Number(deleted), after };
    });

    expect(result.before.map((row) => row.action)).toEqual(['UPLOAD_DOCUMENT']);
    expect(result.updated).toBe(0);
    expect(result.deleted).toBe(0);
    expect(result.after.map((row) => row.action)).toEqual(['UPLOAD_DOCUMENT']);
  });

  it('withRlsContext aplica o contexto via SET LOCAL (uso por workers/jobs)', async () => {
    const rows = await withRlsContext({ organizationId: orgAId, contractId: contractA1Id }, (tx) =>
      tx.$queryRaw<{ organization_id: string | null; contract_id: string | null }[]>`
        SELECT current_setting('app.organization_id', true) AS organization_id,
               current_setting('app.contract_id', true) AS contract_id`
    );

    expect(rows[0]?.organization_id).toBe(String(orgAId));
    expect(rows[0]?.contract_id).toBe(String(contractA1Id));

    // Fora da transação o contexto não persiste (SET LOCAL).
    const [{ outside }] = await prisma.$queryRaw<{ outside: string | null }[]>`
      SELECT current_setting('app.organization_id', true) AS outside`;
    expect(outside === null || outside === '').toBe(true);
  });
});
