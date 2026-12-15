import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { createApp } from '../../src/app';
import { prisma } from '../../src/prisma';
import { generateInvitationToken } from '../../src/lib/mail/mailProvider';
import { purgeOrganizationsBySlugPrefix, purgeUsersByEmailPrefix } from '../helpers/testData';

const app = createApp();
const secret = process.env.JWT_SECRET || 'test_jwt_secret_12345';

const ORG_PREFIX = 'org-invite-';
const USER_PREFIX = 'invite-';

function extractToken(inviteUrl: string): string {
  const match = inviteUrl.match(/\/convite\/([^/?#]+)/);
  if (!match) throw new Error(`URL de convite inesperada: ${inviteUrl}`);
  return match[1]!;
}

describe('Convites do portal do cliente (Fase 1B)', () => {
  let orgAId: number;
  let orgBId: number;
  let clientAId: number;
  let clientBId: number;

  let adminAToken: string;
  let memberAToken: string;
  let adminBToken: string;
  let internalUserId: number;

  const auth = (token: string, organizationId: number) => ({
    Authorization: `Bearer ${token}`,
    'x-organization-id': String(organizationId),
  });

  beforeAll(async () => {
    await purgeOrganizationsBySlugPrefix(ORG_PREFIX);
    await purgeUsersByEmailPrefix(USER_PREFIX);

    const senhaHash = await bcrypt.hash('Senha123!', 10);
    const suffix = Date.now();

    const adminA = await prisma.user.create({
      data: { nome: 'Admin Convite A', email: `${USER_PREFIX}admin-a-${suffix}@exemplo.com`, senhaHash },
    });
    adminAToken = jwt.sign({ userId: adminA.id, globalRole: 'USER' }, secret);

    const memberA = await prisma.user.create({
      data: { nome: 'Membro Convite A', email: `${USER_PREFIX}member-a-${suffix}@exemplo.com`, senhaHash },
    });
    internalUserId = memberA.id;
    memberAToken = jwt.sign({ userId: memberA.id, globalRole: 'USER' }, secret);

    const adminB = await prisma.user.create({
      data: { nome: 'Admin Convite B', email: `${USER_PREFIX}admin-b-${suffix}@exemplo.com`, senhaHash },
    });
    adminBToken = jwt.sign({ userId: adminB.id, globalRole: 'USER' }, secret);

    const orgA = await prisma.organization.create({
      data: { nome: 'Organizacao Convite A', slug: `${ORG_PREFIX}a-${suffix}` },
    });
    orgAId = orgA.id;

    const orgB = await prisma.organization.create({
      data: { nome: 'Organizacao Convite B', slug: `${ORG_PREFIX}b-${suffix}` },
    });
    orgBId = orgB.id;

    await prisma.organizationMembership.createMany({
      data: [
        { organizationId: orgA.id, userId: adminA.id, role: 'ORG_ADMIN' },
        { organizationId: orgA.id, userId: memberA.id, role: 'ORG_MEMBER' },
        { organizationId: orgB.id, userId: adminB.id, role: 'ORG_ADMIN' },
      ],
    });

    const clientA = await prisma.client.create({
      data: { nome: 'Cliente Convite A', organizationId: orgA.id },
    });
    clientAId = clientA.id;

    const clientB = await prisma.client.create({
      data: { nome: 'Cliente Convite B', organizationId: orgB.id },
    });
    clientBId = clientB.id;
  });

  afterAll(async () => {
    await purgeOrganizationsBySlugPrefix(ORG_PREFIX);
    await purgeUsersByEmailPrefix(USER_PREFIX);
  });

  it('ORG_ADMIN cria convite e recebe link sem expor o hash', async () => {
    const res = await request(app)
      .post(`/clients/${clientAId}/invitations`)
      .set(auth(adminAToken, orgAId))
      .send({ email: `${USER_PREFIX}convidado-${Date.now()}@exemplo.com`, role: 'CLIENT_REVIEWER' });

    expect(res.status).toBe(201);
    expect(res.body.inviteUrl).toContain('/convite/');
    expect(res.body.invitation.status).toBe('PENDING');
    expect(res.body.invitation.email).toMatch(/^invite-convidado-/);

    const token = extractToken(res.body.inviteUrl);
    const stored = await prisma.clientInvitation.findUniqueOrThrow({
      where: { id: res.body.invitation.id },
      select: { tokenHash: true },
    });
    expect(stored.tokenHash).not.toBe(token);
    expect(stored.tokenHash).toHaveLength(64);
  });

  it('membro comum e outra organização não conseguem convidar', async () => {
    const memberRes = await request(app)
      .post(`/clients/${clientAId}/invitations`)
      .set(auth(memberAToken, orgAId))
      .send({ email: `${USER_PREFIX}negado-${Date.now()}@exemplo.com` });
    expect(memberRes.status).toBe(403);

    // Admin da organização A não enxerga (nem convida) cliente da organização B.
    const crossOrg = await request(app)
      .post(`/clients/${clientBId}/invitations`)
      .set(auth(adminAToken, orgAId))
      .send({ email: `${USER_PREFIX}vazamento-${Date.now()}@exemplo.com` });
    expect(crossOrg.status).toBe(404);
    expect(crossOrg.body.code).toBe('CLIENT_NOT_FOUND');

    // Token da organização A combinado com header da organização B é bloqueado.
    const mismatchedOrg = await request(app)
      .post(`/clients/${clientAId}/invitations`)
      .set(auth(adminAToken, orgBId))
      .send({ email: `${USER_PREFIX}mismatch-${Date.now()}@exemplo.com` });
    expect(mismatchedOrg.status).toBe(403);
  });

  it('recusa convidar usuário interno e quem já é membro do portal', async () => {
    const internal = await prisma.user.findUniqueOrThrow({ where: { id: internalUserId } });

    const internalRes = await request(app)
      .post(`/clients/${clientAId}/invitations`)
      .set(auth(adminAToken, orgAId))
      .send({ email: internal.email });
    expect(internalRes.status).toBe(409);
    expect(internalRes.body.code).toBe('INTERNAL_USER_CANNOT_BE_CLIENT');

    const portalUserEmail = `${USER_PREFIX}ja-membro-${Date.now()}@exemplo.com`;
    const portalUser = await prisma.user.create({
      data: {
        nome: 'Portal Ja Membro',
        email: portalUserEmail,
        senhaHash: await bcrypt.hash('Senha123!', 10),
        isClient: true,
      },
    });
    await prisma.clientMembership.create({
      data: { clientId: clientAId, userId: portalUser.id, role: 'CLIENT_VIEWER' },
    });

    const memberRes = await request(app)
      .post(`/clients/${clientAId}/invitations`)
      .set(auth(adminAToken, orgAId))
      .send({ email: portalUserEmail });
    expect(memberRes.status).toBe(409);
    expect(memberRes.body.code).toBe('CLIENT_MEMBER_ALREADY_EXISTS');
  });

  it('preview público do convite não expõe hash e recusa token desconhecido', async () => {
    const created = await request(app)
      .post(`/clients/${clientAId}/invitations`)
      .set(auth(adminAToken, orgAId))
      .send({ email: `${USER_PREFIX}preview-${Date.now()}@exemplo.com`, role: 'CLIENT_ADMIN' });

    const token = extractToken(created.body.inviteUrl);
    const preview = await request(app).get(`/invitations/${token}/preview`);

    expect(preview.status).toBe(200);
    expect(preview.body.invitation.client.id).toBe(clientAId);
    expect(preview.body.invitation.organization.id).toBe(orgAId);
    expect(preview.body.invitation.status).toBe('PENDING');
    expect(JSON.stringify(preview.body)).not.toContain('tokenHash');

    const ghost = await request(app).get('/invitations/token-inexistente-1234567890/preview');
    expect(ghost.status).toBe(404);
    expect(ghost.body.code).toBe('INVITATION_NOT_FOUND');
  });

  it('aceite cria usuário cliente, vincula ao cliente e permite login', async () => {
    const email = `${USER_PREFIX}aceite-${Date.now()}@exemplo.com`;
    const created = await request(app)
      .post(`/clients/${clientAId}/invitations`)
      .set(auth(adminAToken, orgAId))
      .send({ email, role: 'CLIENT_REVIEWER' });

    const token = extractToken(created.body.inviteUrl);
    const accepted = await request(app)
      .post(`/invitations/${token}/accept`)
      .send({ nome: 'Cliente Aceite', senha: 'SenhaForte123!' });

    expect(accepted.status).toBe(200);
    expect(accepted.body.user.email).toBe(email);
    expect(accepted.body.user.isClient).toBe(true);

    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(user.isClient).toBe(true);

    const membership = await prisma.clientMembership.findUniqueOrThrow({
      where: { clientId_userId: { clientId: clientAId, userId: user.id } },
    });
    expect(membership.role).toBe('CLIENT_REVIEWER');

    const invitation = await prisma.clientInvitation.findFirstOrThrow({
      where: { email },
      select: { status: true, acceptedAt: true },
    });
    expect(invitation.status).toBe('ACCEPTED');
    expect(invitation.acceptedAt).not.toBeNull();

    // O usuário consegue autenticar com a senha definida no aceite.
    const login = await request(app).post('/auth/login').send({ email, senha: 'SenhaForte123!' });
    expect(login.status).toBe(200);

    // Reutilização do mesmo convite é rejeitada.
    const reuse = await request(app)
      .post(`/invitations/${token}/accept`)
      .send({ nome: 'Outro Nome', senha: 'OutraSenha123!' });
    expect(reuse.status).toBe(409);
    expect(reuse.body.code).toBe('INVITATION_ALREADY_ACCEPTED');
  });

  it('recusa convite expirado e convite para usuário interno da consultoria', async () => {
    const expiredEmail = `${USER_PREFIX}expirado-${Date.now()}@exemplo.com`;
    const expired = generateInvitationToken();
    const expiredInvitation = await prisma.clientInvitation.create({
      data: {
        clientId: clientAId,
        email: expiredEmail,
        role: 'CLIENT_VIEWER',
        tokenHash: expired.tokenHash,
        expiresAt: new Date(Date.now() - 60 * 1000),
        invitedByUserId: internalUserId,
      },
    });

    const expiredRes = await request(app)
      .post(`/invitations/${expired.token}/accept`)
      .send({ nome: 'Cliente Expirado', senha: 'SenhaForte123!' });
    expect(expiredRes.status).toBe(410);
    expect(expiredRes.body.code).toBe('INVITATION_EXPIRED');

    await prisma.clientInvitation.delete({ where: { id: expiredInvitation.id } });

    const internal = await prisma.user.findUniqueOrThrow({ where: { id: internalUserId } });
    const internalToken = generateInvitationToken();
    const internalInvitation = await prisma.clientInvitation.create({
      data: {
        clientId: clientAId,
        email: internal.email,
        role: 'CLIENT_VIEWER',
        tokenHash: internalToken.tokenHash,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        invitedByUserId: internalUserId,
      },
    });

    const internalRes = await request(app)
      .post(`/invitations/${internalToken.token}/accept`)
      .send({ nome: 'Usuario Interno', senha: 'SenhaForte123!' });
    expect(internalRes.status).toBe(409);
    expect(internalRes.body.code).toBe('INTERNAL_USER_CANNOT_BE_CLIENT');

    await prisma.clientInvitation.delete({ where: { id: internalInvitation.id } });
  });

  it('aceite valida senha mínima e nome', async () => {
    const email = `${USER_PREFIX}validacao-${Date.now()}@exemplo.com`;
    const created = await request(app)
      .post(`/clients/${clientAId}/invitations`)
      .set(auth(adminAToken, orgAId))
      .send({ email });
    const token = extractToken(created.body.inviteUrl);

    const shortPassword = await request(app)
      .post(`/invitations/${token}/accept`)
      .send({ nome: 'Cliente Validacao', senha: 'curta' });
    expect(shortPassword.status).toBe(400);

    const missingName = await request(app)
      .post(`/invitations/${token}/accept`)
      .send({ nome: 'A', senha: 'SenhaForte123!' });
    expect(missingName.status).toBe(400);
  });

  it('admin da organização B não vê convites da organização A', async () => {
    const created = await request(app)
      .post(`/clients/${clientAId}/invitations`)
      .set(auth(adminAToken, orgAId))
      .send({ email: `${USER_PREFIX}isolado-${Date.now()}@exemplo.com` });
    const token = extractToken(created.body.inviteUrl);

    // Preview é público por design (link enviado por e-mail), mas o convite
    // continua vinculado apenas ao cliente A.
    const preview = await request(app).get(`/invitations/${token}/preview`);
    expect(preview.status).toBe(200);
    expect(preview.body.invitation.client.id).not.toBe(clientBId);

    const orgBClients = await request(app)
      .get('/clients')
      .set(auth(adminBToken, orgBId));
    expect(orgBClients.status).toBe(200);
    const ids = orgBClients.body.clients.map((client: { id: number }) => client.id);
    expect(ids).not.toContain(clientAId);
  });
});
