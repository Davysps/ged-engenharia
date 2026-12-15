import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { createApp } from '../../src/app';
import { prisma } from '../../src/prisma';
import { purgeOrganizationsBySlugPrefix, purgeUsersByEmailPrefix } from '../helpers/testData';

const app = createApp();
const secret = process.env.JWT_SECRET || 'test_jwt_secret_12345';

const ORG_PREFIX = 'org-portal-contracts-';
const USER_PREFIX = 'portal-contracts-';

describe('Portal do cliente — contratos visíveis (Fase 1B)', () => {
  let orgAId: number;
  let clientAId: number;
  let otherClientAId: number;
  let contractAVisibleId: number;
  let contractAHiddenId: number;

  let clientUserId: number;
  let otherClientUserId: number;
  let internalUserId: number;

  let clientToken: string;
  let otherClientToken: string;
  let internalToken: string;

  beforeAll(async () => {
    await purgeOrganizationsBySlugPrefix(ORG_PREFIX);
    await purgeUsersByEmailPrefix(USER_PREFIX);

    const senhaHash = await bcrypt.hash('Senha123!', 10);
    const suffix = Date.now();

    const orgA = await prisma.organization.create({
      data: { nome: 'Organizacao Portal Contratos A', slug: `${ORG_PREFIX}a-${suffix}` },
    });
    orgAId = orgA.id;

    const orgB = await prisma.organization.create({
      data: { nome: 'Organizacao Portal Contratos B', slug: `${ORG_PREFIX}b-${suffix}` },
    });

    const clientA = await prisma.client.create({
      data: { nome: 'Cliente Portal Contratos A', organizationId: orgA.id },
    });
    clientAId = clientA.id;

    const otherClientA = await prisma.client.create({
      data: { nome: 'Outro Cliente Portal A', organizationId: orgA.id },
    });
    otherClientAId = otherClientA.id;

    const clientB = await prisma.client.create({
      data: { nome: 'Cliente Portal Contratos B', organizationId: orgB.id },
    });

    const contractA = await prisma.contract.create({
      data: { codigo: `PC-A-${suffix}`, nome: 'Contrato Portal A', clientId: clientA.id },
    });
    contractAVisibleId = contractA.id;

    const contractAHidden = await prisma.contract.create({
      data: { codigo: `PC-A2-${suffix}`, nome: 'Contrato Oculto A', clientId: otherClientA.id },
    });
    contractAHiddenId = contractAHidden.id;

    await prisma.contract.create({
      data: { codigo: `PC-B-${suffix}`, nome: 'Contrato Portal B', clientId: clientB.id },
    });

    const internal = await prisma.user.create({
      data: {
        nome: 'Interno Portal Contratos',
        email: `${USER_PREFIX}internal-${suffix}@exemplo.com`,
        senhaHash,
      },
    });
    internalUserId = internal.id;
    internalToken = jwt.sign({ userId: internal.id, globalRole: 'USER' }, secret);

    await prisma.organizationMembership.create({
      data: { organizationId: orgA.id, userId: internal.id, role: 'ORG_ADMIN' },
    });

    const clientUser = await prisma.user.create({
      data: {
        nome: 'Cliente Portal Contratos',
        email: `${USER_PREFIX}user-${suffix}@exemplo.com`,
        senhaHash,
        isClient: true,
      },
    });
    clientUserId = clientUser.id;
    clientToken = jwt.sign({ userId: clientUser.id, globalRole: 'USER' }, secret);

    const otherClientUser = await prisma.user.create({
      data: {
        nome: 'Outro Cliente Portal',
        email: `${USER_PREFIX}other-${suffix}@exemplo.com`,
        senhaHash,
        isClient: true,
      },
    });
    otherClientUserId = otherClientUser.id;
    otherClientToken = jwt.sign({ userId: otherClientUser.id, globalRole: 'USER' }, secret);

    await prisma.clientMembership.createMany({
      data: [
        { clientId: clientA.id, userId: clientUser.id, role: 'CLIENT_REVIEWER' },
        { clientId: otherClientA.id, userId: otherClientUser.id, role: 'CLIENT_VIEWER' },
      ],
    });

    // Documento aguardando aprovação do cliente no contrato visível.
    const pendingDoc = await prisma.document.create({
      data: {
        contractId: contractA.id,
        codigoDocumento: `PC-DOC-1-${suffix}`,
        titulo: 'Documento pendente do cliente',
        createdById: internal.id,
      },
    });
    const revision = await prisma.revision.create({
      data: {
        documentId: pendingDoc.id,
        versionLabel: 'R0',
        filePath: `contratos/${suffix}a.pdf`,
        fileHash: 'hash-pendente',
        status: 'APROVADO',
      },
    });
    await prisma.approvalWorkflow.create({
      data: {
        revisionId: revision.id,
        requesterId: internal.id,
        stage: 'CLIENTE',
        status: 'PENDENTE',
      },
    });

    // Documento sem carimbo do cliente.
    await prisma.document.create({
      data: {
        contractId: contractA.id,
        codigoDocumento: `PC-DOC-2-${suffix}`,
        titulo: 'Documento interno',
        createdById: internal.id,
      },
    });
  });

  afterAll(async () => {
    await purgeOrganizationsBySlugPrefix(ORG_PREFIX);
    await purgeUsersByEmailPrefix(USER_PREFIX);
  });

  it('cliente vê apenas o contrato do cliente ao qual está vinculado', async () => {
    const res = await request(app).get('/portal/contracts').set('Authorization', `Bearer ${clientToken}`);

    expect(res.status).toBe(200);
    expect(res.body.clients).toHaveLength(1);

    const [summary] = res.body.clients;
    expect(summary.client.id).toBe(clientAId);
    expect(summary.role).toBe('CLIENT_REVIEWER');
    expect(typeof summary.organization.nome).toBe('string');

    const ids = summary.contracts.map((contract: { id: number }) => contract.id);
    expect(ids).toEqual([contractAVisibleId]);
    expect(ids).not.toContain(contractAHiddenId);

    const visible = summary.contracts[0];
    expect(visible.totalDocuments).toBe(2);
    expect(visible.pendingClientApprovals).toBe(1);
  });

  it('cliente de outro vínculo não vê os contratos do primeiro cliente', async () => {
    const res = await request(app)
      .get('/portal/contracts')
      .set('Authorization', `Bearer ${otherClientToken}`);

    expect(res.status).toBe(200);
    const [summary] = res.body.clients;
    expect(summary.client.id).toBe(otherClientAId);
    expect(summary.contracts.map((contract: { id: number }) => contract.id)).toEqual([
      contractAHiddenId,
    ]);
  });

  it('usuário interno recebe 403 (portal é exclusivo do cliente)', async () => {
    const res = await request(app)
      .get('/portal/contracts')
      .set('Authorization', `Bearer ${internalToken}`)
      .set('x-organization-id', String(orgAId));

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PORTAL_ONLY_FOR_CLIENTS');
  });

  it('rota exige autenticação', async () => {
    const res = await request(app).get('/portal/contracts');
    expect(res.status).toBe(401);
  });

  it('usuário sem ClientMembership recebe lista vazia (sem vazamento)', async () => {
    const unlinked = await prisma.user.create({
      data: {
        nome: 'Cliente sem vinculo',
        email: `${USER_PREFIX}unlinked-${Date.now()}@exemplo.com`,
        senhaHash: await bcrypt.hash('Senha123!', 10),
        isClient: true,
      },
    });
    const token = jwt.sign({ userId: unlinked.id, globalRole: 'USER' }, secret);

    const res = await request(app).get('/portal/contracts').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.clients).toEqual([]);

    expect(clientUserId).toBeGreaterThan(0);
    expect(internalUserId).toBeGreaterThan(0);
  });
});
