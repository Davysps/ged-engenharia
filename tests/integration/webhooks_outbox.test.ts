import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http';
import { createApp } from '../../src/app';
import { prisma } from '../../src/prisma';
import { adminPrisma } from '../../src/lib/db/adminPool';
import { WebhookService } from '../../src/modules/webhooks/webhook.service';
import { EmailOutboxService } from '../../src/services/emailOutbox.service';
import {
  computeWebhookSignature,
  verifyWebhookSignature,
  WebhookReplayGuard,
  WEBHOOK_DELIVERY_HEADER,
  WEBHOOK_EVENT_HEADER,
  WEBHOOK_NONCE_HEADER,
  WEBHOOK_SIGNATURE_HEADER,
  WEBHOOK_TIMESTAMP_HEADER,
} from '../../src/lib/webhookSignature';
import type { MailProvider } from '../../src/lib/mail/mailProvider';
import { purgeOrganizationsBySlugPrefix, purgeUsersByEmailPrefix } from '../helpers/testData';

process.env.WEBHOOK_DISPATCH_INLINE = 'false';
process.env.WEBHOOK_RETRY_BASE_MS = '1000';
process.env.EMAIL_OUTBOX_RETRY_BASE_MS = '1000';
process.env.GED_INTERNAL_SECRET ??= 'f44-webhook-internal-secret';

interface CapturedRequest {
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

describe('Fase 4.4 — Webhooks de saída, outbox de e-mail e rotas internas', () => {
  const app = createApp();
  const secret = process.env.JWT_SECRET || 'test_jwt_secret_12345';
  const ORG_PREFIX = 'org-f44w-';
  const USER_PREFIX = 'f44w-';
  const INTERNAL_SECRET = process.env.GED_INTERNAL_SECRET!;

  let orgId: number;
  let contractAId: number;
  let contractBId: number;
  let gestorA: { id: number; token: string };
  let coordA: { id: number; token: string };
  let leitorA: { id: number; token: string };
  let gestorB: { id: number; token: string };

  let receiver: Server;
  let receiverUrl: string;
  let receiverMode: 'ok' | 'fail' = 'ok';
  const received: CapturedRequest[] = [];

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    await purgeOrganizationsBySlugPrefix(ORG_PREFIX);
    await purgeUsersByEmailPrefix(USER_PREFIX);

    const senhaHash = await bcrypt.hash('Senha123!', 10);
    const suffix = Date.now();

    const createUser = async (label: string) => {
      const email = `${USER_PREFIX}${label}-${suffix}@exemplo.com`;
      const user = await prisma.user.create({
        data: { nome: `F44W ${label}`, email, senhaHash, globalRole: 'USER' },
      });
      return {
        id: user.id,
        token: jwt.sign({ userId: user.id, globalRole: 'USER' }, secret),
      };
    };

    gestorA = await createUser('gestor-a');
    coordA = await createUser('coord-a');
    leitorA = await createUser('leitor-a');
    gestorB = await createUser('gestor-b');

    const org = await prisma.organization.create({
      data: { nome: 'Org F44 Webhooks', slug: `${ORG_PREFIX}${suffix}` },
    });
    orgId = org.id;

    const client = await prisma.client.create({
      data: { nome: 'Cliente F44W', organizationId: orgId },
    });

    const contractA = await prisma.contract.create({
      data: {
        nome: 'Contrato F44W A',
        codigo: `F44W-A-${suffix}`,
        clientId: client.id,
        memberships: {
          create: [
            { userId: gestorA.id, role: 'GESTOR' },
            { userId: coordA.id, role: 'COORDENADOR' },
            { userId: leitorA.id, role: 'LEITOR' },
          ],
        },
      },
    });
    const contractB = await prisma.contract.create({
      data: {
        nome: 'Contrato F44W B',
        codigo: `F44W-B-${suffix}`,
        clientId: client.id,
        memberships: { create: [{ userId: gestorB.id, role: 'GESTOR' }] },
      },
    });
    contractAId = contractA.id;
    contractBId = contractB.id;

    receiver = createServer((req: IncomingMessage, res: ServerResponse) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      req.on('end', () => {
        received.push({
          headers: req.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        });
        if (receiverMode === 'ok') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ received: true }));
        } else {
          res.writeHead(500, { 'Content-Type': 'text/plain' });
          res.end('falha simulada');
        }
      });
    });
    await new Promise<void>((resolve) => receiver.listen(0, '127.0.0.1', resolve));
    const address = receiver.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    receiverUrl = `http://127.0.0.1:${port}/hook`;
  }, 60_000);

  afterAll(async () => {
    await new Promise<void>((resolve) => receiver.close(() => resolve()));
    await purgeOrganizationsBySlugPrefix(ORG_PREFIX);
    await purgeUsersByEmailPrefix(USER_PREFIX);
  }, 60_000);

  it('CRUD de webhooks: RBAC, isolamento de tenant, segredo só na criação/rotação e URL validada', async () => {
    const leitorAttempt = await request(app)
      .post(`/contracts/${contractAId}/webhooks`)
      .set(auth(leitorA.token))
      .send({ nome: 'Bloqueado', url: receiverUrl, events: ['grd.emitted'] });
    expect(leitorAttempt.status).toBe(403);
    expect(leitorAttempt.body.code).toBe('WEBHOOK_MANAGE_FORBIDDEN');

    const invalidUrl = await request(app)
      .post(`/contracts/${contractAId}/webhooks`)
      .set(auth(gestorA.token))
      .send({ nome: 'URL inválida', url: 'ftp://exemplo.com/hook' });
    expect(invalidUrl.status).toBe(400);
    expect(invalidUrl.body.code).toBe('WEBHOOK_VALIDATION_ERROR');

    const created = await request(app)
      .post(`/contracts/${contractAId}/webhooks`)
      .set(auth(gestorA.token))
      .send({ nome: 'ERP Cliente', url: receiverUrl, events: ['grd.emitted'] });
    expect(created.status).toBe(201);
    expect(created.body.secret).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.webhook).not.toHaveProperty('secret');
    const webhookId = created.body.webhook.id as number;
    const originalSecret = created.body.secret as string;

    const listed = await request(app)
      .get(`/contracts/${contractAId}/webhooks`)
      .set(auth(coordA.token));
    expect(listed.status).toBe(200);
    expect(listed.body.webhooks).toHaveLength(1);
    expect(listed.body.webhooks[0]).not.toHaveProperty('secret');
    expect(JSON.stringify(listed.body)).not.toContain(originalSecret);

    // Outro tenant não enxerga, não edita, não rotaciona e não apaga.
    const crossList = await request(app)
      .get(`/contracts/${contractBId}/webhooks`)
      .set(auth(gestorB.token));
    expect(crossList.status).toBe(200);
    expect(crossList.body.webhooks).toHaveLength(0);

    const crossPatch = await request(app)
      .patch(`/contracts/${contractBId}/webhooks/${webhookId}`)
      .set(auth(gestorB.token))
      .send({ nome: 'Sequestrado' });
    expect(crossPatch.status).toBe(404);
    expect(crossPatch.body.code).toBe('WEBHOOK_NOT_FOUND');

    const crossRotate = await request(app)
      .post(`/contracts/${contractBId}/webhooks/${webhookId}/rotate-secret`)
      .set(auth(gestorB.token));
    expect(crossRotate.status).toBe(404);

    const crossDelete = await request(app)
      .delete(`/contracts/${contractBId}/webhooks/${webhookId}`)
      .set(auth(gestorB.token));
    expect(crossDelete.status).toBe(404);

    const rotated = await request(app)
      .post(`/contracts/${contractAId}/webhooks/${webhookId}/rotate-secret`)
      .set(auth(gestorA.token));
    expect(rotated.status).toBe(200);
    expect(rotated.body.secret).toMatch(/^[a-f0-9]{64}$/);
    expect(rotated.body.secret).not.toBe(originalSecret);
    expect(rotated.body.webhook.rotatedAt).toBeTruthy();

    const updated = await request(app)
      .patch(`/contracts/${contractAId}/webhooks/${webhookId}`)
      .set(auth(gestorA.token))
      .send({ isActive: false, events: ['grd.emitted', 'grd.acknowledged'] });
    expect(updated.status).toBe(200);
    expect(updated.body.webhook.isActive).toBe(false);

    const emptyPatch = await request(app)
      .patch(`/contracts/${contractAId}/webhooks/${webhookId}`)
      .set(auth(gestorA.token))
      .send({});
    expect(emptyPatch.status).toBe(400);

    const removed = await request(app)
      .delete(`/contracts/${contractAId}/webhooks/${webhookId}`)
      .set(auth(gestorA.token));
    expect(removed.status).toBe(204);

    const stored = await adminPrisma.outboundWebhook.findUnique({ where: { id: webhookId } });
    expect(stored).toBeNull();
  });

  it('entrega webhook assinado (HMAC-SHA256) e comprova anti-replay no receptor', async () => {
    received.length = 0;
    receiverMode = 'ok';

    const created = await request(app)
      .post(`/contracts/${contractAId}/webhooks`)
      .set(auth(gestorA.token))
      .send({ nome: 'Receptor local', url: receiverUrl, events: ['grd.emitted'] });
    expect(created.status).toBe(201);
    const webhookId = created.body.webhook.id as number;
    const webhookSecret = created.body.secret as string;

    // Evento não inscrito não gera entrega; evento inscrito gera exatamente uma.
    const notSubscribed = await WebhookService.emitEvent(contractAId, 'approval.decided', {
      approvalId: 1,
    });
    expect(notSubscribed).toBe(0);

    const queued = await WebhookService.emitEvent(contractAId, 'grd.emitted', {
      transmittalId: 99,
      codigo: 'GRD-TESTE',
    });
    expect(queued).toBe(1);

    const delivery = await adminPrisma.webhookDelivery.findFirst({
      where: { webhookId },
    });
    expect(delivery?.status).toBe('PENDENTE');
    expect(delivery?.payload).toEqual({ transmittalId: 99, codigo: 'GRD-TESTE' });

    const result = await WebhookService.processPendingDeliveries({
      now: new Date(Date.now() + 5_000),
    });
    expect(result.delivered).toBeGreaterThanOrEqual(1);
    expect(received).toHaveLength(1);

    const request1 = received[0]!;
    expect(request1.headers[WEBHOOK_EVENT_HEADER]).toBe('grd.emitted');
    expect(request1.headers[WEBHOOK_DELIVERY_HEADER]).toBe(delivery!.deliveryId);
    const timestamp = String(request1.headers[WEBHOOK_TIMESTAMP_HEADER]);
    const nonce = String(request1.headers[WEBHOOK_NONCE_HEADER]);
    const signature = String(request1.headers[WEBHOOK_SIGNATURE_HEADER]);
    expect(signature).toBe(
      computeWebhookSignature({ secret: webhookSecret, timestamp, nonce, body: request1.body })
    );

    const parsed = JSON.parse(request1.body);
    expect(parsed).toMatchObject({
      id: delivery!.deliveryId,
      event: 'grd.emitted',
      contractId: contractAId,
      attempt: 1,
      data: { transmittalId: 99, codigo: 'GRD-TESTE' },
    });

    const replayGuard = new WebhookReplayGuard(300);
    const nowMs = Number(timestamp) * 1000;
    const firstVerify = verifyWebhookSignature({
      secret: webhookSecret,
      timestamp,
      nonce,
      body: request1.body,
      signature,
      nowMs,
      replayGuard,
    });
    expect(firstVerify).toEqual({ valid: true });

    // Replay idêntico é rejeitado pelo nonce.
    const replay = verifyWebhookSignature({
      secret: webhookSecret,
      timestamp,
      nonce,
      body: request1.body,
      signature,
      nowMs: nowMs + 1000,
      replayGuard,
    });
    expect(replay).toEqual({ valid: false, reason: 'NONCE_REPLAYED' });

    // Corpo adulterado é rejeitado pela assinatura.
    const tampered = verifyWebhookSignature({
      secret: webhookSecret,
      timestamp,
      nonce,
      body: request1.body.replace('GRD-TESTE', 'GRD-ADULTERADA'),
      signature,
      nowMs,
    });
    expect(tampered).toEqual({ valid: false, reason: 'SIGNATURE_MISMATCH' });

    const stored = await adminPrisma.webhookDelivery.findUnique({ where: { id: delivery!.id } });
    expect(stored?.status).toBe('ENTREGUE');
    expect(stored?.attempts).toBe(1);
    expect(stored?.lastStatusCode).toBe(200);

    const deliveries = await request(app)
      .get(`/contracts/${contractAId}/webhooks/${webhookId}/deliveries`)
      .set(auth(gestorA.token));
    expect(deliveries.status).toBe(200);
    expect(deliveries.body.deliveries).toHaveLength(1);
    expect(deliveries.body.deliveries[0].deliveryId).toBe(delivery!.deliveryId);

    const retryDelivered = await request(app)
      .post(`/contracts/${contractAId}/webhooks/deliveries/${delivery!.deliveryId}/retry`)
      .set(auth(gestorA.token));
    expect(retryDelivered.status).toBe(409);
    expect(retryDelivered.body.code).toBe('WEBHOOK_DELIVERY_CONFLICT');

    await adminPrisma.webhookDelivery.deleteMany({ where: { webhookId } });
    await adminPrisma.outboundWebhook.delete({ where: { id: webhookId } });
  });

  it('retry com backoff exponencial, DLQ após maxAttempts e retry manual', async () => {
    receiverMode = 'fail';
    received.length = 0;

    const created = await request(app)
      .post(`/contracts/${contractAId}/webhooks`)
      .set(auth(gestorA.token))
      .send({ nome: 'Receptor instável', url: receiverUrl, events: ['*'] });
    const webhookId = created.body.webhook.id as number;

    // Wildcard recebe qualquer evento suportado.
    const queued = await WebhookService.emitEvent(contractAId, 'approval.decided', {
      approvalId: 77,
    });
    expect(queued).toBe(1);

    const delivery = await adminPrisma.webhookDelivery.findFirst({ where: { webhookId } });
    expect(delivery).toBeTruthy();
    await adminPrisma.webhookDelivery.update({
      where: { id: delivery!.id },
      data: { maxAttempts: 2, nextRetryAt: new Date(Date.now() - 60_000) },
    });

    const first = await WebhookService.processPendingDeliveries({ limit: 100 });
    expect(first.retried).toBeGreaterThanOrEqual(1);
    const afterFirst = await adminPrisma.webhookDelivery.findUnique({ where: { id: delivery!.id } });
    expect(afterFirst?.status).toBe('FALHA');
    expect(afterFirst?.attempts).toBe(1);
    expect(afterFirst?.lastStatusCode).toBe(500);
    expect(afterFirst?.lastError).toContain('HTTP 500');
    expect(afterFirst?.nextRetryAt).toBeTruthy();
    expect(afterFirst!.nextRetryAt!.getTime()).toBeGreaterThan(Date.now());

    // Antes do nextRetryAt não é reprocessado.
    const tooEarly = await WebhookService.processPendingDeliveries({ limit: 100 });
    expect(tooEarly.processed).toBe(0);

    const second = await WebhookService.processPendingDeliveries({
      limit: 100,
      now: new Date(afterFirst!.nextRetryAt!.getTime() + 1000),
    });
    expect(second.deadLettered).toBeGreaterThanOrEqual(1);
    const afterSecond = await adminPrisma.webhookDelivery.findUnique({ where: { id: delivery!.id } });
    expect(afterSecond?.status).toBe('DESCARTADO');
    expect(afterSecond?.attempts).toBe(2);
    expect(afterSecond?.deadLetteredAt).toBeTruthy();
    expect(afterSecond?.nextRetryAt).toBeNull();

    // Retry manual recoloca em PENDENTE e limpa contadores.
    const manualRetry = await request(app)
      .post(`/contracts/${contractAId}/webhooks/deliveries/${delivery!.deliveryId}/retry`)
      .set(auth(gestorA.token));
    expect(manualRetry.status).toBe(202);
    expect(manualRetry.body.delivery.status).toBe('PENDENTE');
    expect(manualRetry.body.delivery.attempts).toBe(0);

    receiverMode = 'ok';
    const third = await WebhookService.processPendingDeliveries({
      limit: 100,
      now: new Date(Date.now() + 5000),
    });
    expect(third.delivered).toBeGreaterThanOrEqual(1);
    const afterRetry = await adminPrisma.webhookDelivery.findUnique({ where: { id: delivery!.id } });
    expect(afterRetry?.status).toBe('ENTREGUE');
    expect(afterRetry?.attempts).toBe(1);
    expect(afterRetry?.lastStatusCode).toBe(200);

    // Isolamento: outro tenant não lista entregas nem faz retry.
    const crossDeliveries = await request(app)
      .get(`/contracts/${contractBId}/webhooks/${webhookId}/deliveries`)
      .set(auth(gestorB.token));
    expect(crossDeliveries.status).toBe(404);

    const crossRetry = await request(app)
      .post(`/contracts/${contractBId}/webhooks/deliveries/${delivery!.deliveryId}/retry`)
      .set(auth(gestorB.token));
    expect(crossRetry.status).toBe(404);
    expect(crossRetry.body.code).toBe('WEBHOOK_DELIVERY_NOT_FOUND');

    // Webhook inativo: entrega pendente é descartada sem chamada HTTP.
    const inactive = await prisma.outboundWebhook.findUnique({ where: { id: webhookId } });
    expect(inactive).toBeTruthy();
    const pending = await adminPrisma.webhookDelivery.create({
      data: {
        webhookId,
        contractId: contractAId,
        deliveryId: `inactive-${Date.now()}`,
        event: 'grd.emitted',
        payload: { x: 1 },
        nonce: 'nonce-inativo',
        status: 'PENDENTE',
        maxAttempts: 3,
        nextRetryAt: new Date(Date.now() - 1000),
      },
    });
    await request(app)
      .patch(`/contracts/${contractAId}/webhooks/${webhookId}`)
      .set(auth(gestorA.token))
      .send({ isActive: false })
      .expect(200);
    const beforeCalls = received.length;
    await WebhookService.processPendingDeliveries({ limit: 100 });
    expect(received.length).toBe(beforeCalls);
    const discarded = await adminPrisma.webhookDelivery.findUnique({ where: { id: pending.id } });
    expect(discarded?.status).toBe('DESCARTADO');

    await adminPrisma.webhookDelivery.deleteMany({ where: { webhookId } });
    await adminPrisma.outboundWebhook.delete({ where: { id: webhookId } });
    receiverMode = 'ok';
  });

  it('outbox de e-mail: enfileira, valida destinatário, envia, faz retry e DLQ lógica', async () => {
    await expect(
      EmailOutboxService.enqueue({
        to: 'nao-e-email',
        subject: 'x',
        text: 'x',
        html: '<p>x</p>',
        template: 'test',
      })
    ).rejects.toThrow(/inválido/);
    const safeResult = await EmailOutboxService.enqueueSafe({
      to: 'nao-e-email',
      subject: 'x',
      text: 'x',
      html: '<p>x</p>',
      template: 'test',
    });
    expect(safeResult).toBe(false);

    const okEmail = await EmailOutboxService.enqueue({
      to: `${USER_PREFIX}dest-${Date.now()}@exemplo.com`,
      subject: 'Assunto OK',
      text: 'texto',
      html: '<p>texto</p>',
      template: 'test_ok',
      organizationId: orgId,
      contractId: contractAId,
      maxAttempts: 1,
    });
    await adminPrisma.emailOutbox.update({
      where: { id: okEmail.id },
      data: { nextAttemptAt: new Date(0) },
    });

    const sentMessages: string[] = [];
    const workingProvider: MailProvider = {
      name: 'fake-test',
      async send(message) {
        sentMessages.push(message.to);
      },
    };
    const sent = await EmailOutboxService.processPending({ limit: 1, provider: workingProvider });
    expect(sent.sent).toBeGreaterThanOrEqual(1);
    expect(sentMessages).toContain(okEmail.toEmail);
    const storedSent = await adminPrisma.emailOutbox.findUnique({ where: { id: okEmail.id } });
    expect(storedSent?.status).toBe('ENVIADO');
    expect(storedSent?.attempts).toBe(1);
    expect(storedSent?.provider).toBe('fake-test');
    expect(storedSent?.sentAt).toBeTruthy();

    const failingEmail = await EmailOutboxService.enqueue({
      to: `${USER_PREFIX}falha-${Date.now()}@exemplo.com`,
      subject: 'Assunto Falha',
      text: 'texto',
      html: '<p>texto</p>',
      template: 'test_fail',
      organizationId: orgId,
      contractId: contractAId,
      maxAttempts: 2,
    });
    await adminPrisma.emailOutbox.update({
      where: { id: failingEmail.id },
      data: { nextAttemptAt: new Date(0) },
    });
    const failingProvider: MailProvider = {
      name: 'fake-fail',
      async send() {
        throw new Error('SMTP timeout simulado');
      },
    };

    const firstTry = await EmailOutboxService.processPending({
      limit: 1,
      provider: failingProvider,
    });
    expect(firstTry.retried).toBeGreaterThanOrEqual(1);
    const afterFirst = await adminPrisma.emailOutbox.findUnique({ where: { id: failingEmail.id } });
    expect(afterFirst?.status).toBe('PENDENTE');
    expect(afterFirst?.attempts).toBe(1);
    expect(afterFirst?.lastError).toContain('SMTP timeout simulado');
    expect(afterFirst!.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());

    // Fora da janela de backoff não é processado.
    const tooEarly = await EmailOutboxService.processPending({
      limit: 1,
      provider: failingProvider,
    });
    expect(tooEarly.candidates).toBe(0);

    const secondTry = await EmailOutboxService.processPending({
      limit: 1,
      provider: failingProvider,
      now: new Date(afterFirst!.nextAttemptAt.getTime() + 1000),
    });
    expect(secondTry.deadLettered).toBeGreaterThanOrEqual(1);
    const dead = await adminPrisma.emailOutbox.findUnique({ where: { id: failingEmail.id } });
    expect(dead?.status).toBe('FALHA');
    expect(dead?.attempts).toBe(2);
    expect(dead?.lastError).toContain('SMTP timeout simulado');

    // Falha ao inicializar provedor (ex.: MAIL_PROVIDER=resend sem chave) também vira retry/DLQ.
    const providerErrorEmail = await EmailOutboxService.enqueue({
      to: `${USER_PREFIX}prov-${Date.now()}@exemplo.com`,
      subject: 'Assunto Provider',
      text: 'texto',
      html: '<p>texto</p>',
      template: 'test_provider',
      organizationId: orgId,
      contractId: contractAId,
      maxAttempts: 1,
    });
    await adminPrisma.emailOutbox.update({
      where: { id: providerErrorEmail.id },
      data: { nextAttemptAt: new Date(0) },
    });
    const originalProvider = process.env.MAIL_PROVIDER;
    process.env.MAIL_PROVIDER = 'resend';
    delete process.env.RESEND_API_KEY;
    try {
      await EmailOutboxService.processPending({ limit: 1 });
    } finally {
      if (originalProvider === undefined) delete process.env.MAIL_PROVIDER;
      else process.env.MAIL_PROVIDER = originalProvider;
    }
    const deadProvider = await adminPrisma.emailOutbox.findUnique({
      where: { id: providerErrorEmail.id },
    });
    expect(deadProvider?.status).toBe('FALHA');
    expect(deadProvider?.lastError).toContain('RESEND_API_KEY');

    await adminPrisma.emailOutbox.deleteMany({
      where: { id: { in: [okEmail.id, failingEmail.id, providerErrorEmail.id] } },
    });
  });

  it('rotas internas exigem x-internal-secret e processam outbox/webhooks', async () => {
    const noSecret = await request(app).post('/internal/email-outbox/process').send({});
    expect(noSecret.status).toBe(401);

    const wrongSecret = await request(app)
      .post('/internal/webhooks/process')
      .set('x-internal-secret', 'errado')
      .send({});
    expect(wrongSecret.status).toBe(401);

    const email = await EmailOutboxService.enqueue({
      to: `${USER_PREFIX}internal-${Date.now()}@exemplo.com`,
      subject: 'Job interno',
      text: 'texto',
      html: '<p>texto</p>',
      template: 'test_internal',
      organizationId: orgId,
      contractId: contractAId,
      maxAttempts: 1,
    });
    await adminPrisma.emailOutbox.update({
      where: { id: email.id },
      data: { nextAttemptAt: new Date(0) },
    });

    const originalProvider = process.env.MAIL_PROVIDER;
    process.env.MAIL_PROVIDER = 'noop';
    try {
      const processed = await request(app)
        .post('/internal/email-outbox/process')
        .set('x-internal-secret', INTERNAL_SECRET)
        .send({ limit: 1 });
      expect(processed.status).toBe(200);
      expect(processed.body.processed).toBe(1);
      expect(processed.body.sent).toBe(1);
    } finally {
      if (originalProvider === undefined) delete process.env.MAIL_PROVIDER;
      else process.env.MAIL_PROVIDER = originalProvider;
    }
    const storedEmail = await adminPrisma.emailOutbox.findUnique({ where: { id: email.id } });
    expect(storedEmail?.status).toBe('ENVIADO');

    // Job de webhooks processa entrega pendente real contra o receptor local.
    const created = await request(app)
      .post(`/contracts/${contractAId}/webhooks`)
      .set(auth(gestorA.token))
      .send({ nome: 'Job interno hook', url: receiverUrl, events: ['grd.emitted'] });
    const webhookId = created.body.webhook.id as number;
    await WebhookService.emitEvent(contractAId, 'grd.emitted', { transmittalId: 123 });
    const delivery = await adminPrisma.webhookDelivery.findFirst({ where: { webhookId } });
    await adminPrisma.webhookDelivery.update({
      where: { id: delivery!.id },
      data: { nextRetryAt: new Date(0) },
    });

    const before = received.length;
    const processedHooks = await request(app)
      .post('/internal/webhooks/process')
      .set('x-internal-secret', INTERNAL_SECRET)
      .send({ limit: 1 });
    expect(processedHooks.status).toBe(200);
    expect(processedHooks.body.processed).toBe(1);
    expect(processedHooks.body.delivered).toBe(1);
    expect(received.length).toBe(before + 1);

    await adminPrisma.webhookDelivery.deleteMany({ where: { webhookId } });
    await adminPrisma.outboundWebhook.delete({ where: { id: webhookId } });
    await adminPrisma.emailOutbox.deleteMany({ where: { id: email.id } });
  });

  it('rotas internas ignoram limite inválido e respondem 500 quando o processador falha', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const emailSpy = vi
      .spyOn(EmailOutboxService, 'processPending')
      .mockRejectedValueOnce(new Error('falha no job de e-mail'));
    const emailRes = await request(app)
      .post('/internal/email-outbox/process')
      .set('x-internal-secret', INTERNAL_SECRET)
      .send({ limit: 'abc' });
    expect(emailRes.status).toBe(500);
    expect(emailRes.body).toEqual({ error: 'Erro ao processar fila de e-mails.' });
    expect(emailSpy).toHaveBeenCalledWith({});

    const webhookSpy = vi
      .spyOn(WebhookService, 'processPendingDeliveries')
      .mockRejectedValueOnce(new Error('falha no job de webhooks'));
    const webhookRes = await request(app)
      .post('/internal/webhooks/process')
      .set('x-internal-secret', INTERNAL_SECRET)
      .send({ limit: null });
    expect(webhookRes.status).toBe(500);
    expect(webhookRes.body).toEqual({ error: 'Erro ao processar entregas de webhooks.' });
    expect(webhookSpy).toHaveBeenCalledWith({});

    emailSpy.mockRestore();
    webhookSpy.mockRestore();
    consoleSpy.mockRestore();
  });
});
