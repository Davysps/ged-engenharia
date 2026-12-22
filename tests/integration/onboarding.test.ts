import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { createApp } from '../../src/app';
import { prisma } from '../../src/prisma';
import { purgeOrganizationsBySlugPrefix, purgeUsersByEmailPrefix } from '../helpers/testData';

describe('Fase 6.3 — Onboarding wizard da organização', () => {
  const app = createApp();
  const secret = process.env.JWT_SECRET || 'test_jwt_secret_12345';
  const ORG_PREFIX = 'org-f63-';
  const USER_PREFIX = 'f63-';

  let orgAId: number;
  let orgBId: number;
  let contractAId: number;
  let memberAId: number;

  let adminA: { id: number; token: string };
  let memberA: { id: number; token: string };
  let adminB: { id: number; token: string };

  const auth = (token: string, orgId?: number) => ({
    Authorization: `Bearer ${token}`,
    ...(orgId ? { 'x-organization-id': String(orgId) } : {}),
  });

  beforeAll(async () => {
    await purgeOrganizationsBySlugPrefix(ORG_PREFIX);
    await purgeUsersByEmailPrefix(USER_PREFIX);

    const senhaHash = await bcrypt.hash('Senha123!', 10);
    const suffix = Date.now();
    const createUser = async (label: string) => {
      const user = await prisma.user.create({
        data: {
          nome: `F63 ${label}`,
          email: `${USER_PREFIX}${label}-${suffix}@exemplo.com`,
          senhaHash,
          globalRole: 'USER',
        },
      });
      return {
        id: user.id,
        token: jwt.sign({ userId: user.id, globalRole: 'USER' }, secret),
      };
    };

    adminA = await createUser('admin-a');
    memberA = await createUser('member-a');
    adminB = await createUser('admin-b');
    memberAId = memberA.id;

    const orgA = await prisma.organization.create({
      data: {
        nome: 'Alfa Engenharia',
        slug: `${ORG_PREFIX}a-${suffix}`,
        memberships: { create: [{ userId: adminA.id, role: 'ORG_ADMIN' }] },
      },
    });
    const orgB = await prisma.organization.create({
      data: {
        nome: 'Beta Engenharia',
        slug: `${ORG_PREFIX}b-${suffix}`,
        memberships: { create: [{ userId: adminB.id, role: 'ORG_ADMIN' }] },
      },
    });
    orgAId = orgA.id;
    orgBId = orgB.id;
  });

  afterAll(async () => {
    await purgeOrganizationsBySlugPrefix(ORG_PREFIX);
    await purgeUsersByEmailPrefix(USER_PREFIX);
  });

  it('exige autenticação e bloqueia cross-tenant na leitura e dispensa', async () => {
    const anon = await request(app).get(`/organizations/${orgAId}/onboarding`);
    expect(anon.status).toBe(401);

    const crossRead = await request(app)
      .get(`/organizations/${orgBId}/onboarding`)
      .set(auth(adminA.token, orgBId));
    expect(crossRead.status).toBe(403);

    const crossDismiss = await request(app)
      .post(`/organizations/${orgBId}/onboarding/dismiss`)
      .set(auth(adminA.token, orgBId));
    expect(crossDismiss.status).toBe(403);

    const invalidId = await request(app)
      .get('/organizations/abc/onboarding')
      .set(auth(adminA.token));
    expect(invalidId.status).toBe(400);
  });

  it('deriva progresso real conforme dados da organização são criados', async () => {
    const initial = await request(app)
      .get(`/organizations/${orgAId}/onboarding`)
      .set(auth(adminA.token, orgAId));
    expect(initial.status).toBe(200);
    expect(initial.body.progress).toEqual({
      completed: 0,
      total: 6,
      percent: 0,
      isComplete: false,
    });
    expect(initial.body.steps).toHaveLength(6);
    expect(initial.body.dismissed).toBe(false);

    // Branding personalizado
    const branding = await request(app)
      .put(`/organizations/${orgAId}/branding`)
      .set(auth(adminA.token, orgAId))
      .send({ portalTitle: 'Portal Alfa', primaryColor: '#123456' });
    expect(branding.status).toBe(200);

    // Cliente + contrato
    const client = await prisma.client.create({
      data: { nome: 'Cliente Alfa', organizationId: orgAId },
    });
    const contract = await prisma.contract.create({
      data: {
        nome: 'Contrato Alfa',
        codigo: `F63-A-${Date.now()}`,
        clientId: client.id,
        memberships: { create: [{ userId: adminA.id, role: 'GESTOR' }] },
      },
    });
    contractAId = contract.id;

    // Equipe: segundo membro na organização
    await prisma.organizationMembership.create({
      data: { organizationId: orgAId, userId: memberAId, role: 'ORG_MEMBER' },
    });

    // Documento + revisão
    const doc = await prisma.document.create({
      data: {
        contractId: contractAId,
        codigoDocumento: 'DOC-001',
        titulo: 'Diagrama Unifilar',
        createdById: adminA.id,
        revisions: {
          create: {
            versionLabel: 'R0',
            filePath: 'https://bucket.example.com/contratos/r0.pdf',
            fileHash: 'hash-r0',
          },
        },
      },
      include: { revisions: true },
    });

    const afterDocument = await request(app)
      .get(`/organizations/${orgAId}/onboarding`)
      .set(auth(memberA.token, orgAId));
    expect(afterDocument.status).toBe(200);
    expect(afterDocument.body.progress).toEqual({
      completed: 5,
      total: 6,
      percent: 83,
      isComplete: false,
    });
    expect(
      afterDocument.body.steps.find((step: { id: string }) => step.id === 'workflow').completed
    ).toBe(false);

    // GRD conclui o passo de workflow
    await prisma.transmittal.create({
      data: {
        contractId: contractAId,
        codigo: 'GRD-001',
        assunto: 'Emissão inicial',
        createdById: adminA.id,
      },
    });

    const complete = await request(app)
      .get(`/organizations/${orgAId}/onboarding`)
      .set(auth(memberA.token, orgAId));
    expect(complete.status).toBe(200);
    expect(complete.body.progress).toEqual({
      completed: 6,
      total: 6,
      percent: 100,
      isComplete: true,
    });
    expect(
      complete.body.steps.find((step: { id: string }) => step.id === 'document').completed
    ).toBe(true);
    expect(doc.revisions).toHaveLength(1);

    // Tenant B não enxerga o progresso do tenant A
    const otherTenant = await request(app)
      .get(`/organizations/${orgBId}/onboarding`)
      .set(auth(adminB.token, orgBId));
    expect(otherTenant.status).toBe(200);
    expect(otherTenant.body.progress.completed).toBe(0);
  });

  it('ORG_MEMBER não dispensa; ORG_ADMIN dispensa, persiste settings e audita', async () => {
    const forbidden = await request(app)
      .post(`/organizations/${orgAId}/onboarding/dismiss`)
      .set(auth(memberA.token, orgAId));
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.code).toBe('ONBOARDING_FORBIDDEN');

    const dismiss = await request(app)
      .post(`/organizations/${orgAId}/onboarding/dismiss`)
      .set(auth(adminA.token, orgAId));
    expect(dismiss.status).toBe(200);
    expect(dismiss.body).toMatchObject({ organizationId: orgAId, dismissed: true });
    expect(typeof dismiss.body.dismissedAt).toBe('string');

    const org = await prisma.organization.findUnique({ where: { id: orgAId } });
    const settings = org?.settings as any;
    expect(settings.onboarding.dismissedBy).toBe(adminA.id);
    expect(settings.onboarding.dismissedAt).toBe(dismiss.body.dismissedAt);
    expect(settings.onboardingAudit).toHaveLength(1);
    expect(settings.onboardingAudit[0]).toMatchObject({
      action: 'ONBOARDING_DISMISSED',
      by: adminA.id,
    });

    const read = await request(app)
      .get(`/organizations/${orgAId}/onboarding`)
      .set(auth(memberA.token, orgAId));
    expect(read.status).toBe(200);
    expect(read.body.dismissed).toBe(true);
    expect(read.body.dismissedAt).toBe(dismiss.body.dismissedAt);
  });
});
