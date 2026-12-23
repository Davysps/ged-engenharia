import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Client as PgClient } from 'pg';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import request from 'supertest';

// Config antes de imports do app (envs usados no import-time)
process.env.AWS_SQS_OCR_QUEUE_URL = '';
process.env.GED_INTERNAL_SECRET ??= 'rls-runtime-internal-secret';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test_jwt_secret_12345';
process.env.JWT_ALLOW_HS256 = 'true';

// Imports estáticos (owner/BYPASSRLS) para setup/cleanup
import { prisma as ownerPrisma } from '../../src/prisma';
import { purgeOrganizationsBySlugPrefix, purgeUsersByEmailPrefix } from '../helpers/testData';

const ORG_PREFIX = 'org-rls-rt-';
const USER_PREFIX = 'rls-rt-';
const ROLE_NAME = 'bramen_rls_runtime';
const ROLE_PASSWORD = randomBytes(16).toString('hex'); // 32 hex chars, URL-safe

const MIGRATION_SQL = resolve(process.cwd(), 'prisma/migrations/20261215130000_rls_tenant_isolation/migration.sql');
const FASE3_RLS_MIGRATION_SQL = resolve(process.cwd(), 'prisma/migrations/20261216090000_fase3_rls_document_types/migration.sql');
const GRD_V2_RLS_MIGRATION_SQL = resolve(process.cwd(), 'prisma/migrations/20261220140000_fase4_grd_v2/migration.sql');
const PORTAL_WEBHOOKS_RLS_MIGRATION_SQL = resolve(process.cwd(), 'prisma/migrations/20261221120000_fase4_portal_notifications_webhooks/migration.sql');
const AI_GATEWAY_RLS_MIGRATION_SQL = resolve(process.cwd(), 'prisma/rls/fase5_ai_gateway_rls.sql');
const AI_EXTRACTION_RLS_MIGRATION_SQL = resolve(process.cwd(), 'prisma/rls/fase5_ai_extraction_rls.sql');
const AI_SEMANTIC_RLS_MIGRATION_SQL = resolve(process.cwd(), 'prisma/rls/fase5_ai_semantic_rls.sql');
const FASE6_COLLABORATION_RLS_MIGRATION_SQL = resolve(process.cwd(), 'prisma/rls/fase6_collaboration_rls.sql');

// Variáveis declaradas no escopo do describe para acesso nos testes
let suffix: string;

async function ensurePolicyFromMigration(filePath: string, table: string): Promise<void> {
  const [{ count }] = await ownerPrisma.$queryRaw<{ count: bigint }[]>`
    SELECT count(*) AS count FROM pg_policies
    WHERE schemaname = 'public' AND policyname = 'tenant_isolation' AND tablename = ${table}`;
  if (Number(count) > 0) return;

  const connectionString = process.env.DATABASE_URL!;
  const client = new PgClient({ connectionString });
  await client.connect();
  try {
    await client.query(readFileSync(filePath, 'utf8'));
  } finally {
    await client.end();
  }
}

async function ensureRlsPoliciesApplied(): Promise<void> {
  await ensurePolicyFromMigration(MIGRATION_SQL, 'Document');
  await ensurePolicyFromMigration(FASE3_RLS_MIGRATION_SQL, 'DocumentType');
  await ensurePolicyFromMigration(GRD_V2_RLS_MIGRATION_SQL, 'TransmittalRecipient');
  await ensurePolicyFromMigration(PORTAL_WEBHOOKS_RLS_MIGRATION_SQL, 'OutboundWebhook');
  await ensurePolicyFromMigration(PORTAL_WEBHOOKS_RLS_MIGRATION_SQL, 'WebhookDelivery');
  await ensurePolicyFromMigration(PORTAL_WEBHOOKS_RLS_MIGRATION_SQL, 'EmailOutbox');
  await ensurePolicyFromMigration(AI_GATEWAY_RLS_MIGRATION_SQL, 'AiUsageLog');
  await ensurePolicyFromMigration(AI_EXTRACTION_RLS_MIGRATION_SQL, 'AiExtractionSuggestion');
  await ensurePolicyFromMigration(AI_SEMANTIC_RLS_MIGRATION_SQL, 'DocumentChunk');
  await ensurePolicyFromMigration(FASE6_COLLABORATION_RLS_MIGRATION_SQL, 'CollaborationComment');
}

async function provisionRuntimeRole(): Promise<void> {
  const connectionString = process.env.DATABASE_URL!;
  const client = new PgClient({ connectionString });
  await client.connect();
  try {
    // Role LOGIN NOBYPASSRLS com grants equivalentes a prisma/rls/app_role.sql
    await client.query(`
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = ${client.escapeLiteral(ROLE_NAME)}) THEN
          ALTER ROLE ${client.escapeIdentifier(ROLE_NAME)} WITH LOGIN PASSWORD ${client.escapeLiteral(ROLE_PASSWORD)} NOBYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
        ELSE
          CREATE ROLE ${client.escapeIdentifier(ROLE_NAME)} LOGIN PASSWORD ${client.escapeLiteral(ROLE_PASSWORD)} NOBYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
        END IF;
      END $$;
    `);
    await client.query(`GRANT USAGE ON SCHEMA public TO ${client.escapeIdentifier(ROLE_NAME)}`);
    await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${client.escapeIdentifier(ROLE_NAME)}`);
    await client.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${client.escapeIdentifier(ROLE_NAME)}`);
    // Verifica
    const check = await client.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
      `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = $1`,
      [ROLE_NAME]
    );
    const role = check.rows[0];
    if (!role || role.rolsuper || role.rolbypassrls) {
      throw new Error(`Role ${ROLE_NAME} mal configurada: super=${role?.rolsuper} bypassrls=${role?.rolbypassrls}`);
    }
  } finally {
    await client.end();
  }
}

async function dropRuntimeRole(): Promise<void> {
  const connectionString = process.env.DATABASE_URL!; // owner URL after restore
  const client = new PgClient({ connectionString });
  await client.connect();
  try {
    // Revoga privilégios e dropa (idempotente)
    await client.query(`REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM ${ROLE_NAME}`);
    await client.query(`REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM ${ROLE_NAME}`);
    await client.query(`REVOKE USAGE ON SCHEMA public FROM ${ROLE_NAME}`);
    await client.query(`DROP ROLE IF EXISTS ${ROLE_NAME}`);
  } finally {
    await client.end();
  }
}

async function purgeTransmittalsAndTimeLogsByPrefix(): Promise<void> {
  // Raw SQL para contornar RESTRICT FKs não cobertos pelo purge padrão
  await ownerPrisma.$executeRaw`DELETE FROM "TimeLog" WHERE "userId" IN (SELECT id FROM "User" WHERE email LIKE ${USER_PREFIX + '%'})`;
  await ownerPrisma.$executeRaw`
    DELETE FROM "Transmittal"
    WHERE "contractId" IN (
      SELECT ct.id FROM "Contract" ct
      JOIN "Client" c ON c.id = ct."clientId"
      JOIN "Organization" o ON o.id = c."organizationId"
      WHERE o.slug LIKE ${ORG_PREFIX + '%'}
    )
  `;
}

let app: ReturnType<typeof import('../../src/app').createApp>;
let runtimePrisma: typeof import('../../src/prisma').prisma;
let ownerUrl: string;
let runtimeUrl: string;
let adminPrisma: typeof import('../../src/lib/db/adminPool').adminPrisma;

// Dados criados no owner
let userAId: number, userBId: number, portalUserId: number;
let orgAId: number, orgBId: number;
let clientAId: number, clientBId: number;
let contractA1Id: number, contractA2Id: number, contractBId: number;
let docA1Id: number, docBId: number;
let revA1Id: number, revBId: number;
let wfA1Id: number, wfBId: number;
let transmittalA1Id: number;
let timeLogAId: number, timeLogBId: number;
let secret: string;

describe('Fase 3.4 — RLS Runtime (role NOBYPASSRLS + RlsPool + adminBootstrap)', () => {
  beforeAll(async () => {
    // 1) Purge completo de execuções anteriores
    await purgeTransmittalsAndTimeLogsByPrefix();
    await purgeOrganizationsBySlugPrefix(ORG_PREFIX);
    await purgeUsersByEmailPrefix(USER_PREFIX);

    // 2) Garante políticas RLS aplicadas
    await ensureRlsPoliciesApplied();

    // 3) Seed de dados via owner
    const senhaHash = await bcrypt.hash('SenhaForte123!', 10);
    suffix = String(Date.now());

    const userA = await ownerPrisma.user.create({
      data: { nome: 'User A', email: `${USER_PREFIX}user-a-${suffix}@exemplo.com`, senhaHash, globalRole: 'USER' },
    });
    userAId = userA.id;

    const userB = await ownerPrisma.user.create({
      data: { nome: 'User B', email: `${USER_PREFIX}user-b-${suffix}@exemplo.com`, senhaHash, globalRole: 'USER' },
    });
    userBId = userB.id;

    const portalUser = await ownerPrisma.user.create({
      data: { nome: 'Portal User', email: `${USER_PREFIX}portal-${suffix}@exemplo.com`, senhaHash, globalRole: 'USER', isClient: true },
    });
    portalUserId = portalUser.id;

    const orgA = await ownerPrisma.organization.create({
      data: { nome: 'Org Runtime A', slug: `${ORG_PREFIX}a-${suffix}` },
    });
    orgAId = orgA.id;

    const orgB = await ownerPrisma.organization.create({
      data: { nome: 'Org Runtime B', slug: `${ORG_PREFIX}b-${suffix}` },
    });
    orgBId = orgB.id;

    await ownerPrisma.organizationMembership.create({
      data: { userId: userAId, organizationId: orgAId, role: 'ORG_ADMIN' },
    });
    await ownerPrisma.organizationMembership.create({
      data: { userId: userBId, organizationId: orgBId, role: 'ORG_ADMIN' },
    });

    const clientA = await ownerPrisma.client.create({
      data: { nome: 'Cliente Runtime A', organizationId: orgA.id },
    });
    clientAId = clientA.id;

    const clientB = await ownerPrisma.client.create({
      data: { nome: 'Cliente Runtime B', organizationId: orgB.id },
    });
    clientBId = clientB.id;

    await ownerPrisma.clientMembership.create({
      data: { clientId: clientAId, userId: portalUserId, role: 'CLIENT_REVIEWER' },
    });

    const contractA1 = await ownerPrisma.contract.create({
      data: { codigo: `RTA1-${suffix}`, nome: 'Contrato Runtime A1', clientId: clientA.id },
    });
    contractA1Id = contractA1.id;

    const contractA2 = await ownerPrisma.contract.create({
      data: { codigo: `RTA2-${suffix}`, nome: 'Contrato Runtime A2', clientId: clientA.id },
    });
    contractA2Id = contractA2.id;

    const contractB = await ownerPrisma.contract.create({
      data: { codigo: `RTB1-${suffix}`, nome: 'Contrato Runtime B1', clientId: clientB.id },
    });
    contractBId = contractB.id;

    await ownerPrisma.contractMembership.create({
      data: { userId: userAId, contractId: contractA1Id, role: 'GESTOR' },
    });
    await ownerPrisma.contractMembership.create({
      data: { userId: userAId, contractId: contractA2Id, role: 'COORDENADOR' },
    });

    const docA1 = await ownerPrisma.document.create({
      data: {
        contractId: contractA1Id,
        codigoDocumento: `RTA1-DOC-${suffix}`,
        titulo: 'Documento Runtime A1',
        createdById: userAId,
      },
    });
    docA1Id = docA1.id;

    const docB = await ownerPrisma.document.create({
      data: {
        contractId: contractBId,
        codigoDocumento: `RTB1-DOC-${suffix}`,
        titulo: 'Documento Runtime B1',
        createdById: userBId,
      },
    });
    docBId = docB.id;

    const revA1 = await ownerPrisma.revision.create({
      data: {
        documentId: docA1Id,
        versionLabel: 'R0',
        filePath: `https://bucket/contratos/${docA1.codigoDocumento}.pdf`,
        fileHash: `hash-${docA1.codigoDocumento}`,
        status: 'EM_REVISAO',
      },
    });
    revA1Id = revA1.id;

    const revB = await ownerPrisma.revision.create({
      data: {
        documentId: docBId,
        versionLabel: 'R0',
        filePath: `https://bucket/contratos/${docB.codigoDocumento}.pdf`,
        fileHash: `hash-${docB.codigoDocumento}`,
        status: 'EM_REVISAO',
      },
    });
    revBId = revB.id;

    const wfA1 = await ownerPrisma.approvalWorkflow.create({
      data: {
        revisionId: revA1Id,
        requesterId: userAId,
        stage: 'VERIFICACAO',
        status: 'PENDENTE',
      },
    });
    wfA1Id = wfA1.id;

    const wfB = await ownerPrisma.approvalWorkflow.create({
      data: {
        revisionId: revBId,
        requesterId: userBId,
        stage: 'VERIFICACAO',
        status: 'PENDENTE',
      },
    });
    wfBId = wfB.id;

    const transmittalA1 = await ownerPrisma.transmittal.create({
      data: {
        contractId: contractA1Id,
        codigo: `GRD-RT-${suffix}`,
        assunto: 'Teste GRD Runtime',
        proposito: 'PARA_CONHECIMENTO',
        createdById: userAId,
        status: 'EM_PROCESSAMENTO',
      },
    });
    transmittalA1Id = transmittalA1.id;

    const timeLogA = await ownerPrisma.timeLog.create({
      data: {
        userId: userAId,
        documentId: docA1Id,
        horas: 1.5,
        data: new Date(),
        descricao: 'TimeLog Runtime A',
      },
    });
    timeLogAId = timeLogA.id;

    const timeLogB = await ownerPrisma.timeLog.create({
      data: {
        userId: userBId,
        documentId: docBId,
        horas: 2,
        data: new Date(),
        descricao: 'TimeLog Runtime B',
      },
    });
    timeLogBId = timeLogB.id;

    // 4) Provisiona role de runtime
    await provisionRuntimeRole();

    // 5) Swap de env + reimport dinâmico
    ownerUrl = process.env.DATABASE_URL!;
    runtimeUrl = new URL(ownerUrl);
    runtimeUrl.username = ROLE_NAME;
    runtimeUrl.password = ROLE_PASSWORD;
    // Neon: remove '-pooler' do hostname para conexão direta (sem PgBouncer)
    runtimeUrl.hostname = runtimeUrl.hostname.replace(/-pooler(?=\.)/, '');

    process.env.ADMIN_DATABASE_URL = ownerUrl;
    process.env.DATABASE_URL = runtimeUrl.toString();

    // Reimporta módulos com novo DATABASE_URL
    vi.resetModules();

    const [{ createApp }, { prisma: freshPrisma }, { adminPrisma: freshAdmin }] = await Promise.all([
      import('../../src/app'),
      import('../../src/prisma'),
      import('../../src/lib/db/adminPool'),
    ]);

    runtimePrisma = freshPrisma;
    adminPrisma = freshAdmin;
    app = createApp();
    secret = process.env.JWT_SECRET || 'test_jwt_secret_12345';
  }, 120000);

  afterAll(async () => {
    // Desconecta pools de runtime antes de dropar role
    if (runtimePrisma) await runtimePrisma.$disconnect();
    if (adminPrisma) await adminPrisma.$disconnect();

    // Restaura env original
    process.env.DATABASE_URL = ownerUrl;
    if (process.env.ADMIN_DATABASE_URL === ownerUrl) {
      delete process.env.ADMIN_DATABASE_URL;
    }

    // Cleanup via owner
    await purgeTransmittalsAndTimeLogsByPrefix();
    await purgeOrganizationsBySlugPrefix(ORG_PREFIX);
    await purgeUsersByEmailPrefix(USER_PREFIX);

    // DROPA role de runtime
    await dropRuntimeRole();

    await ownerPrisma.$disconnect();
  });

  // ================================================================
  // SEÇÃO A — adminBootstrap helpers (rodam via adminPrisma = owner)
  // ================================================================
  it('resolveContractScope retorna orgA via adminPrisma', async () => {
    const { resolveContractScope } = await import('../../src/lib/db/adminBootstrap');
    const scope = await resolveContractScope(contractA1Id);
    expect(scope).toEqual({ contractId: contractA1Id, organizationId: orgAId });
  });

  it('resolveDocumentScope inclui clientId e orgA', async () => {
    const { resolveDocumentScope } = await import('../../src/lib/db/adminBootstrap');
    const scope = await resolveDocumentScope(docA1Id);
    expect(scope).toMatchObject({
      documentId: docA1Id,
      contractId: contractA1Id,
      clientId: clientAId,
      organizationId: orgAId,
    });
  });

  it('resolveApprovalScope resolve via revision→document→contract', async () => {
    const { resolveApprovalScope } = await import('../../src/lib/db/adminBootstrap');
    const scope = await resolveApprovalScope(wfA1Id);
    expect(scope).toEqual({ contractId: contractA1Id, organizationId: orgAId });
  });

  it('resolveTransmittalScope resolve via contract→client→organization', async () => {
    const { resolveTransmittalScope } = await import('../../src/lib/db/adminBootstrap');
    const scope = await resolveTransmittalScope(transmittalA1Id);
    expect(scope).toEqual({ contractId: contractA1Id, organizationId: orgAId });
  });

  it('resolveTimeLogScope resolve via document→contract→client→organization', async () => {
    const { resolveTimeLogScope } = await import('../../src/lib/db/adminBootstrap');
    const scope = await resolveTimeLogScope(timeLogAId);
    expect(scope).toMatchObject({
      timeLogId: timeLogAId,
      documentId: docA1Id,
      contractId: contractA1Id,
      organizationId: orgAId,
    });
  });

  it('findContractMembershipOrganizationIds lista orgA para userA', async () => {
    const { findContractMembershipOrganizationIds } = await import('../../src/lib/db/adminBootstrap');
    const orgIds = await findContractMembershipOrganizationIds(userAId);
    expect(orgIds).toContain(orgAId);
    expect(orgIds).not.toContain(orgBId);
  });

  it('findClientMembershipOrganizationIds lista orgA para portalUser', async () => {
    const { findClientMembershipOrganizationIds } = await import('../../src/lib/db/adminBootstrap');
    const orgIds = await findClientMembershipOrganizationIds(portalUserId);
    expect(orgIds).toContain(orgAId);
  });

  it('findUserMembershipInfoByEmail detecta membership de orgA para userA', async () => {
    const { findUserMembershipInfoByEmail } = await import('../../src/lib/db/adminBootstrap');
    const info = await findUserMembershipInfoByEmail(`${USER_PREFIX}user-a-${Date.now()}@exemplo.com`);
    // userA existe e tem OrganizationMembership
    const userAEmail = (await ownerPrisma.user.findUnique({ where: { id: userAId }, select: { email: true } }))!.email;
    const infoReal = await findUserMembershipInfoByEmail(userAEmail);
    expect(infoReal).not.toBeNull();
    expect(infoReal!.hasOrganizationMembership).toBe(true);
    expect(infoReal!.isClient).toBe(false);
  });

  it('role runtime conecta e tem atributos corretos (NOBYPASSRLS)', async () => {
    const client = new PgClient({ connectionString: runtimeUrl.toString() });
    await client.connect();
    try {
      const user = await client.query(`SELECT current_user AS u`);
      expect(user.rows[0].u).toBe(ROLE_NAME);
      const check = await client.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
        `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = $1`,
        [ROLE_NAME]
      );
      expect(check.rows[0].rolsuper).toBe(false);
      expect(check.rows[0].rolbypassrls).toBe(false);
    } finally {
      await client.end();
    }
  });

  // ================================================================
  // SEÇÃO B — Autenticação sob role NOBYPASSRLS
  // ================================================================
  let tokenA: string, tokenB: string, tokenPortal: string;

  it('POST /auth/login userA → 200 + token (User/RefreshToken sem RLS)', async () => {
    const res = await request(app).post('/auth/login').send({ email: `${USER_PREFIX}user-a-${suffix}@exemplo.com`, senha: 'SenhaForte123!' });
    expect(res.status).toBe(200);
    expect(res.body.token).toBeDefined();
    tokenA = res.body.token;
  });

  it('POST /auth/login portalUser → 200 + token (isClient)', async () => {
    const res = await request(app).post('/auth/login').send({ email: `${USER_PREFIX}portal-${suffix}@exemplo.com`, senha: 'SenhaForte123!' });
    expect(res.status).toBe(200);
    expect(res.body.token).toBeDefined();
    tokenPortal = res.body.token;
  });

  // ================================================================
  // SEÇÃO C — Fluxos HTTP positivos (userA = orgA)
  // ================================================================
  const authA = () => ({ Authorization: `Bearer ${tokenA}` });

  it('GET /health', async () => {
    await request(app).get('/health').expect(200);
  });

  it('GET /organizations → lista orgA (não orgB)', async () => {
    const res = await request(app).get('/organizations').set(authA()).expect(200);
    const orgs = res.body.organizations;
    expect(orgs.some((o: any) => o.id === orgAId)).toBe(true);
    expect(orgs.some((o: any) => o.id === orgBId)).toBe(false);
  });

  it('POST /organizations → cria org C (bootstrap adminPrisma)', async () => {
    const slug = `${ORG_PREFIX}c-${Date.now()}`;
    const res = await request(app)
      .post('/organizations')
      .set(authA())
      .send({ nome: 'Org Runtime C', slug, cnpj: `11.222.333/000${Math.floor(Math.random() * 10)}` })
      .expect(201);
    expect(res.body.organization.slug).toBe(slug);
    expect(res.body.organization.role).toBe('ORG_ADMIN');
  });

  it('GET /projects → árvore com clientA + contratos A1/A2 (sem B)', async () => {
    const res = await request(app).get('/projects').set(authA()).expect(200);
    const clients = res.body;
    const clientA = clients.find((c: any) => c.id === clientAId);
    expect(clientA).toBeDefined();
    const contractIds = clientA.projects.flatMap((p: any) => p.contracts.map((ct: any) => ct.id));
    expect(contractIds).toContain(contractA1Id);
    expect(contractIds).toContain(contractA2Id);
    expect(contractIds).not.toContain(contractBId);
  });

  it('GET /projects/:contractA1Id → detalhe do contrato A1', async () => {
    await request(app).get(`/projects/${contractA1Id}`).set(authA()).expect(200);
  });

  it('GET /projects/:contractA1Id/documents → lista docA1 (não docB)', async () => {
    const res = await request(app).get(`/projects/${contractA1Id}/documents`).set(authA()).expect(200);
    const docs = res.body;
    expect(docs.some((d: any) => d.id === docA1Id)).toBe(true);
    expect(docs.some((d: any) => d.id === docBId)).toBe(false);
  });

  it('GET /documents/:docA1Id → detalhe do documento A1', async () => {
    const res = await request(app).get(`/documents/${docA1Id}`).set(authA()).expect(200);
    expect(res.body.id).toBe(docA1Id);
  });

  it('GET /approvals?contractId=contractA1Id → lista com wfA1 pendente', async () => {
    const res = await request(app).get(`/approvals?contractId=${contractA1Id}`).set(authA()).expect(200);
    const approvals = res.body;
    expect(approvals.some((a: any) => a.id === wfA1Id)).toBe(true);
  });

  it('POST /approvals/:wfA1Id/action {status: APROVADO} → 200 (VERIFICACAO→APROVACAO)', async () => {
    const res = await request(app)
      .post(`/approvals/${wfA1Id}/action`)
      .set(authA())
      .send({ status: 'APROVADO' })
      .expect(200);
    expect(res.body.message).toContain('APROVADO');
  });

  it('GET /timesheets?documentId=docA1Id → lista timeLogA', async () => {
    const res = await request(app)
      .get(`/timesheets?documentId=${docA1Id}`)
      .set(authA())
      .expect(200);
    expect(res.body.some((t: any) => t.id === timeLogAId)).toBe(true);
  });

  it('POST /timesheets → cria novo apontamento em docA1', async () => {
    const res = await request(app)
      .post('/timesheets')
      .set(authA())
      .send({
        documentId: docA1Id,
        horas: 2.5,
        data: new Date().toISOString().split('T')[0],
        descricao: 'Novo apontamento runtime',
        workPackageId: null,
      })
      .expect(201);
    expect(res.body.id).toBeDefined();
  });

  it('DELETE /timesheets/:timeLogAId → remove próprio apontamento', async () => {
    await request(app).delete(`/timesheets/${timeLogAId}`).set(authA()).expect(200);
  });

  it('DELETE /timesheets/:timeLogBId → 404 (não é autor)', async () => {
    await request(app).delete(`/timesheets/${timeLogBId}`).set(authA()).expect(404);
  });

  it('POST /clients → cria cliente C em orgA', async () => {
    const res = await request(app)
      .post('/clients')
      .set({ ...authA(), 'x-organization-id': String(orgAId) })
      .send({ nome: 'Cliente Runtime C', cnpj: `99.888.777/000${Math.floor(Math.random() * 10)}` })
      .expect(201);
    expect(res.body.client.id).toBeDefined();
    // Captura clientCId para testes de convite (usado adiante)
    globalThis.__clientCId = res.body.client.id;
  });

  it('POST /clients/:clientC/invitations → cria convite', async () => {
    const clientCId = globalThis.__clientCId as number;
    const res = await request(app)
      .post(`/clients/${clientCId}/invitations`)
      .set({ ...authA(), 'x-organization-id': String(orgAId) })
      .send({ email: `convite-${Date.now()}@exemplo.com`, role: 'CLIENT_VIEWER' })
      .expect(201);
    expect(res.body.inviteUrl).toContain('/convite/');
    const token = res.body.inviteUrl.split('/convite/')[1];
    globalThis.__inviteToken = token;
  });

  it('GET /invitations/:token/preview → dados do convite', async () => {
    const token = globalThis.__inviteToken as string;
    const res = await request(app).get(`/invitations/${token}/preview`).expect(200);
    expect(res.body.invitation.email).toBeDefined();
  });

  it('POST /invitations/:token/accept → aceita convite + cria usuário portal', async () => {
    const token = globalThis.__inviteToken as string;
    const nome = `Convidado Aceito ${Date.now()}`;
    const res = await request(app)
      .post(`/invitations/${token}/accept`)
      .send({ nome, senha: 'SenhaConvite123!' })
      .expect(200);
    expect(res.body.message).toContain('sucesso');
    globalThis.__acceptedUser = { email: res.body.user.email, nome };
  });

  it('POST /auth/login usuário aceito → GET /portal/contracts → vê cliente C', async () => {
    const { email } = globalThis.__acceptedUser as { email: string; nome: string };
    const login = await request(app).post('/auth/login').send({ email, senha: 'SenhaConvite123!' }).expect(200);
    const res = await request(app).get('/portal/contracts').set({ Authorization: `Bearer ${login.body.token}` }).expect(200);
    const clients = res.body.clients;
    const clientC = clients.find((c: any) => c.client.id === globalThis.__clientCId);
    expect(clientC).toBeDefined();
  });

  it('GET /portal/contracts (portalUser) → vê clientA + contractA1', async () => {
    const res = await request(app).get('/portal/contracts').set({ Authorization: `Bearer ${tokenPortal}` }).expect(200);
    const clients = res.body.clients;
    const clientA = clients.find((c: any) => c.client.id === clientAId);
    expect(clientA).toBeDefined();
    const contractIds = clientA.contracts.map((ct: any) => ct.id);
    expect(contractIds).toContain(contractA1Id);
  });

  it('PATCH /webhooks/transmittals/:transmittalA1Id/complete sem secret → 401', async () => {
    await request(app)
      .patch(`/webhooks/transmittals/${transmittalA1Id}/complete`)
      .send({ zipUrl: 'https://s3/zip', pdfCapaUrl: 'https://s3/capa' })
      .expect(401);
  });

  it('PATCH /webhooks/transmittals/:transmittalA1Id/complete com secret → 200', async () => {
    await request(app)
      .patch(`/webhooks/transmittals/${transmittalA1Id}/complete`)
      .set('x-internal-secret', process.env.GED_INTERNAL_SECRET!)
      .send({ zipUrl: 'https://s3/zip', pdfCapaUrl: 'https://s3/capa' })
      .expect(200);
  });

  it('PATCH /documents/:docA1Id/metadata (formato novo) → 200', async () => {
    await request(app)
      .patch(`/documents/${docA1Id}/metadata`)
      .set('x-internal-secret', process.env.GED_INTERNAL_SECRET!)
      .send({ documentId: docA1Id, revisionId: revA1Id, status: 'COMPLETED', extractedText: 'Texto OCR runtime' })
      .expect(200);
  });

  // ================================================================
  // SEÇÃO D — Negativos cross-tenant (userA → orgB)
  // ================================================================

  it('GET /documents/:docBId (userA) → 403', async () => {
    await request(app).get(`/documents/${docBId}`).set(authA()).expect(403);
  });

  it('GET /projects/:contractBId/documents (userA) → 403', async () => {
    await request(app).get(`/projects/${contractBId}/documents`).set(authA()).expect(403);
  });

  it('POST /approvals/:wfBId/action (userA) → 403', async () => {
    await request(app)
      .post(`/approvals/${wfBId}/action`)
      .set(authA())
      .send({ status: 'APROVADO' })
      .expect(403);
  });

  it('POST /timesheets com documentId=docBId (userA) → 403', async () => {
    await request(app)
      .post('/timesheets')
      .set(authA())
      .send({
        documentId: docBId,
        horas: 1,
        data: new Date().toISOString().split('T')[0],
        descricao: 'Tentativa cross-tenant',
      })
      .expect(403);
  });

  it('GET /timesheets?documentId=docBId (userA) → 403', async () => {
    await request(app).get(`/timesheets?documentId=${docBId}`).set(authA()).expect(403);
  });

  it('POST /clients com x-organization-id=orgB (userA) → 403', async () => {
    await request(app)
      .post('/clients')
      .set({ ...authA(), 'x-organization-id': String(orgBId) })
      .send({ nome: 'Hack', cnpj: '11.111.111/0001-11' })
      .expect(403);
  });

  it('GET /audit-logs?contractId=contractBId (userA) → 403', async () => {
    await request(app).get(`/audit-logs?contractId=${contractBId}`).set(authA()).expect(403);
  });

  // ================================================================
  // SEÇÃO E — RLS fail-closed direto no Prisma (runtimePrisma)
  // ================================================================

  it('sem contexto: document.findMany → [] (fail-closed)', async () => {
    const docs = await runtimePrisma.document.findMany({ select: { id: true } });
    expect(docs).toHaveLength(0);
  });

  it('contexto orgA via runWithTenant: findMany → docA1 (não docB)', async () => {
    const { runWithTenant } = await import('../../src/lib/tenantContext');
    const docs = await runWithTenant({ userId: userAId, contractId: contractA1Id, organizationId: orgAId }, () =>
      runtimePrisma.document.findMany({ select: { id: true, contractId: true } })
    );
    expect(docs.map((d) => d.id)).toContain(docA1Id);
    expect(docs.map((d) => d.id)).not.toContain(docBId);
  });

  it('contexto orgA: findUnique cross-tenant (docB) → null', async () => {
    const { runWithTenant } = await import('../../src/lib/tenantContext');
    const doc = await runWithTenant({ userId: userAId, contractId: contractA1Id, organizationId: orgAId }, () =>
      runtimePrisma.document.findUnique({ where: { id: docBId }, select: { id: true } })
    );
    expect(doc).toBeNull();
  });

  it('contexto orgB: findUnique docB visível, docA1 invisível', async () => {
    const { runWithTenant } = await import('../../src/lib/tenantContext');
    const docB = await runWithTenant({ userId: userAId, contractId: contractBId, organizationId: orgBId }, () =>
      runtimePrisma.document.findUnique({ where: { id: docBId }, select: { id: true } })
    );
    const docA1 = await runWithTenant({ userId: userAId, contractId: contractBId, organizationId: orgBId }, () =>
      runtimePrisma.document.findUnique({ where: { id: docA1Id }, select: { id: true } })
    );
    expect(docB).not.toBeNull();
    expect(docA1).toBeNull();
  });

  it('contexto orgA: update cross-tenant falha (RLS + extensão)', async () => {
    const { runWithTenant } = await import('../../src/lib/tenantContext');
    await expect(
      runWithTenant({ userId: userAId, contractId: contractA1Id, organizationId: orgAId }, () =>
        runtimePrisma.document.update({ where: { id: docBId }, data: { titulo: 'hack' } })
      )
    ).rejects.toThrow();
  });

  it('AuditLog append-only: update rejeitado pela extensão', async () => {
    await expect(
      runtimePrisma.auditLog.update({ where: { id: -1 }, data: { action: 'X' } })
    ).rejects.toThrow(/Operações de modificação ou exclusão em AuditLog são estritamente proibidas/);
  });
});
