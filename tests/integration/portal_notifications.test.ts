import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { createServer, type Server } from 'node:http';
import { createApp } from '../../src/app';
import { prisma } from '../../src/prisma';
import { sseHub } from '../../src/modules/portal/sseHub';
import { purgeOrganizationsBySlugPrefix, purgeUsersByEmailPrefix } from '../helpers/testData';

process.env.AWS_SQS_TRANSMITTAL_QUEUE_URL = '';
process.env.WEBHOOK_DISPATCH_INLINE = 'false';
process.env.GED_INTERNAL_SECRET ??= 'f44-portal-internal-secret';

describe('Fase 4.4 — Portal do cliente, caixa de entrada, ciência e SSE', () => {
  const app = createApp();
  const secret = process.env.JWT_SECRET || 'test_jwt_secret_12345';
  const ORG_PREFIX = 'org-f44p-';
  const USER_PREFIX = 'f44p-';

  let orgAId: number;
  let orgBId: number;
  let clientAId: number;
  let clientBId: number;
  let contractAId: number;
  let contractBId: number;
  let docA1Id: number;
  let revA1Id: number;
  let docA2InternalId: number;
  let docBId: number;
  let revBId: number;

  let clientApprovalId: number;
  let internalApprovalId: number;
  let approvalBId: number;

  let gestorA: { id: number; token: string; email: string };
  let leitorA: { id: number; token: string };
  let gestorB: { id: number; token: string };
  let clientAdminA: { id: number; token: string; email: string };
  let clientReviewerA: { id: number; token: string; email: string };
  let clientViewerA: { id: number; token: string; email: string };
  let clientReviewerB: { id: number; token: string; email: string };

  let transmittalAId: number;
  let recipientAId: number;
  let sseRecipientId: number;
  let docA1Code: string;

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    await purgeOrganizationsBySlugPrefix(ORG_PREFIX);
    await purgeUsersByEmailPrefix(USER_PREFIX);

    const senhaHash = await bcrypt.hash('Senha123!', 10);
    const suffix = Date.now();

    const createUser = async (label: string, isClient = false) => {
      const email = `${USER_PREFIX}${label}-${suffix}@exemplo.com`;
      const user = await prisma.user.create({
        data: {
          nome: `F44 ${label}`,
          email,
          senhaHash,
          globalRole: 'USER',
          isClient,
        },
      });
      return {
        id: user.id,
        email,
        token: jwt.sign({ userId: user.id, globalRole: 'USER' }, secret),
      };
    };

    gestorA = await createUser('gestor-a');
    leitorA = await createUser('leitor-a');
    gestorB = await createUser('gestor-b');
    clientAdminA = await createUser('client-admin-a', true);
    clientReviewerA = await createUser('client-reviewer-a', true);
    clientViewerA = await createUser('client-viewer-a', true);
    clientReviewerB = await createUser('client-reviewer-b', true);

    const orgA = await prisma.organization.create({
      data: { nome: 'Org F44 Portal A', slug: `${ORG_PREFIX}a-${suffix}` },
    });
    const orgB = await prisma.organization.create({
      data: { nome: 'Org F44 Portal B', slug: `${ORG_PREFIX}b-${suffix}` },
    });
    orgAId = orgA.id;
    orgBId = orgB.id;

    const clientA = await prisma.client.create({
      data: { nome: 'Cliente Portal A', organizationId: orgAId },
    });
    const clientB = await prisma.client.create({
      data: { nome: 'Cliente Portal B', organizationId: orgBId },
    });
    clientAId = clientA.id;
    clientBId = clientB.id;

    await prisma.clientMembership.createMany({
      data: [
        { clientId: clientAId, userId: clientAdminA.id, role: 'CLIENT_ADMIN' },
        { clientId: clientAId, userId: clientReviewerA.id, role: 'CLIENT_REVIEWER' },
        { clientId: clientAId, userId: clientViewerA.id, role: 'CLIENT_VIEWER' },
        { clientId: clientBId, userId: clientReviewerB.id, role: 'CLIENT_REVIEWER' },
      ],
    });

    const contractA = await prisma.contract.create({
      data: {
        nome: 'Contrato Portal A',
        codigo: `F44P-A-${suffix}`,
        clientId: clientAId,
        memberships: {
          create: [
            { userId: gestorA.id, role: 'GESTOR' },
            { userId: leitorA.id, role: 'LEITOR' },
          ],
        },
      },
    });
    const contractB = await prisma.contract.create({
      data: {
        nome: 'Contrato Portal B',
        codigo: `F44P-B-${suffix}`,
        clientId: clientBId,
        memberships: { create: [{ userId: gestorB.id, role: 'GESTOR' }] },
      },
    });
    contractAId = contractA.id;
    contractBId = contractB.id;

    const docA1 = await prisma.document.create({
      data: {
        contractId: contractAId,
        codigoDocumento: `F44P-DOC-1-${suffix}`,
        titulo: 'Planta Baixa',
        createdById: gestorA.id,
        revisions: {
          create: {
            versionLabel: 'R0',
            filePath: `contratos/${'a'.repeat(32)}.pdf`,
            fileHash: 'hash-f44-a1',
            status: 'EM_REVISAO',
            approvalWorkflows: {
              create: [
                {
                  requesterId: gestorA.id,
                  stage: 'VERIFICACAO',
                  status: 'APROVADO',
                  reviewerId: gestorA.id,
                  reviewedAt: new Date(),
                  isClient: false,
                },
                {
                  requesterId: gestorA.id,
                  stage: 'APROVACAO',
                  status: 'APROVADO',
                  reviewerId: gestorA.id,
                  reviewedAt: new Date(),
                  isClient: false,
                },
                {
                  requesterId: gestorA.id,
                  stage: 'CLIENTE',
                  status: 'PENDENTE',
                  isClient: true,
                },
              ],
            },
          },
        },
      },
      include: { revisions: { include: { approvalWorkflows: true } } },
    });
    docA1Id = docA1.id;
    docA1Code = docA1.codigoDocumento;
    revA1Id = docA1.revisions[0]!.id;
    clientApprovalId = docA1.revisions[0]!.approvalWorkflows.find((w) => w.stage === 'CLIENTE')!.id;

    const docA2 = await prisma.document.create({
      data: {
        contractId: contractAId,
        codigoDocumento: `F44P-DOC-2-${suffix}`,
        titulo: 'Documento apenas interno',
        createdById: gestorA.id,
        revisions: {
          create: {
            versionLabel: 'R0',
            filePath: `contratos/${'b'.repeat(32)}.pdf`,
            fileHash: 'hash-f44-a2',
            status: 'EM_REVISAO',
            approvalWorkflows: {
              create: {
                requesterId: gestorA.id,
                stage: 'VERIFICACAO',
                status: 'PENDENTE',
              },
            },
          },
        },
      },
      include: { revisions: { include: { approvalWorkflows: true } } },
    });
    docA2InternalId = docA2.id;
    internalApprovalId = docA2.revisions[0]!.approvalWorkflows[0]!.id;

    const docB = await prisma.document.create({
      data: {
        contractId: contractBId,
        codigoDocumento: `F44P-DOC-B-${suffix}`,
        titulo: 'Documento Contrato B',
        createdById: gestorB.id,
        revisions: {
          create: {
            versionLabel: 'R0',
            filePath: `contratos/${'c'.repeat(32)}.pdf`,
            fileHash: 'hash-f44-b',
            status: 'EM_REVISAO',
            approvalWorkflows: {
              create: {
                requesterId: gestorB.id,
                stage: 'CLIENTE',
                status: 'PENDENTE',
                isClient: true,
              },
            },
          },
        },
      },
      include: { revisions: { include: { approvalWorkflows: true } } },
    });
    docBId = docB.id;
    revBId = docB.revisions[0]!.id;
    approvalBId = docB.revisions[0]!.approvalWorkflows[0]!.id;

    // GRD emitida no contrato A com destinatário igual ao revisor do portal A.
    const transmittalA = await prisma.transmittal.create({
      data: {
        contractId: contractAId,
        codigo: `GRD-F44P-${suffix}`,
        assunto: 'Emissão para ciência do cliente',
        proposito: 'PARA_APROVACAO',
        status: 'CONCLUIDO',
        createdById: gestorA.id,
        items: {
          create: {
            revisionId: revA1Id,
            codigoDocumento: docA1.codigoDocumento,
            titulo: docA1.titulo,
            versionLabel: 'R0',
          },
        },
        destinatarios: {
          create: {
            nome: 'Revisor Portal A',
            email: clientReviewerA.email,
            organizacao: 'Cliente Portal A',
            tipo: 'EXTERNO',
            status: 'PENDENTE',
            tokenHash: `hash-f44-recipient-${suffix}`,
            tokenExpiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
          },
        },
      },
      include: { destinatarios: true },
    });
    transmittalAId = transmittalA.id;
    recipientAId = transmittalA.destinatarios[0]!.id;

    // Segunda GRD para o teste de SSE (destinatário ainda pendente).
    const sseRecipient = await prisma.transmittalRecipient.create({
      data: {
        transmittalId: transmittalAId,
        nome: 'Revisor Portal A (SSE)',
        email: clientReviewerA.email,
        tipo: 'EXTERNO',
        status: 'PENDENTE',
        tokenHash: `hash-f44-sse-${suffix}`,
        tokenExpiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      },
    });
    sseRecipientId = sseRecipient.id;
  }, 60_000);

  afterAll(async () => {
    sseHub.closeAll();
    await purgeOrganizationsBySlugPrefix(ORG_PREFIX);
    await purgeUsersByEmailPrefix(USER_PREFIX);
  }, 60_000);

  it('lista caixa de entrada apenas com carimbos CLIENTE e GRDs do e-mail do ator', async () => {
    const response = await request(app)
      .get('/portal/inbox')
      .set(auth(clientReviewerA.token));

    expect(response.status).toBe(200);
    expect(response.body.summary.pendingApprovals).toBe(1);
    expect(response.body.summary.pendingGrdAcknowledgments).toBe(2);

    const approvalItems = response.body.items.filter((i: any) => i.type === 'CLIENT_APPROVAL');
    expect(approvalItems).toHaveLength(1);
    expect(approvalItems[0]).toMatchObject({
      approvalId: clientApprovalId,
      documentId: docA1Id,
      contractId: contractAId,
      canDecide: true,
    });
    // Documento interno (sem carimbo CLIENTE) não aparece e nenhum carimbo interno vaza.
    expect(JSON.stringify(response.body)).not.toContain('VERIFICACAO');
    expect(JSON.stringify(response.body)).not.toContain('"stage"');
    expect(JSON.stringify(response.body)).not.toContain(`"approvalId":${internalApprovalId}`);
    expect(JSON.stringify(response.body)).not.toContain(`F44P-DOC-2`);
    expect(JSON.stringify(response.body)).not.toContain('Contrato Portal B');

    const grdItems = response.body.items.filter((i: any) => i.type === 'GRD_ACKNOWLEDGMENT');
    expect(grdItems).toHaveLength(2);
    const grdItem = grdItems.find((i: any) => i.recipientId === recipientAId);
    expect(grdItem).toMatchObject({
      recipientId: recipientAId,
      transmittalId: transmittalAId,
      canAcknowledge: true,
    });
  });

  it('CLIENT_VIEWER recebe itens como somente leitura (canDecide/canAcknowledge false)', async () => {
    const response = await request(app).get('/portal/inbox').set(auth(clientViewerA.token));
    expect(response.status).toBe(200);
    for (const item of response.body.items) {
      if (item.type === 'CLIENT_APPROVAL') expect(item.canDecide).toBe(false);
      if (item.type === 'GRD_ACKNOWLEDGMENT') expect(item.canAcknowledge).toBe(false);
    }
  });

  it('bloqueia usuário interno e cliente de outro contrato na caixa de entrada', async () => {
    const internal = await request(app).get('/portal/inbox').set(auth(gestorA.token));
    expect(internal.status).toBe(403);
    expect(internal.body.code).toBe('PORTAL_ONLY_FOR_CLIENTS');

    const otherClient = await request(app)
      .get('/portal/inbox')
      .set(auth(clientReviewerB.token));
    expect(otherClient.status).toBe(200);
    expect(otherClient.body.summary.pendingApprovals).toBe(1);
    expect(JSON.stringify(otherClient.body)).not.toContain('Contrato Portal A');
    expect(otherClient.body.items[0].contractId).toBe(contractBId);
  });

  it('revisão do documento no portal sanitiza carimbos internos e isola tenant', async () => {
    const response = await request(app)
      .get(`/portal/documents/${docA1Id}`)
      .set(auth(clientReviewerA.token));
    expect(response.status).toBe(200);
    expect(response.body.codigoDocumento).toBe(docA1Code);
    expect(response.body.clientRole).toBe('CLIENT_REVIEWER');
    expect(response.body.userRole).toBeNull();

    const allWorkflows = response.body.revisions.flatMap((r: any) => r.approvalWorkflows);
    expect(allWorkflows.length).toBeGreaterThan(0);
    expect(allWorkflows.every((w: any) => w.stage === 'CLIENTE')).toBe(true);
    expect(JSON.stringify(response.body)).not.toContain('"stage":"VERIFICACAO"');
    expect(JSON.stringify(response.body)).not.toContain('"stage":"APROVACAO"');
    expect(JSON.stringify(response.body)).not.toContain(`"id":${internalApprovalId}`);

    // Documento ainda em ciclo interno não é acessível ao portal.
    const internalOnly = await request(app)
      .get(`/portal/documents/${docA2InternalId}`)
      .set(auth(clientReviewerA.token));
    expect(internalOnly.status).toBe(404);

    // Cliente de outro contrato não acessa documento do contrato A.
    const crossTenant = await request(app)
      .get(`/portal/documents/${docA1Id}`)
      .set(auth(clientReviewerB.token));
    expect(crossTenant.status).toBe(404);

    // Usuário interno não usa rotas exclusivas do portal.
    const internalUser = await request(app)
      .get(`/portal/documents/${docA1Id}`)
      .set(auth(gestorA.token));
    expect(internalUser.status).toBe(403);
  });

  it('RBAC do portal: viewer não decide; reviewer decide carimbo CLIENTE; carimbo interno bloqueado', async () => {
    const viewerAttempt = await request(app)
      .post(`/portal/approvals/${clientApprovalId}/action`)
      .set(auth(clientViewerA.token))
      .send({ status: 'APROVADO' });
    expect(viewerAttempt.status).toBe(403);
    expect(viewerAttempt.body.code).toBe('CLIENT_VIEWER_READ_ONLY');

    const internalStageAttempt = await request(app)
      .post(`/portal/approvals/${internalApprovalId}/action`)
      .set(auth(clientReviewerA.token))
      .send({ status: 'APROVADO' });
    expect(internalStageAttempt.status).toBe(403);
    expect(internalStageAttempt.body.code).toBe('PORTAL_ONLY_CLIENT_STAGE');

    const crossTenantAttempt = await request(app)
      .post(`/portal/approvals/${approvalBId}/action`)
      .set(auth(clientReviewerA.token))
      .send({ status: 'APROVADO' });
    expect([403, 404]).toContain(crossTenantAttempt.status);

    const decide = await request(app)
      .post(`/portal/approvals/${clientApprovalId}/action`)
      .set(auth(clientReviewerA.token))
      .send({ status: 'APROVADO' });
    expect(decide.status).toBe(200);
    expect(decide.body.stage).toBe('CLIENTE');
    expect(decide.body.signatureHash).toMatch(/^[a-f0-9]{64}$/);

    const workflow = await prisma.approvalWorkflow.findUnique({
      where: { id: clientApprovalId },
    });
    expect(workflow?.status).toBe('APROVADO');
    expect(workflow?.isClient).toBe(true);

    // E-mail transacional da decisão entra na outbox (sem envio real).
    const outbox = await prisma.emailOutbox.findMany({
      where: { contractId: contractAId, template: 'client_decision' },
    });
    expect(outbox).toHaveLength(1);
    expect(outbox[0]!.toEmail).toBe(gestorA.email.toLowerCase());
    expect(outbox[0]!.status).toBe('PENDENTE');
    expect(outbox[0]!.subject).toContain('Análise do cliente concluída');

    // Repetir decisão já processada é rejeitado (409/400) sem novo carimbo.
    const repeat = await request(app)
      .post(`/portal/approvals/${clientApprovalId}/action`)
      .set(auth(clientReviewerA.token))
      .send({ status: 'APROVADO' });
    expect([400, 409]).toContain(repeat.status);
  });

  it('emissão de GRD enfileira e-mails (outbox) para destinatário e revisores do cliente', async () => {
    // Prepara uma revisão APROVADA para emitir nova GRD via API.
    const doc = await prisma.document.create({
      data: {
        contractId: contractAId,
        codigoDocumento: `F44P-EMIT-${Date.now()}`,
        titulo: 'Documento aprovado para GRD',
        createdById: gestorA.id,
        revisions: {
          create: {
            versionLabel: 'R0',
            filePath: `contratos/${'d'.repeat(32)}.pdf`,
            fileHash: 'hash-f44-emit',
            status: 'APROVADO',
          },
        },
      },
      include: { revisions: true },
    });

    const emit = await request(app)
      .post(`/contracts/${contractAId}/transmittals`)
      .set(auth(gestorA.token))
      .send({
        assunto: 'Nova GRD Fase 4.4',
        proposito: 'PARA_APROVACAO',
        revisionIds: [doc.revisions[0]!.id],
        destinatarios: [
          {
            nome: 'Revisor Portal A',
            email: clientReviewerA.email,
            organizacao: 'Cliente Portal A',
            tipo: 'EXTERNO',
          },
        ],
      });
    expect(emit.status).toBe(202);
    expect(emit.body.acknowledgmentLinks).toHaveLength(1);

    const grdEmails = await prisma.emailOutbox.findMany({
      where: {
        contractId: contractAId,
        template: 'grd_acknowledgment',
        metadata: { path: ['transmittalId'], equals: emit.body.transmittal.id },
      },
    });
    expect(grdEmails).toHaveLength(1);
    expect(grdEmails[0]!.toEmail).toBe(clientReviewerA.email.toLowerCase());
    expect(grdEmails[0]!.textBody).toContain('/grd/confirmar/');

    const pendingEmails = await prisma.emailOutbox.findMany({
      where: {
        contractId: contractAId,
        template: 'client_pending_approval',
        metadata: { path: ['transmittalId'], equals: emit.body.transmittal.id },
      },
    });
    // CLIENT_ADMIN e CLIENT_REVIEWER recebem notificação; CLIENT_VIEWER não.
    expect(pendingEmails.map((e) => e.toEmail).sort()).toEqual(
      [clientAdminA.email.toLowerCase(), clientReviewerA.email.toLowerCase()].sort()
    );
  });

  it('ciência de GRD pelo portal: RBAC, isolamento, idempotência e auditoria', async () => {
    const viewerAttempt = await request(app)
      .post(`/portal/inbox/grd/${recipientAId}/acknowledge`)
      .set(auth(clientViewerA.token))
      .send({ nome: 'Viewer' });
    expect(viewerAttempt.status).toBe(403);
    expect(viewerAttempt.body.code).toBe('CLIENT_VIEWER_READ_ONLY');

    const crossTenantAttempt = await request(app)
      .post(`/portal/inbox/grd/${recipientAId}/acknowledge`)
      .set(auth(clientReviewerB.token))
      .send({ nome: 'Outro Cliente' });
    expect([403, 404]).toContain(crossTenantAttempt.status);

    const ok = await request(app)
      .post(`/portal/inbox/grd/${recipientAId}/acknowledge`)
      .set(auth(clientReviewerA.token))
      .send({ nome: 'Revisor Portal A', note: 'Recebido via portal' });
    expect(ok.status).toBe(200);
    expect(ok.body.recipient.status).toBe('CONFIRMADO');
    expect(ok.body.recipient.acknowledgmentName).toBe('Revisor Portal A');
    expect(ok.body.recipient.acknowledgmentNote).toBe('Recebido via portal');
    expect(ok.body.transmittal.codigo).toContain('GRD-F44P-');

    const logs = await prisma.transmittalDistributionLog.findMany({
      where: { transmittalId: transmittalAId, recipientId: recipientAId },
    });
    expect(logs.some((l) => l.action === 'ACKNOWLEDGED')).toBe(true);

    const repeat = await request(app)
      .post(`/portal/inbox/grd/${recipientAId}/acknowledge`)
      .set(auth(clientReviewerA.token))
      .send({ nome: 'Revisor Portal A' });
    expect(repeat.status).toBe(409);
    expect(repeat.body.code).toBe('ACK_ALREADY_CONFIRMED');

    // Inbox deixa de listar a GRD já confirmada.
    const inboxAfter = await request(app).get('/portal/inbox').set(auth(clientReviewerA.token));
    expect(
      inboxAfter.body.items.some(
        (i: any) => i.type === 'GRD_ACKNOWLEDGMENT' && i.recipientId === recipientAId
      )
    ).toBe(false);
  });

  it('stream SSE autenticado entrega eventos apenas dos contratos do cliente', async () => {
    const server: Server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const baseUrl = `http://127.0.0.1:${port}`;
    const controller = new AbortController();

    try {
      const response = await fetch(`${baseUrl}/portal/events`, {
        headers: auth(clientReviewerA.token),
        signal: controller.signal,
      });
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('text/event-stream');

      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      const readUntil = async (needle: string, timeoutMs = 5000) => {
        const deadline = Date.now() + timeoutMs;
        while (!buffer.includes(needle)) {
          if (Date.now() > deadline) throw new Error(`Timeout aguardando SSE: ${needle}`);
          const { value, done } = await Promise.race([
            reader.read(),
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error('Timeout de leitura SSE')), timeoutMs)
            ),
          ]);
          if (done) break;
          if (value) buffer += decoder.decode(value, { stream: true });
        }
      };

      await readUntil('event: ready');
      const readyLine = buffer.split('\n').find((line) => line.startsWith('data: '));
      const readyPayload = JSON.parse(readyLine!.slice('data: '.length));
      expect(readyPayload.contractIds).toContain(contractAId);
      expect(readyPayload.contractIds).not.toContain(contractBId);

      // Evento de outro tenant nunca chega ao stream do cliente A.
      sseHub.publishToContract(contractBId, 'inbox.updated', {
        type: 'LEAK_TEST_MARKER',
        contractId: contractBId,
      });
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(buffer).not.toContain('LEAK_TEST_MARKER');

      // Evento real do contrato A (via acknowledgment no portal) chega no stream.
      await request(app)
        .post(`/portal/inbox/grd/${sseRecipientId}/acknowledge`)
        .set(auth(clientReviewerA.token))
        .send({ nome: 'Revisor Portal A (SSE)' });
      await readUntil('GRD_ACKNOWLEDGED');
      expect(buffer).toContain(`"contractId":${contractAId}`);

      controller.abort();
      await new Promise((resolve) => setTimeout(resolve, 50));
    } finally {
      controller.abort();
      sseHub.closeAll();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('SSE e caixa de entrada negam usuário interno e token ausente', async () => {
    const noToken = await request(app).get('/portal/events');
    expect(noToken.status).toBe(401);

    const internal = await request(app).get('/portal/events').set(auth(gestorA.token));
    expect(internal.status).toBe(403);
    expect(internal.body.code).toBe('PORTAL_ONLY_FOR_CLIENTS');
  });

  it('caminhos de erro do portal: validação, 404, vínculo ausente e GRD expirada/revogada/divergente', async () => {
    // Parâmetros inválidos
    expect((await request(app).get('/portal/documents/abc').set(auth(clientReviewerA.token))).status).toBe(400);
    expect((await request(app).get('/portal/documents/0').set(auth(clientReviewerA.token))).status).toBe(400);
    expect(
      (await request(app).get('/portal/documents/999999999').set(auth(clientReviewerA.token))).status
    ).toBe(404);
    expect(
      (await request(app).post('/portal/approvals/abc/action').set(auth(clientReviewerA.token)).send({ status: 'APROVADO' })).status
    ).toBe(400);
    expect(
      (await request(app).post('/portal/approvals/999999999/action').set(auth(clientReviewerA.token)).send({ status: 'APROVADO' })).status
    ).toBe(404);
    expect(
      (await request(app).post('/portal/inbox/grd/abc/acknowledge').set(auth(clientReviewerA.token)).send({})).status
    ).toBe(400);
    const invalidBody = await request(app)
      .post(`/portal/inbox/grd/${sseRecipientId}/acknowledge`)
      .set(auth(clientReviewerA.token))
      .send({ nome: 'X' });
    expect(invalidBody.status).toBe(400);
    expect(invalidBody.body.error).toContain('pelo menos 2 caracteres');
    expect(
      (await request(app).post('/portal/inbox/grd/999999999/acknowledge').set(auth(clientReviewerA.token)).send({})).status
    ).toBe(404);

    // Carimbo já processado retorna conflito (409)
    const alreadyDecided = await request(app)
      .post(`/portal/approvals/${clientApprovalId}/action`)
      .set(auth(clientReviewerA.token))
      .send({ status: 'APROVADO' });
    expect(alreadyDecided.status).toBe(409);
    expect(alreadyDecided.body.code).toBe('APPROVAL_ALREADY_PROCESSED');

    // Usuário interno no fluxo de decisão do portal
    const internalDecide = await request(app)
      .post(`/portal/approvals/${internalApprovalId}/action`)
      .set(auth(gestorA.token))
      .send({ status: 'APROVADO' });
    expect(internalDecide.status).toBe(403);
    expect(internalDecide.body.code).toBe('PORTAL_ONLY_FOR_CLIENTS');

    // Usuário externo sem ClientMembership em nenhum cliente
    const orphan = await prisma.user.create({
      data: {
        nome: 'F44 Orfao',
        email: `${USER_PREFIX}orfao-${Date.now()}@exemplo.com`,
        senhaHash: await bcrypt.hash('Senha123!', 4),
        globalRole: 'USER',
        isClient: true,
      },
    });
    const orphanToken = jwt.sign({ userId: orphan.id, globalRole: 'USER' }, secret);

    const orphanContracts = await request(app).get('/portal/contracts').set(auth(orphanToken));
    expect(orphanContracts.status).toBe(200);
    expect(orphanContracts.body.clients).toEqual([]);

    const orphanInbox = await request(app).get('/portal/inbox').set(auth(orphanToken));
    expect(orphanInbox.status).toBe(200);
    expect(orphanInbox.body.items).toEqual([]);

    const orphanDocument = await request(app)
      .get(`/portal/documents/${docA1Id}`)
      .set(auth(orphanToken));
    expect(orphanDocument.status).toBe(404);

    const orphanDecide = await request(app)
      .post(`/portal/approvals/${clientApprovalId}/action`)
      .set(auth(orphanToken))
      .send({ status: 'APROVADO' });
    expect(orphanDecide.status).toBe(403);
    expect(orphanDecide.body.code).toBe('CLIENT_MEMBERSHIP_REQUIRED');

    const orphanAck = await request(app)
      .post(`/portal/inbox/grd/${sseRecipientId}/acknowledge`)
      .set(auth(orphanToken))
      .send({});
    expect(orphanAck.status).toBe(403);
    expect(orphanAck.body.code).toBe('CLIENT_MEMBERSHIP_REQUIRED');

    // Destinatário de GRD divergente, revogado e expirado
    const suffix = Date.now();
    const mismatch = await prisma.transmittalRecipient.create({
      data: {
        transmittalId: transmittalAId,
        nome: 'Outro Destinatário',
        email: `outro-${suffix}@exemplo.com`,
        tipo: 'EXTERNO',
        status: 'PENDENTE',
        tokenHash: `hash-f44-mismatch-${suffix}`,
      },
    });
    const mismatchRes = await request(app)
      .post(`/portal/inbox/grd/${mismatch.id}/acknowledge`)
      .set(auth(clientReviewerA.token))
      .send({});
    expect(mismatchRes.status).toBe(403);
    expect(mismatchRes.body.code).toBe('ACK_RECIPIENT_MISMATCH');

    const revoked = await prisma.transmittalRecipient.create({
      data: {
        transmittalId: transmittalAId,
        nome: 'Destinatário Revogado',
        email: clientReviewerA.email,
        tipo: 'EXTERNO',
        status: 'REVOGADO',
        tokenHash: `hash-f44-revoked-${suffix}`,
      },
    });
    const revokedRes = await request(app)
      .post(`/portal/inbox/grd/${revoked.id}/acknowledge`)
      .set(auth(clientReviewerA.token))
      .send({});
    expect(revokedRes.status).toBe(410);
    expect(revokedRes.body.code).toBe('ACK_LINK_REVOKED');

    const expired = await prisma.transmittalRecipient.create({
      data: {
        transmittalId: transmittalAId,
        nome: 'Destinatário Expirado',
        email: clientReviewerA.email,
        tipo: 'EXTERNO',
        status: 'PENDENTE',
        tokenHash: `hash-f44-expired-${suffix}`,
        tokenExpiresAt: new Date(Date.now() - 60_000),
      },
    });
    const expiredRes = await request(app)
      .post(`/portal/inbox/grd/${expired.id}/acknowledge`)
      .set(auth(clientReviewerA.token))
      .send({});
    expect(expiredRes.status).toBe(410);
    expect(expiredRes.body.code).toBe('ACK_LINK_EXPIRED');

    const expiredRow = await prisma.transmittalRecipient.findUnique({ where: { id: expired.id } });
    expect(expiredRow?.status).toBe('EXPIRADO');
    const expiredLogs = await prisma.transmittalDistributionLog.findMany({
      where: { recipientId: expired.id, action: 'EXPIRED' },
    });
    expect(expiredLogs).toHaveLength(1);

    // Segunda tentativa em destinatário já marcado EXPIRADO não duplica log.
    const expiredAgain = await request(app)
      .post(`/portal/inbox/grd/${expired.id}/acknowledge`)
      .set(auth(clientReviewerA.token))
      .send({});
    expect(expiredAgain.status).toBe(410);
    expect(expiredAgain.body.code).toBe('ACK_LINK_EXPIRED');
    const expiredLogsAgain = await prisma.transmittalDistributionLog.findMany({
      where: { recipientId: expired.id, action: 'EXPIRED' },
    });
    expect(expiredLogsAgain).toHaveLength(1);
  });

  it('fluxo canônico de aprovação: validações, gatekeeper CLIENTE e retornos (REPROVADO)', async () => {
    // ID inválido e fluxo inexistente
    const invalidId = await request(app)
      .post('/approvals/abc/action')
      .set(auth(gestorA.token))
      .send({ status: 'APROVADO' });
    expect(invalidId.status).toBe(400);

    const notFound = await request(app)
      .post('/approvals/999999999/action')
      .set(auth(gestorA.token))
      .send({ status: 'APROVADO' });
    expect(notFound.status).toBe(404);

    // Reprovação sem justificativa é bloqueada antes de tocar o banco
    const missingJustification = await request(app)
      .post(`/approvals/${internalApprovalId}/action`)
      .set(auth(gestorA.token))
      .send({ status: 'REPROVADO' });
    expect(missingJustification.status).toBe(400);
    expect(missingJustification.body.error).toContain('Justificativa técnica');

    // Anexo comentado não é permitido quando a decisão é APROVADO
    const fileOnApproval = await request(app)
      .post(`/approvals/${internalApprovalId}/action`)
      .set(auth(gestorA.token))
      .field('status', 'APROVADO')
      .attach('commentedFile', Buffer.from('%PDF-1.4 comentado'), 'comentado.pdf');
    expect(fileOnApproval.status).toBe(400);
    expect(fileOnApproval.body.error).toContain('só é permitido');

    // Carimbo já processado não pode ser decidido novamente
    const alreadyProcessed = await request(app)
      .post(`/approvals/${clientApprovalId}/action`)
      .set(auth(clientReviewerA.token))
      .send({ status: 'APROVADO' });
    expect(alreadyProcessed.status).toBe(400);
    expect(alreadyProcessed.body.error).toContain('já foi processado');

    // Estágio CLIENTE só aceita ator externo membro do cliente com papel de decisão
    const internalOnClientStage = await request(app)
      .post(`/approvals/${approvalBId}/action`)
      .set(auth(gestorA.token))
      .send({ status: 'APROVADO' });
    expect(internalOnClientStage.status).toBe(403);

    const foreignClientOnClientStage = await request(app)
      .post(`/approvals/${approvalBId}/action`)
      .set(auth(clientReviewerA.token))
      .send({ status: 'APROVADO' });
    expect(foreignClientOnClientStage.status).toBe(403);

    // Cria carimbos CLIENTE pendentes no contrato A para viewer e retorno
    const createClientStampDoc = async (label: string) => {
      const doc = await prisma.document.create({
        data: {
          contractId: contractAId,
          codigoDocumento: `F44P-${label}-${Date.now()}`,
          titulo: `Documento ${label}`,
          createdById: gestorA.id,
          revisions: {
            create: {
              versionLabel: 'R0',
              filePath: `contratos/${'e'.repeat(32)}.pdf`,
              fileHash: `hash-f44-${label}`,
              status: 'EM_REVISAO',
              approvalWorkflows: {
                create: {
                  requesterId: gestorA.id,
                  stage: 'CLIENTE',
                  status: 'PENDENTE',
                  isClient: true,
                },
              },
            },
          },
        },
        include: { revisions: { include: { approvalWorkflows: true } } },
      });
      return {
        docId: doc.id,
        revisionId: doc.revisions[0]!.id,
        stampId: doc.revisions[0]!.approvalWorkflows[0]!.id,
      };
    };

    const viewerTarget = await createClientStampDoc('VIEWER');
    const viewerDirect = await request(app)
      .post(`/approvals/${viewerTarget.stampId}/action`)
      .set(auth(clientViewerA.token))
      .send({ status: 'APROVADO' });
    expect(viewerDirect.status).toBe(403);
    expect(viewerDirect.body.code).toBe('CLIENT_VIEWER_READ_ONLY');

    // Cliente reprova: revisão volta para REJEITADO (exige nova revisão oficial)
    const rejectTarget = await createClientStampDoc('REJECT');
    const clientReject = await request(app)
      .post(`/approvals/${rejectTarget.stampId}/action`)
      .set(auth(clientReviewerA.token))
      .send({ status: 'REPROVADO', comments: 'Corrigir memorial descritivo' });
    expect(clientReject.status).toBe(200);
    expect(clientReject.body.stage).toBe('CLIENTE');
    const rejectedRevision = await prisma.revision.findUnique({
      where: { id: rejectTarget.revisionId },
    });
    expect(rejectedRevision?.status).toBe('REJEITADO');

    // Retorno interno na Verificação (sem template) também marca revisão como REJEITADO
    const internalReject = await request(app)
      .post(`/approvals/${internalApprovalId}/action`)
      .set(auth(gestorA.token))
      .send({ status: 'REPROVADO', comments: 'Ajustar cotas' });
    expect(internalReject.status).toBe(200);
    expect(internalReject.body.stage).toBe('VERIFICACAO');
    const internalRevision = await prisma.revision.findFirst({
      where: {
        approvalWorkflows: { some: { id: internalApprovalId } },
      },
      select: { status: true },
    });
    expect(internalRevision?.status).toBe('REJEITADO');
  });
});
