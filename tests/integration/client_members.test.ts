import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app';
import { prisma } from '../../src/prisma';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';

describe('Client portal members (Fase 1A.4)', () => {
  const app = createApp();
  const secret = process.env.JWT_SECRET || 'test_jwt_secret_12345';

  let orgAId: number;
  let orgBId: number;
  let clientAId: number;
  let clientBId: number;

  let adminToken: string;
  let memberToken: string;
  let clientBAdminToken: string;

  let portalUserId: number;

  const auth = (token: string, organizationId: number) => ({
    Authorization: `Bearer ${token}`,
    'x-organization-id': String(organizationId),
  });

  beforeAll(async () => {
    const senhaHash = await bcrypt.hash('Senha123!', 10);
    const suffix = Date.now();

    const admin = await prisma.user.create({
      data: { nome: 'Admin Portal', email: `portal-admin-${suffix}@exemplo.com`, senhaHash },
    });
    adminToken = jwt.sign({ userId: admin.id, globalRole: 'USER' }, secret);

    const internal = await prisma.user.create({
      data: { nome: 'Interno Portal', email: `portal-internal-${suffix}@exemplo.com`, senhaHash },
    });
    memberToken = jwt.sign({ userId: internal.id, globalRole: 'USER' }, secret);

    const portalUser = await prisma.user.create({
      data: { nome: 'Cliente Portal', email: `portal-user-${suffix}@exemplo.com`, senhaHash },
    });
    portalUserId = portalUser.id;

    const otherPortalUser = await prisma.user.create({
      data: {
        nome: 'Cliente Portal Dois',
        email: `portal-user-2-${suffix}@exemplo.com`,
        senhaHash,
        isClient: true,
      },
    });

    const clientBAdmin = await prisma.user.create({
      data: { nome: 'Admin Portal B', email: `portal-admin-b-${suffix}@exemplo.com`, senhaHash },
    });
    clientBAdminToken = jwt.sign({ userId: clientBAdmin.id, globalRole: 'USER' }, secret);

    const orgA = await prisma.organization.create({
      data: { nome: 'Organizacao Portal A', slug: `org-portal-a-${suffix}` },
    });
    orgAId = orgA.id;

    const orgB = await prisma.organization.create({
      data: { nome: 'Organizacao Portal B', slug: `org-portal-b-${suffix}` },
    });
    orgBId = orgB.id;

    await prisma.organizationMembership.createMany({
      data: [
        { organizationId: orgA.id, userId: admin.id, role: 'ORG_ADMIN' },
        { organizationId: orgA.id, userId: internal.id, role: 'ORG_MEMBER' },
        { organizationId: orgB.id, userId: clientBAdmin.id, role: 'ORG_ADMIN' },
      ],
    });

    const clientA = await prisma.client.create({
      data: { nome: 'Cliente Portal A', organizationId: orgA.id },
    });
    clientAId = clientA.id;

    const clientB = await prisma.client.create({
      data: { nome: 'Cliente Portal B', organizationId: orgB.id },
    });
    clientBId = clientB.id;

    await prisma.clientMembership.create({
      data: { clientId: clientB.id, userId: otherPortalUser.id, role: 'CLIENT_ADMIN' },
    });
  });

  afterAll(async () => {
    const orgIds = [orgAId, orgBId];
    await prisma.clientMembership.deleteMany({
      where: { client: { organizationId: { in: orgIds } } },
    });
    await prisma.client.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.organizationMembership.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
    await prisma.user.deleteMany({ where: { email: { contains: 'portal-' } } });
  });

  it('vincula usuário externo e o marca como cliente', async () => {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: portalUserId } });
    expect(user.isClient).toBe(false);

    const res = await request(app)
      .post(`/clients/${clientAId}/members`)
      .set(auth(adminToken, orgAId))
      .send({ email: user.email });

    expect(res.status).toBe(201);
    expect(res.body.member.role).toBe('CLIENT_VIEWER');

    const updated = await prisma.user.findUniqueOrThrow({ where: { id: portalUserId } });
    expect(updated.isClient).toBe(true);
  });

  it('recusa usuário do time interno e e-mail inexistente', async () => {
    const internal = await prisma.user.findFirstOrThrow({
      where: { email: { startsWith: 'portal-internal-' } },
    });

    const internalRes = await request(app)
      .post(`/clients/${clientAId}/members`)
      .set(auth(adminToken, orgAId))
      .send({ email: internal.email, role: 'CLIENT_REVIEWER' });

    expect(internalRes.status).toBe(409);
    expect(internalRes.body.code).toBe('CLIENT_MEMBER_IS_INTERNAL');

    const missingRes = await request(app)
      .post(`/clients/${clientAId}/members`)
      .set(auth(adminToken, orgAId))
      .send({ email: `nao-existe-${Date.now()}@exemplo.com` });

    expect(missingRes.status).toBe(404);
    expect(missingRes.body.code).toBe('USER_NOT_FOUND');
  });

  it('bloqueia escrita de membro comum e cliente de outra organização', async () => {
    const denied = await request(app)
      .post(`/clients/${clientAId}/members`)
      .set(auth(memberToken, orgAId))
      .send({ email: 'qualquer@exemplo.com' });
    expect(denied.status).toBe(403);

    const crossOrg = await request(app)
      .get(`/clients/${clientBId}/members`)
      .set(auth(adminToken, orgAId));
    expect(crossOrg.status).toBe(404);
  });

  it('protege o último administrador do portal', async () => {
    const promote = await request(app)
      .patch(`/clients/${clientAId}/members/${portalUserId}`)
      .set(auth(adminToken, orgAId))
      .send({ role: 'CLIENT_ADMIN' });
    expect(promote.status).toBe(200);
    expect(promote.body.member.role).toBe('CLIENT_ADMIN');

    const demoteLast = await request(app)
      .patch(`/clients/${clientAId}/members/${portalUserId}`)
      .set(auth(adminToken, orgAId))
      .send({ role: 'CLIENT_VIEWER' });
    expect(demoteLast.status).toBe(409);
    expect(demoteLast.body.code).toBe('LAST_CLIENT_ADMIN');

    const second = await prisma.user.findFirstOrThrow({
      where: { email: { startsWith: 'portal-user-2-' } },
    });
    const addSecond = await request(app)
      .post(`/clients/${clientAId}/members`)
      .set(auth(adminToken, orgAId))
      .send({ email: second.email, role: 'CLIENT_ADMIN' });
    expect(addSecond.status).toBe(201);

    const demoteNow = await request(app)
      .patch(`/clients/${clientAId}/members/${portalUserId}`)
      .set(auth(adminToken, orgAId))
      .send({ role: 'CLIENT_VIEWER' });
    expect(demoteNow.status).toBe(200);
    expect(demoteNow.body.member.role).toBe('CLIENT_VIEWER');
  });

  it('lista apenas os vínculos do cliente e remove membros', async () => {
    const listed = await request(app)
      .get(`/clients/${clientAId}/members`)
      .set(auth(adminToken, orgAId));

    expect(listed.status).toBe(200);
    const userIds = listed.body.members.map((member: { userId: number }) => member.userId);
    expect(userIds).toContain(portalUserId);
    expect(userIds).toHaveLength(2);

    const removed = await request(app)
      .delete(`/clients/${clientAId}/members/${portalUserId}`)
      .set(auth(adminToken, orgAId));
    expect(removed.status).toBe(200);

    const again = await request(app)
      .delete(`/clients/${clientAId}/members/${portalUserId}`)
      .set(auth(adminToken, orgAId));
    expect(again.status).toBe(404);
    expect(again.body.code).toBe('CLIENT_MEMBER_NOT_FOUND');
  });
});
