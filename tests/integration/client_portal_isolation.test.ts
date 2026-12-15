import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app';
import { prisma } from '../../src/prisma';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { purgeOrganizationsBySlugPrefix, purgeUsersByEmailPrefix } from '../helpers/testData';

describe('Client Portal Isolation (Fase 1B)', () => {
  const app = createApp();
  const secret = process.env.JWT_SECRET || 'test_jwt_secret_12345';

  let orgAId: number;
  let orgBId: number;
  let clientAId: number;
  let clientBId: number;

  let orgAAdminToken: string;
  let clientAUserToken: string;
  let clientBUserToken: string;

  let internalUserId: number;
  let internalUserToken: string;

  let contractAId: number;
  let contractBId: number;
  let docAInternalId: number;
  let docAPublicId: number;
  let docBInternalId: number;

  const auth = (token: string, organizationId: number) => ({
    Authorization: `Bearer ${token}`,
    'x-organization-id': String(organizationId),
  });

  beforeAll(async () => {
    await purgeOrganizationsBySlugPrefix('org-portal-iso-');
    await purgeUsersByEmailPrefix('portal-iso-');

    const senhaHash = await bcrypt.hash('Senha123!', 10);
    const suffix = Date.now();

    // Org A admin (interno)
    const orgAAdmin = await prisma.user.create({
      data: { nome: 'Org A Admin', email: `portal-iso-admin-a-${suffix}@exemplo.com`, senhaHash },
    });
    orgAAdminToken = jwt.sign({ userId: orgAAdmin.id, globalRole: 'USER' }, secret);

    // Internal user of Org A
    const internal = await prisma.user.create({
      data: { nome: 'Internal User A', email: `portal-iso-internal-a-${suffix}@exemplo.com`, senhaHash },
    });
    internalUserId = internal.id;
    internalUserToken = jwt.sign({ userId: internal.id, globalRole: 'USER' }, secret);

    // Portal user for Client A
    const portalA = await prisma.user.create({
      data: { nome: 'Cliente A User', email: `portal-iso-client-a-${suffix}@exemplo.com`, senhaHash, isClient: true },
    });
    clientAUserToken = jwt.sign({ userId: portalA.id, globalRole: 'USER' }, secret);

    // Portal user for Client B (different org)
    const portalB = await prisma.user.create({
      data: { nome: 'Cliente B User', email: `portal-iso-client-b-${suffix}@exemplo.com`, senhaHash, isClient: true },
    });
    clientBUserToken = jwt.sign({ userId: portalB.id, globalRole: 'USER' }, secret);

    // Org A
    const orgA = await prisma.organization.create({
      data: { nome: 'Org Portal Iso A', slug: `org-portal-iso-a-${suffix}` },
    });
    orgAId = orgA.id;

    // Org B
    const orgB = await prisma.organization.create({
      data: { nome: 'Org Portal Iso B', slug: `org-portal-iso-b-${suffix}` },
    });
    orgBId = orgB.id;

    await prisma.organizationMembership.createMany({
      data: [
        { organizationId: orgA.id, userId: orgAAdmin.id, role: 'ORG_ADMIN' },
        { organizationId: orgA.id, userId: internal.id, role: 'ORG_MEMBER' },
      ],
    });

    // Client A
    const clientA = await prisma.client.create({
      data: { nome: 'Cliente Portal A', organizationId: orgA.id },
    });
    clientAId = clientA.id;

    // Client B (in Org B)
    const clientB = await prisma.client.create({
      data: { nome: 'Cliente Portal B', organizationId: orgB.id },
    });
    clientBId = clientB.id;

    // Client memberships
    await prisma.clientMembership.create({
      data: { clientId: clientA.id, userId: portalA.id, role: 'CLIENT_VIEWER' },
    });
    await prisma.clientMembership.create({
      data: { clientId: clientB.id, userId: portalB.id, role: 'CLIENT_VIEWER' },
    });

    // Contracts
    const contractA = await prisma.contract.create({
      data: { nome: 'Contrato A', codigo: `CONT-ISO-A-${suffix}`, clientId: clientA.id },
    });
    contractAId = contractA.id;

    const contractB = await prisma.contract.create({
      data: { nome: 'Contrato B', codigo: `CONT-ISO-B-${suffix}`, clientId: clientB.id },
    });
    contractBId = contractB.id;

    await prisma.contractMembership.create({
      data: { contractId: contractA.id, userId: internal.id, role: 'ENGENHEIRO' },
    });

    // Discipline
    const disc = await prisma.contractDiscipline.create({
      data: { contractId: contractA.id, nome: 'Processos', codigo: 'PROC' },
    });

    // Doc A internal (R0, no approval workflow → should NOT be visible to client)
    const docAInternal = await prisma.document.create({
      data: {
        codigoDocumento: 'DOC-A-INT-001',
        titulo: 'Documento Interno A',
        contractId: contractA.id,
        contractDisciplineId: disc.id,
        createdById: internal.id,
        revisions: {
          create: {
            versionLabel: 'R0',
            filePath: 'contratos/test.pdf',
            fileHash: 'hash_internal',
            status: 'EM_ELABORACAO',
          },
        },
      },
    });
    docAInternalId = docAInternal.id;

    // Doc A public (R0 + approval workflow at CLIENTE stage → SHOULD be visible)
    const docAPublic = await prisma.document.create({
      data: {
        codigoDocumento: 'DOC-A-PUB-001',
        titulo: 'Documento Público A',
        contractId: contractA.id,
        contractDisciplineId: disc.id,
        createdById: internal.id,
        revisions: {
          create: {
            versionLabel: 'R0',
            filePath: 'contratos/test2.pdf',
            fileHash: 'hash_public',
            status: 'APROVADO',
            approvalWorkflows: {
              create: [
                { stage: 'VERIFICACAO', status: 'APROVADO', requesterId: internal.id, reviewerId: internal.id, requestedAt: new Date(), reviewedAt: new Date() },
                { stage: 'APROVACAO', status: 'APROVADO', requesterId: internal.id, reviewerId: internal.id, requestedAt: new Date(), reviewedAt: new Date() },
                { stage: 'CLIENTE', status: 'APROVADO', requesterId: internal.id, reviewerId: internal.id, requestedAt: new Date(), reviewedAt: new Date() },
              ],
            },
          },
        },
      },
    });
    docAPublicId = docAPublic.id;

    // Doc B internal (in different client's contract)
    const discB = await prisma.contractDiscipline.create({
      data: { contractId: contractB.id, nome: 'Mecânica', codigo: 'MEC' },
    });
    const docBInternal = await prisma.document.create({
      data: {
        codigoDocumento: 'DOC-B-INT-001',
        titulo: 'Documento Interno B',
        contractId: contractB.id,
        contractDisciplineId: discB.id,
        createdById: orgAAdmin.id,
        revisions: {
          create: {
            versionLabel: 'R0',
            filePath: 'contratos/test3.pdf',
            fileHash: 'hash_b',
            status: 'EM_ELABORACAO',
          },
        },
      },
    });
    docBInternalId = docBInternal.id;
  });

  afterAll(async () => {
    await purgeOrganizationsBySlugPrefix('org-portal-iso-');
    await purgeUsersByEmailPrefix('portal-iso-');
  });

  describe('List documents - client user sees only their client\'s public documents', () => {
    it('client A user lists documents of client A contract → only public doc (CLIENTE stage)', async () => {
      const res = await request(app)
        .get(`/projects/${contractAId}/documents`)
        .set('Authorization', `Bearer ${clientAUserToken}`)
        .set('x-organization-id', String(orgAId));

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
      // Only the document with CLIENTE approval workflow should appear
      expect(res.body.length).toBe(1);
      expect(res.body[0].id).toBe(docAPublicId);
      expect(res.body[0].codigoDocumento).toBe('DOC-A-PUB-001');
    });

    it('client A user cannot see documents of client B (different org)', async () => {
      const res = await request(app)
        .get(`/projects/${contractBId}/documents`)
        .set('Authorization', `Bearer ${clientAUserToken}`)
        .set('x-organization-id', String(orgAId));

      // Cross-client access denied (403 or 404)
      expect([403, 404]).toContain(res.status);
    });

    it('internal user lists all documents of their contract (including internal)', async () => {
      const res = await request(app)
        .get(`/projects/${contractAId}/documents`)
        .set('Authorization', `Bearer ${internalUserToken}`)
        .set('x-organization-id', String(orgAId));

      expect(res.status).toBe(200);
      expect(res.body.length).toBe(2); // both internal and public
      const codes = res.body.map((d: any) => d.codigoDocumento);
      expect(codes).toContain('DOC-A-INT-001');
      expect(codes).toContain('DOC-A-PUB-001');
    });

    it('internal user of different org cannot list contract A docs', async () => {
      const res = await request(app)
        .get(`/projects/${contractAId}/documents`)
        .set('Authorization', `Bearer ${clientBUserToken}`) // client B user is not member
        .set('x-organization-id', String(orgBId));

      expect([403, 404]).toContain(res.status);
    });
  });

  describe('Get document by ID - client user access', () => {
    it('client A user can get public document', async () => {
      const res = await request(app)
        .get(`/documents/${docAPublicId}`)
        .set('Authorization', `Bearer ${clientAUserToken}`)
        .set('x-organization-id', String(orgAId));

      expect(res.status).toBe(200);
      expect(res.body.id).toBe(docAPublicId);
    });

    it('client A user CANNOT get internal document (no CLIENTE stage)', async () => {
      const res = await request(app)
        .get(`/documents/${docAInternalId}`)
        .set('Authorization', `Bearer ${clientAUserToken}`)
        .set('x-organization-id', String(orgAId));

      expect([403, 404]).toContain(res.status);
    });

    it('client A user cannot get document from client B contract', async () => {
      const res = await request(app)
        .get(`/documents/${docBInternalId}`)
        .set('Authorization', `Bearer ${clientAUserToken}`)
        .set('x-organization-id', String(orgAId));

      expect([403, 404]).toContain(res.status);
    });

    it('internal user can get both internal and public documents', async () => {
      const intRes = await request(app)
        .get(`/documents/${docAInternalId}`)
        .set('Authorization', `Bearer ${internalUserToken}`)
        .set('x-organization-id', String(orgAId));
      expect(intRes.status).toBe(200);

      const pubRes = await request(app)
        .get(`/documents/${docAPublicId}`)
        .set('Authorization', `Bearer ${internalUserToken}`)
        .set('x-organization-id', String(orgAId));
      expect(pubRes.status).toBe(200);
    });
  });

  describe('Approval stamps sanitization for client users', () => {
    it('public document returned to client has ONLY CLIENTE stage workflows', async () => {
      const res = await request(app)
        .get(`/documents/${docAPublicId}`)
        .set('Authorization', `Bearer ${clientAUserToken}`)
        .set('x-organization-id', String(orgAId));

      expect(res.status).toBe(200);
      const revisions = res.body.revisions;
      expect(revisions).toHaveLength(1);
      const workflows = revisions[0].approvalWorkflows;
      // Should have exactly 1 workflow (the CLIENTE one), internal stages filtered out
      expect(workflows.length).toBe(1);
      expect(workflows[0].stage).toBe('CLIENTE');
      expect(workflows[0].status).toBe('APROVADO');
    });

    it('public document returned to internal user has ALL workflows', async () => {
      const res = await request(app)
        .get(`/documents/${docAPublicId}`)
        .set('Authorization', `Bearer ${internalUserToken}`)
        .set('x-organization-id', String(orgAId));

      expect(res.status).toBe(200);
      const workflows = res.body.revisions[0].approvalWorkflows;
      // Should have 3 workflows (VERIFICACAO, APROVACAO, CLIENTE)
      expect(workflows.length).toBe(3);
      const stages = workflows.map((w: any) => w.stage);
      expect(stages).toContain('VERIFICACAO');
      expect(stages).toContain('APROVACAO');
      expect(stages).toContain('CLIENTE');
    });
  });

  describe('Write operations blocked for client users', () => {
    it('client user cannot create document (POST /documents/upload)', async () => {
      const res = await request(app)
        .post(`/documents/upload`)
        .set('Authorization', `Bearer ${clientAUserToken}`)
        .set('x-organization-id', String(orgAId))
        .send({ codigoDocumento: 'TEST', titulo: 'Test', contractDisciplineId: 1 });

      // Client users don't have ContractMembership and can't provide contractId
      // so they get 400 (missing contractId) which still blocks the operation
      expect([400, 403, 404]).toContain(res.status);
    });

    it('client user cannot upload revision', async () => {
      const res = await request(app)
        .post(`/documents/${docAPublicId}/revisions`)
        .set('Authorization', `Bearer ${clientAUserToken}`)
        .set('x-organization-id', String(orgAId))
        .send({ versionLabel: 'R1', presignedUrl: '...' });

      expect([403, 404]).toContain(res.status);
    });

    it('client user cannot access approvals endpoints', async () => {
      const res = await request(app)
        .get(`/approvals`)
        .set('Authorization', `Bearer ${clientAUserToken}`)
        .set('x-organization-id', String(orgAId));

      // Portal users don't have ContractMembership and can't provide contractId
      // so they get 400 (missing contractId) which still blocks the operation
      expect([400, 403, 404]).toContain(res.status);
    });
  });

  describe('Client role exposed as clientRole, userRole is null for portal users', () => {
    it('GET /documents/:id returns clientRole for portal user', async () => {
      const res = await request(app)
        .get(`/documents/${docAPublicId}`)
        .set('Authorization', `Bearer ${clientAUserToken}`)
        .set('x-organization-id', String(orgAId));

      expect(res.status).toBe(200);
      expect(res.body.userRole).toBeNull();
      expect(res.body.clientRole).toBe('CLIENT_VIEWER');
    });

    it('GET /documents/:id returns userRole for internal user', async () => {
      const res = await request(app)
        .get(`/documents/${docAPublicId}`)
        .set('Authorization', `Bearer ${internalUserToken}`)
        .set('x-organization-id', String(orgAId));

      expect(res.status).toBe(200);
      expect(res.body.userRole).toBe('ENGENHEIRO');
      expect(res.body.clientRole).toBeNull();
    });
  });
});