import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app';
import { prisma } from '../../src/prisma';
import { SubscriptionService } from '../../src/modules/subscriptions/subscription.service';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';

describe('Clients API — carteira da consultoria (Fase 1A)', () => {
  const app = createApp();
  const secret = process.env.JWT_SECRET || 'test_jwt_secret_12345';

  let adminId: number;
  let adminToken: string;
  let memberToken: string;
  let outsiderToken: string;
  let orgAId: number;
  let orgBId: number;
  let maxActiveClients: number;

  const auth = (token: string, organizationId?: number) => {
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (organizationId) headers['x-organization-id'] = String(organizationId);
    return headers;
  };

  beforeAll(async () => {
    const senhaHash = await bcrypt.hash('Senha123!', 10);
    const suffix = Date.now();

    const admin = await prisma.user.create({
      data: { nome: 'Admin Clientes', email: `clients-admin-${suffix}@exemplo.com`, senhaHash },
    });
    adminId = admin.id;
    adminToken = jwt.sign({ userId: admin.id, globalRole: 'USER' }, secret);

    const member = await prisma.user.create({
      data: { nome: 'Membro Clientes', email: `clients-member-${suffix}@exemplo.com`, senhaHash },
    });
    memberToken = jwt.sign({ userId: member.id, globalRole: 'USER' }, secret);

    const outsider = await prisma.user.create({
      data: { nome: 'Usuario Externa', email: `clients-outsider-${suffix}@exemplo.com`, senhaHash },
    });
    outsiderToken = jwt.sign({ userId: outsider.id, globalRole: 'USER' }, secret);

    const orgA = await prisma.organization.create({
      data: { nome: 'Consultoria A', slug: `org-clients-a-${suffix}` },
    });
    orgAId = orgA.id;

    const orgB = await prisma.organization.create({
      data: { nome: 'Consultoria B', slug: `org-clients-b-${suffix}` },
    });
    orgBId = orgB.id;

    await prisma.organizationMembership.createMany({
      data: [
        { organizationId: orgA.id, userId: admin.id, role: 'ORG_ADMIN' },
        { organizationId: orgA.id, userId: member.id, role: 'ORG_MEMBER' },
        { organizationId: orgB.id, userId: outsider.id, role: 'ORG_MEMBER' },
      ],
    });

    await SubscriptionService.assignPlanToOrganization(orgA.id, 'STARTER');
    const plan = await prisma.plan.findUniqueOrThrow({ where: { tier: 'STARTER' } });
    maxActiveClients = plan.maxActiveClients;

    // Cliente da outra organização, para provar isolamento nas listagens.
    await prisma.client.create({
      data: { nome: 'Cliente Exclusivo B', organizationId: orgB.id },
    });
  });

  afterAll(async () => {
    await prisma.client.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
    await prisma.subscription.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
    await prisma.organizationMembership.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await prisma.organization.deleteMany({ where: { id: { in: [orgAId, orgBId] } } });
    await prisma.user.deleteMany({
      where: { email: { contains: 'clients-' } },
    });
  });

  it('rejeita requisição sem x-organization-id', async () => {
    const res = await request(app).get('/clients').set(auth(adminToken));
    expect(res.status).toBe(400);
  });

  it('bloqueia usuário que não é membro da organização', async () => {
    const res = await request(app).get('/clients').set(auth(outsiderToken, orgAId));
    expect(res.status).toBe(403);
  });

  it('bloqueia escrita de membro comum (ORG_MEMBER)', async () => {
    const res = await request(app)
      .post('/clients')
      .set(auth(memberToken, orgAId))
      .send({ nome: 'Cliente Bloqueado' });
    expect(res.status).toBe(403);
  });

  it('cria cliente sempre na organização do contexto, ignorando organizationId do body', async () => {
    const res = await request(app)
      .post('/clients')
      .set(auth(adminToken, orgAId))
      .send({ nome: 'Cliente Contexto', organizationId: orgBId });

    expect(res.status).toBe(201);
    expect(res.body.client.organizationId).toBe(orgAId);
    expect(res.body.client.nome).toBe('Cliente Contexto');
  });

  it('lista apenas os clientes da organização ativa', async () => {
    const res = await request(app).get('/clients').set(auth(adminToken, orgAId));

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.clients)).toBe(true);
    const nomes = res.body.clients.map((c: { nome: string }) => c.nome);
    expect(nomes).toContain('Cliente Contexto');
    expect(nomes).not.toContain('Cliente Exclusivo B');
  });

  it('não expõe cliente de outra organização no detalhe', async () => {
    const other = await prisma.client.findFirstOrThrow({ where: { organizationId: orgBId } });
    const res = await request(app).get(`/clients/${other.id}`).set(auth(adminToken, orgAId));
    expect(res.status).toBe(404);
  });

  it('atualiza cliente apenas com administração da organização', async () => {
    const created = await prisma.client.findFirstOrThrow({
      where: { organizationId: orgAId, nome: 'Cliente Contexto' },
    });

    const denied = await request(app)
      .patch(`/clients/${created.id}`)
      .set(auth(memberToken, orgAId))
      .send({ nome: 'Nome Indevido' });
    expect(denied.status).toBe(403);

    const ok = await request(app)
      .patch(`/clients/${created.id}`)
      .set(auth(adminToken, orgAId))
      .send({ nome: 'Cliente Contexto Renomeado' });
    expect(ok.status).toBe(200);
    expect(ok.body.client.nome).toBe('Cliente Contexto Renomeado');
  });

  it('aplica a cota de clientes ativos do plano', async () => {
    const current = await prisma.client.count({ where: { organizationId: orgAId } });
    const remaining = Math.max(0, maxActiveClients - current);

    for (let i = 0; i < remaining; i += 1) {
      const filled = await request(app)
        .post('/clients')
        .set(auth(adminToken, orgAId))
        .send({ nome: `Cliente Cota ${i}` });
      expect(filled.status).toBe(201);
    }

    const blocked = await request(app)
      .post('/clients')
      .set(auth(adminToken, orgAId))
      .send({ nome: 'Cliente Acima da Cota' });

    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('CLIENT_QUOTA_EXCEEDED');
  });
});
