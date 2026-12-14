import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app';
import { prisma } from '../../src/prisma';
import { SubscriptionService } from '../../src/modules/subscriptions/subscription.service';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';

describe('Contracts API — contratos da consultoria (Fase 1A)', () => {
  const app = createApp();
  const secret = process.env.JWT_SECRET || 'test_jwt_secret_12345';

  let orgAId: number;
  let orgBId: number;
  let clientAId: number;
  let clientBId: number;

  let adminToken: string;
  let memberToken: string;
  let outsiderToken: string;
  let memberId: number;

  let senhaHash: string;

  let contractAId: number;
  let contractBId: number;

  const auth = (token: string, organizationId?: number) => {
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (organizationId) headers['x-organization-id'] = String(organizationId);
    return headers;
  };

  beforeAll(async () => {
    senhaHash = await bcrypt.hash('Senha123!', 10);
    const suffix = Date.now();

    const admin = await prisma.user.create({
      data: { nome: 'Admin Contratos', email: `contracts-admin-${suffix}@exemplo.com`, senhaHash },
    });
    adminToken = jwt.sign({ userId: admin.id, globalRole: 'USER' }, secret);

    const member = await prisma.user.create({
      data: { nome: 'Engenheiro Contratos', email: `contracts-member-${suffix}@exemplo.com`, senhaHash },
    });
    memberId = member.id;
    memberToken = jwt.sign({ userId: member.id, globalRole: 'USER' }, secret);

    const outsider = await prisma.user.create({
      data: { nome: 'Usuario Externa Contratos', email: `contracts-outsider-${suffix}@exemplo.com`, senhaHash },
    });
    outsiderToken = jwt.sign({ userId: outsider.id, globalRole: 'USER' }, secret);

    const orgA = await prisma.organization.create({
      data: { nome: 'Consultoria Contratos A', slug: `org-contracts-a-${suffix}` },
    });
    orgAId = orgA.id;

    const orgB = await prisma.organization.create({
      data: { nome: 'Consultoria Contratos B', slug: `org-contracts-b-${suffix}` },
    });
    orgBId = orgB.id;

    await prisma.organizationMembership.createMany({
      data: [
        { organizationId: orgA.id, userId: admin.id, role: 'ORG_ADMIN' },
        { organizationId: orgA.id, userId: member.id, role: 'ORG_MEMBER' },
        { organizationId: orgB.id, userId: outsider.id, role: 'ORG_ADMIN' },
      ],
    });

    await SubscriptionService.assignPlanToOrganization(orgA.id, 'STARTER');
    await SubscriptionService.assignPlanToOrganization(orgB.id, 'STARTER');

    const clientA = await prisma.client.create({
      data: { nome: 'Cliente Contratos A', organizationId: orgA.id },
    });
    clientAId = clientA.id;

    const clientB = await prisma.client.create({
      data: { nome: 'Cliente Contratos B', organizationId: orgB.id },
    });
    clientBId = clientB.id;

    const contractA = await prisma.contract.create({
      data: {
        nome: 'Contrato Alfa',
        codigo: `ALFA-${suffix}`,
        clientId: clientA.id,
        memberships: { create: [{ userId: admin.id, role: 'GESTOR' }] },
      },
    });
    contractAId = contractA.id;

    const contractB = await prisma.contract.create({
      data: {
        nome: 'Contrato Beta',
        codigo: `BETA-${suffix}`,
        clientId: clientB.id,
        memberships: { create: [{ userId: outsider.id, role: 'GESTOR' }] },
      },
    });
    contractBId = contractB.id;
  });

  afterAll(async () => {
    const orgIds = [orgAId, orgBId];
    await prisma.contractMembership.deleteMany({
      where: { contract: { client: { organizationId: { in: orgIds } } } },
    });
    await prisma.contract.deleteMany({ where: { client: { organizationId: { in: orgIds } } } });
    await prisma.client.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.subscription.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.organizationMembership.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
    await prisma.user.deleteMany({ where: { email: { contains: 'contracts-' } } });
  });

  it('exige organização ativa e membership', async () => {
    const withoutOrg = await request(app).get('/contracts').set(auth(adminToken));
    expect(withoutOrg.status).toBe(400);

    const notMember = await request(app).get('/contracts').set(auth(outsiderToken, orgAId));
    expect(notMember.status).toBe(403);
  });

  it('cria contrato na organização ativa e registra o criador como gestor', async () => {
    const res = await request(app)
      .post('/contracts')
      .set(auth(adminToken, orgAId))
      .send({ nome: 'Contrato Gama', codigo: `GAMA-${Date.now()}`, clientId: clientAId });

    expect(res.status).toBe(201);
    expect(res.body.contract.clientId).toBe(clientAId);

    const membership = await prisma.contractMembership.findFirstOrThrow({
      where: { contractId: res.body.contract.id },
      select: { role: true, user: { select: { email: true } } },
    });
    expect(membership.role).toBe('GESTOR');
  });

  it('recusa cliente de outra organização e código duplicado', async () => {
    const wrongClient = await request(app)
      .post('/contracts')
      .set(auth(adminToken, orgAId))
      .send({ nome: 'Contrato Indevido', codigo: `INDEVIDO-${Date.now()}`, clientId: clientBId });

    expect(wrongClient.status).toBe(404);
    expect(wrongClient.body.code).toBe('CLIENT_NOT_FOUND');

    const existing = await prisma.contract.findUniqueOrThrow({
      where: { id: contractAId },
      select: { codigo: true },
    });

    const duplicated = await request(app)
      .post('/contracts')
      .set(auth(adminToken, orgAId))
      .send({ nome: 'Contrato Duplicado', codigo: existing.codigo, clientId: clientAId });

    expect(duplicated.status).toBe(409);
    expect(duplicated.body.code).toBe('CONTRACT_CODE_ALREADY_EXISTS');
  });

  it('membro comum só vê contratos em que participa; administrador vê todos', async () => {
    const beforeJoin = await request(app).get('/contracts').set(auth(memberToken, orgAId));
    expect(beforeJoin.status).toBe(200);
    expect(beforeJoin.body.contracts).toHaveLength(0);

    const adminList = await request(app).get('/contracts').set(auth(adminToken, orgAId));
    expect(adminList.status).toBe(200);
    const ids = adminList.body.contracts.map((contract: { id: number }) => contract.id);
    expect(ids).toContain(contractAId);
    expect(ids).not.toContain(contractBId);

    const foreignDetail = await request(app).get(`/contracts/${contractBId}`).set(auth(adminToken, orgAId));
    expect(foreignDetail.status).toBe(404);
  });

  it('vincula membro por e-mail e cria membership na organização', async () => {
    const res = await request(app)
      .post(`/contracts/${contractAId}/members`)
      .set(auth(adminToken, orgAId))
      .send({ email: (await prisma.user.findUniqueOrThrow({ where: { id: memberId } })).email, role: 'ENGENHEIRO' });

    expect(res.status).toBe(201);
    expect(res.body.member.role).toBe('ENGENHEIRO');

    const orgMembership = await prisma.organizationMembership.findUnique({
      where: { organizationId_userId: { organizationId: orgAId, userId: memberId } },
    });
    expect(orgMembership).not.toBeNull();

    const afterJoin = await request(app).get('/contracts').set(auth(memberToken, orgAId));
    const ids = afterJoin.body.contracts.map((contract: { id: number }) => contract.id);
    expect(ids).toContain(contractAId);
  });

  it('impede que leitor administre o contrato e que o último gestor seja removido', async () => {
    await prisma.contractMembership.update({
      where: { userId_contractId: { userId: memberId, contractId: contractAId } },
      data: { role: 'LEITOR' },
    });

    const denied = await request(app)
      .patch(`/contracts/${contractAId}`)
      .set(auth(memberToken, orgAId))
      .send({ nome: 'Nome Indevido' });

    expect(denied.status).toBe(403);

    const admin = await prisma.user.findFirstOrThrow({
      where: { email: { startsWith: 'contracts-admin-' } },
    });
    const removeLast = await request(app)
      .delete(`/contracts/${contractAId}/members/${admin.id}`)
      .set(auth(adminToken, orgAId));

    expect(removeLast.status).toBe(409);
    expect(removeLast.body.code).toBe('LAST_CONTRACT_MANAGER');

    const removeLeitor = await request(app)
      .delete(`/contracts/${contractAId}/members/${memberId}`)
      .set(auth(adminToken, orgAId));
    expect(removeLeitor.status).toBe(200);
  });

  it('respeita a cota de usuários internos do plano ao vincular membro', async () => {
    const plan = await prisma.plan.findUniqueOrThrow({ where: { tier: 'STARTER' } });
    const current = await prisma.organizationMembership.count({ where: { organizationId: orgAId } });

    const filler = Array.from({ length: Math.max(0, plan.maxInternalUsers - current) }, (_, index) => ({
      nome: `Filler Contratos ${index}`,
      email: `contracts-filler-${Date.now()}-${index}@exemplo.com`,
      senhaHash,
    }));

    const users = await prisma.user.createManyAndReturn({ data: filler });
    await prisma.organizationMembership.createMany({
      data: users.map((user) => ({ organizationId: orgAId, userId: user.id, role: 'ORG_MEMBER' as const })),
    });

    const extra = await prisma.user.create({
      data: {
        nome: 'Usuario Extra Contratos',
        email: `contracts-extra-${Date.now()}@exemplo.com`,
        senhaHash: await bcrypt.hash('Senha123!', 10),
      },
    });

    const res = await request(app)
      .post(`/contracts/${contractAId}/members`)
      .set(auth(adminToken, orgAId))
      .send({ email: extra.email, role: 'LEITOR' });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('INTERNAL_USER_QUOTA_EXCEEDED');

    await prisma.user.delete({ where: { id: extra.id } });
  });
});
