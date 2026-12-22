import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { createApp } from '../../src/app';
import { prisma } from '../../src/prisma';
import { EmailOutboxService } from '../../src/services/emailOutbox.service';
import { purgeOrganizationsBySlugPrefix, purgeUsersByEmailPrefix } from '../helpers/testData';

describe('Fase 6.1 — Branding white-label por organização e remetente de e-mail', () => {
  const app = createApp();
  const secret = process.env.JWT_SECRET || 'test_jwt_secret_12345';
  const ORG_PREFIX = 'org-f61-';
  const USER_PREFIX = 'f61-';

  let orgAId: number;
  let orgBId: number;
  let orgInactiveId: number;
  let slugA: string;
  let slugB: string;
  let slugInactive: string;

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
          nome: `F61 ${label}`,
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

    slugA = `${ORG_PREFIX}a-${suffix}`;
    slugB = `${ORG_PREFIX}b-${suffix}`;
    slugInactive = `${ORG_PREFIX}inactive-${suffix}`;

    const orgA = await prisma.organization.create({
      data: {
        nome: 'Alfa Engenharia',
        slug: slugA,
        memberships: {
          create: [
            { userId: adminA.id, role: 'ORG_ADMIN' },
            { userId: memberA.id, role: 'ORG_MEMBER' },
          ],
        },
      },
    });
    const orgB = await prisma.organization.create({
      data: {
        nome: 'Beta Engenharia',
        slug: slugB,
        memberships: { create: [{ userId: adminB.id, role: 'ORG_ADMIN' }] },
      },
    });
    const orgInactive = await prisma.organization.create({
      data: { nome: 'Inativa', slug: slugInactive, ativo: false },
    });
    orgAId = orgA.id;
    orgBId = orgB.id;
    orgInactiveId = orgInactive.id;
  });

  afterEach(async () => {
    await prisma.emailOutbox.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
  });

  afterAll(async () => {
    await prisma.emailOutbox.deleteMany({
      where: { organizationId: { in: [orgAId, orgBId] } },
    });
    await purgeOrganizationsBySlugPrefix(ORG_PREFIX);
    await purgeUsersByEmailPrefix(USER_PREFIX);
  });

  it('exige autenticação e bloqueia cross-tenant na leitura e escrita', async () => {
    const anon = await request(app).get(`/organizations/${orgAId}/branding`);
    expect(anon.status).toBe(401);

    const memberRead = await request(app)
      .get(`/organizations/${orgAId}/branding`)
      .set(auth(memberA.token, orgAId));
    expect(memberRead.status).toBe(200);
    expect(memberRead.body.branding.primaryColor).toBe('#0B2230');

    const crossRead = await request(app)
      .get(`/organizations/${orgBId}/branding`)
      .set(auth(memberA.token, orgBId));
    expect(crossRead.status).toBe(403);

    const crossWrite = await request(app)
      .put(`/organizations/${orgBId}/branding`)
      .set(auth(adminA.token, orgBId))
      .send({ primaryColor: '#FF0000' });
    expect(crossWrite.status).toBe(403);

    const noHeader = await request(app)
      .get(`/organizations/${orgAId}/branding`)
      .set(auth(adminA.token));
    expect(noHeader.status).toBe(200);
  });

  it('ORG_MEMBER não pode atualizar branding (403 BRANDING_FORBIDDEN)', async () => {
    const res = await request(app)
      .put(`/organizations/${orgAId}/branding`)
      .set(auth(memberA.token, orgAId))
      .send({ primaryColor: '#FF0000' });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('BRANDING_FORBIDDEN');
  });

  it('valida entrada estritamente (400 BRANDING_INVALID) e não altera o banco', async () => {
    const res = await request(app)
      .put(`/organizations/${orgAId}/branding`)
      .set(auth(adminA.token, orgAId))
      .send({ primaryColor: 'vermelho', senderEmail: 'invalido', extra: true });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('BRANDING_INVALID');
    expect(res.body.issues.length).toBeGreaterThanOrEqual(2);

    const org = await prisma.organization.findUnique({ where: { id: orgAId } });
    expect((org?.branding as any)?.primaryColor ?? null).toBeNull();
  });

  it('ORG_ADMIN atualiza branding com merge parcial, registra auditoria e aplica no GET', async () => {
    const update = await request(app)
      .put(`/organizations/${orgAId}/branding`)
      .set(auth(adminA.token, orgAId))
      .send({
        logoUrl: 'https://cdn.exemplo.com/alfa.png',
        primaryColor: '#aa00ff',
        secondaryColor: '#00aa88',
        portalTitle: 'Portal Alfa',
        senderName: 'Equipe Alfa',
        senderEmail: 'Docs@Alfa.com.br',
        replyTo: 'resposta@alfa.com.br',
        footerText: 'Rodapé Alfa',
        supportEmail: 'suporte@alfa.com.br',
      });
    expect(update.status).toBe(200);
    expect(update.body.branding).toMatchObject({
      logoUrl: 'https://cdn.exemplo.com/alfa.png',
      primaryColor: '#AA00FF',
      secondaryColor: '#00AA88',
      portalTitle: 'Portal Alfa',
      senderName: 'Equipe Alfa',
      senderEmail: 'docs@alfa.com.br',
      replyTo: 'resposta@alfa.com.br',
      footerText: 'Rodapé Alfa',
      supportEmail: 'suporte@alfa.com.br',
    });

    const partial = await request(app)
      .put(`/organizations/${orgAId}/branding`)
      .set(auth(adminA.token, orgAId))
      .send({ portalTitle: 'Portal Alfa 2' });
    expect(partial.status).toBe(200);
    expect(partial.body.branding.portalTitle).toBe('Portal Alfa 2');
    expect(partial.body.branding.senderEmail).toBe('docs@alfa.com.br');

    const org = await prisma.organization.findUnique({ where: { id: orgAId } });
    const settings = org?.settings as any;
    expect(Array.isArray(settings.brandingAudit)).toBe(true);
    expect(settings.brandingAudit).toHaveLength(2);
    expect(settings.brandingAudit[0]).toMatchObject({
      action: 'ORGANIZATION_BRANDING_UPDATED',
      by: adminA.id,
    });
    expect(settings.brandingAudit[1].fields).toEqual(['portalTitle']);

    const read = await request(app)
      .get(`/organizations/${orgAId}/branding`)
      .set(auth(memberA.token, orgAId));
    expect(read.status).toBe(200);
    expect(read.body.branding.portalTitle).toBe('Portal Alfa 2');
    expect(read.body.slug).toBe(slugA);
  });

  it('branding público por slug expõe apenas campos públicos e respeita organização ativa', async () => {
    const pub = await request(app).get(`/public/branding/${slugA}`);
    expect(pub.status).toBe(200);
    expect(pub.body.branding).toMatchObject({
      organizationName: 'Alfa Engenharia',
      slug: slugA,
      logoUrl: 'https://cdn.exemplo.com/alfa.png',
      primaryColor: '#AA00FF',
      portalTitle: 'Portal Alfa 2',
      supportEmail: 'suporte@alfa.com.br',
    });
    expect(pub.body.branding.senderName).toBeUndefined();
    expect(pub.body.branding.senderEmail).toBeUndefined();
    expect(pub.body.branding.replyTo).toBeUndefined();
    expect(JSON.stringify(pub.body)).not.toContain('docs@alfa.com.br');
    expect(JSON.stringify(pub.body)).not.toContain('resposta@alfa.com.br');

    const notFound = await request(app).get('/public/branding/nao-existe');
    expect(notFound.status).toBe(404);
    expect(notFound.body.code).toBe('BRANDING_NOT_FOUND');

    const inactive = await request(app).get(`/public/branding/${slugInactive}`);
    expect(inactive.status).toBe(404);

    const invalid = await request(app).get('/public/branding/INVALID_SLUG');
    expect(invalid.status).toBe(404);
  });

  it('outbox resolve remetente white-label da organização com fallback global', async () => {
    const sent: Array<Record<string, unknown>> = [];
    const provider = {
      name: 'fake',
      send: async (message: Record<string, unknown>) => {
        sent.push(message);
      },
    };

    await prisma.emailOutbox.create({
      data: {
        toEmail: 'cliente-a@exemplo.com',
        subject: 'Convite A',
        textBody: 'texto',
        htmlBody: '<p>texto</p>',
        template: 'invitation',
        organizationId: orgAId,
        status: 'PENDENTE',
      },
    });
    await prisma.emailOutbox.create({
      data: {
        toEmail: 'cliente-b@exemplo.com',
        subject: 'Convite B',
        textBody: 'texto',
        htmlBody: '<p>texto</p>',
        template: 'invitation',
        organizationId: orgBId,
        status: 'PENDENTE',
      },
    });

    const result = await EmailOutboxService.processPending({ provider: provider as any });
    expect(result.sent).toBeGreaterThanOrEqual(2);

    const messageA = sent.find((message) => message.to === 'cliente-a@exemplo.com');
    expect(messageA).toBeDefined();
    expect(messageA?.from).toBe('Equipe Alfa <docs@alfa.com.br>');
    expect(messageA?.replyTo).toBe('resposta@alfa.com.br');

    const messageB = sent.find((message) => message.to === 'cliente-b@exemplo.com');
    expect(messageB).toBeDefined();
    expect(messageB?.from).toBeUndefined();
    expect(messageB?.replyTo).toBeUndefined();
  });
});
