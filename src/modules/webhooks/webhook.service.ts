import { randomBytes, randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../prisma';
import { adminPrisma } from '../../lib/db/adminPool';
import { validateWebhookUrl } from '../../lib/webhookUrl';
import {
  computeWebhookSignature,
  generateWebhookNonce,
  WEBHOOK_DELIVERY_HEADER,
  WEBHOOK_EVENT_HEADER,
  WEBHOOK_NONCE_HEADER,
  WEBHOOK_SIGNATURE_HEADER,
  WEBHOOK_TIMESTAMP_HEADER,
} from '../../lib/webhookSignature';
import { AuditService } from '../audit/audit.service';

export const SUPPORTED_WEBHOOK_EVENTS = [
  'grd.emitted',
  'grd.acknowledged',
  'approval.decided',
] as const;

export class WebhookNotFoundError extends Error {
  code = 'WEBHOOK_NOT_FOUND';
  constructor(message = 'Webhook não encontrado neste contrato.') {
    super(message);
    this.name = 'WebhookNotFoundError';
  }
}

export class WebhookValidationError extends Error {
  code = 'WEBHOOK_VALIDATION_ERROR';
  constructor(message: string) {
    super(message);
    this.name = 'WebhookValidationError';
  }
}

export class WebhookDeliveryNotFoundError extends Error {
  code = 'WEBHOOK_DELIVERY_NOT_FOUND';
  constructor(message = 'Entrega de webhook não encontrada neste contrato.') {
    super(message);
    this.name = 'WebhookDeliveryNotFoundError';
  }
}

export class WebhookDeliveryConflictError extends Error {
  code = 'WEBHOOK_DELIVERY_CONFLICT';
  constructor(message: string) {
    super(message);
    this.name = 'WebhookDeliveryConflictError';
  }
}

export interface WebhookInput {
  nome: string;
  url: string;
  events: string[];
  description?: string | null | undefined;
  isActive?: boolean | undefined;
}

export interface UpdateWebhookInput {
  nome?: string | undefined;
  url?: string | undefined;
  events?: string[] | undefined;
  description?: string | null | undefined;
  isActive?: boolean | undefined;
}

export interface ProcessWebhookOptions {
  limit?: number;
  now?: Date;
  fetchImpl?: typeof fetch;
}

export interface ProcessWebhookResult {
  candidates: number;
  processed: number;
  delivered: number;
  retried: number;
  deadLettered: number;
}

const WEBHOOK_SAFE_SELECT = {
  id: true,
  contractId: true,
  nome: true,
  url: true,
  events: true,
  description: true,
  isActive: true,
  createdById: true,
  rotatedAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.OutboundWebhookSelect;

const DELIVERY_SELECT = {
  id: true,
  webhookId: true,
  contractId: true,
  deliveryId: true,
  event: true,
  payload: true,
  status: true,
  attempts: true,
  maxAttempts: true,
  lastStatusCode: true,
  lastError: true,
  nextRetryAt: true,
  deliveredAt: true,
  deadLetteredAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.WebhookDeliverySelect;

function generateWebhookSecret(): string {
  return randomBytes(32).toString('hex');
}

function getMaxAttempts(): number {
  const raw = Number(process.env.WEBHOOK_MAX_ATTEMPTS ?? '5');
  return Number.isInteger(raw) && raw >= 1 && raw <= 20 ? raw : 5;
}

function getRetryBaseMs(): number {
  const raw = Number(process.env.WEBHOOK_RETRY_BASE_MS ?? '30000');
  return Number.isFinite(raw) && raw >= 0 ? raw : 30_000;
}

export function computeWebhookBackoffMs(attempts: number, baseMs = getRetryBaseMs()): number {
  const exponent = Math.max(0, attempts - 1);
  return Math.min(baseMs * 2 ** exponent, 6 * 60 * 60 * 1000);
}

function isInlineDispatchEnabled(): boolean {
  const flag = process.env.WEBHOOK_DISPATCH_INLINE;
  if (flag === 'true') return true;
  if (flag === 'false') return false;
  return process.env.NODE_ENV !== 'test';
}

function assertValidUrl(url: string): void {
  const validation = validateWebhookUrl(url);
  if (!validation.valid) {
    throw new WebhookValidationError(validation.reason);
  }
}

export class WebhookService {
  static async listWebhooks(contractId: number) {
    return prisma.outboundWebhook.findMany({
      where: { contractId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: WEBHOOK_SAFE_SELECT,
    });
  }

  static async createWebhook(contractId: number, userId: number, input: WebhookInput) {
    assertValidUrl(input.url);
    const secret = generateWebhookSecret();
    const webhook = await prisma.outboundWebhook.create({
      data: {
        contractId,
        nome: input.nome,
        url: input.url,
        secret,
        events: input.events,
        description: input.description ?? null,
        isActive: input.isActive ?? true,
        createdById: userId,
      },
      select: WEBHOOK_SAFE_SELECT,
    });

    AuditService.log({
      userId,
      contractId,
      action: 'WEBHOOK_CREATED',
      entity: 'OutboundWebhook',
      entityId: webhook.id,
      details: { nome: webhook.nome, url: webhook.url, events: webhook.events },
    });

    return { webhook, secret };
  }

  static async updateWebhook(
    contractId: number,
    webhookId: number,
    userId: number,
    input: UpdateWebhookInput
  ) {
    const existing = await prisma.outboundWebhook.findFirst({
      where: { id: webhookId, contractId },
      select: { id: true, nome: true, url: true },
    });
    if (!existing) throw new WebhookNotFoundError();
    if (input.url !== undefined) assertValidUrl(input.url);

    const webhook = await prisma.outboundWebhook.update({
      where: { id: webhookId },
      data: {
        ...(input.nome !== undefined ? { nome: input.nome } : {}),
        ...(input.url !== undefined ? { url: input.url } : {}),
        ...(input.events !== undefined ? { events: input.events } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
      select: WEBHOOK_SAFE_SELECT,
    });

    AuditService.log({
      userId,
      contractId,
      action: 'WEBHOOK_UPDATED',
      entity: 'OutboundWebhook',
      entityId: webhook.id,
      details: { nome: webhook.nome, isActive: webhook.isActive, events: webhook.events },
    });

    return webhook;
  }

  static async deleteWebhook(contractId: number, webhookId: number, userId: number) {
    const existing = await prisma.outboundWebhook.findFirst({
      where: { id: webhookId, contractId },
      select: { id: true, nome: true },
    });
    if (!existing) throw new WebhookNotFoundError();

    await prisma.outboundWebhook.delete({ where: { id: webhookId } });

    AuditService.log({
      userId,
      contractId,
      action: 'WEBHOOK_DELETED',
      entity: 'OutboundWebhook',
      entityId: webhookId,
      details: { nome: existing.nome },
    });
  }

  static async rotateSecret(contractId: number, webhookId: number, userId: number) {
    const existing = await prisma.outboundWebhook.findFirst({
      where: { id: webhookId, contractId },
      select: { id: true },
    });
    if (!existing) throw new WebhookNotFoundError();

    const secret = generateWebhookSecret();
    const webhook = await prisma.outboundWebhook.update({
      where: { id: webhookId },
      data: { secret, rotatedAt: new Date() },
      select: WEBHOOK_SAFE_SELECT,
    });

    AuditService.log({
      userId,
      contractId,
      action: 'WEBHOOK_SECRET_ROTATED',
      entity: 'OutboundWebhook',
      entityId: webhook.id,
      details: { rotatedAt: webhook.rotatedAt?.toISOString() ?? null },
    });

    return { webhook, secret };
  }

  static async listDeliveries(contractId: number, webhookId: number, limit = 50) {
    const webhook = await prisma.outboundWebhook.findFirst({
      where: { id: webhookId, contractId },
      select: { id: true },
    });
    if (!webhook) throw new WebhookNotFoundError();

    return prisma.webhookDelivery.findMany({
      where: { contractId, webhookId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: Math.min(Math.max(limit, 1), 200),
      select: DELIVERY_SELECT,
    });
  }

  static async retryDelivery(contractId: number, deliveryId: string, userId: number) {
    const delivery = await prisma.webhookDelivery.findFirst({
      where: { contractId, deliveryId },
      select: { id: true, status: true, event: true },
    });
    if (!delivery) throw new WebhookDeliveryNotFoundError();
    if (delivery.status === 'ENTREGUE') {
      throw new WebhookDeliveryConflictError('Entrega já foi concluída com sucesso.');
    }
    if (delivery.status === 'PENDENTE' || delivery.status === 'ENVIANDO') {
      throw new WebhookDeliveryConflictError('Entrega já está na fila ou em processamento.');
    }

    const now = new Date();
    const updated = await prisma.webhookDelivery.update({
      where: { id: delivery.id },
      data: {
        status: 'PENDENTE',
        attempts: 0,
        nextRetryAt: now,
        deadLetteredAt: null,
        lastError: null,
        lastStatusCode: null,
      },
      select: DELIVERY_SELECT,
    });

    AuditService.log({
      userId,
      contractId,
      action: 'WEBHOOK_DELIVERY_RETRIED',
      entity: 'WebhookDelivery',
      entityId: delivery.id,
      details: { deliveryId, event: delivery.event },
    });

    return updated;
  }

  /**
   * Cria uma entrega PENDENTE para cada webhook ativo do contrato inscrito no
   * evento (ou com wildcard `*`). Em produção há dispatch inline best-effort;
   * em teste o processamento é determinístico via `processPendingDeliveries`.
   */
  static async emitEvent(
    contractId: number,
    event: string,
    payload: Record<string, unknown>
  ): Promise<number> {
    const webhooks = await prisma.outboundWebhook.findMany({
      where: {
        contractId,
        isActive: true,
        OR: [{ events: { has: event } }, { events: { has: '*' } }],
      },
      select: { id: true },
    });
    if (webhooks.length === 0) return 0;

    const now = new Date();
    for (const webhook of webhooks) {
      await prisma.webhookDelivery.create({
        data: {
          webhookId: webhook.id,
          contractId,
          deliveryId: randomUUID(),
          event,
          payload: payload as Prisma.InputJsonValue,
          nonce: generateWebhookNonce(),
          status: 'PENDENTE',
          maxAttempts: getMaxAttempts(),
          nextRetryAt: now,
        },
      });
    }

    if (isInlineDispatchEnabled()) {
      void this.processPendingDeliveries().catch((error) => {
        console.error('[WebhookService] Falha no dispatch inline:', error);
      });
    }

    return webhooks.length;
  }

  /** Nunca deixa uma falha de webhook derrubar o fluxo de negócio. */
  static async emitEventSafe(
    contractId: number,
    event: string,
    payload: Record<string, unknown>
  ): Promise<number> {
    try {
      return await this.emitEvent(contractId, event, payload);
    } catch (error) {
      console.error(`[WebhookService] Falha ao enfileirar evento ${event}:`, error);
      return 0;
    }
  }

  static async processPendingDeliveries(
    options: ProcessWebhookOptions = {}
  ): Promise<ProcessWebhookResult> {
    const limit = Math.min(Math.max(options.limit ?? 20, 1), 100);
    const now = options.now ?? new Date();
    const fetchImpl = options.fetchImpl ?? fetch;
    const result: ProcessWebhookResult = {
      candidates: 0,
      processed: 0,
      delivered: 0,
      retried: 0,
      deadLettered: 0,
    };

    const candidates = await adminPrisma.webhookDelivery.findMany({
      where: {
        status: { in: ['PENDENTE', 'FALHA'] },
        nextRetryAt: { lte: now },
      },
      orderBy: [{ nextRetryAt: 'asc' }, { id: 'asc' }],
      take: limit,
      select: { id: true },
    });
    result.candidates = candidates.length;

    const timeoutMs = Number(process.env.WEBHOOK_TIMEOUT_MS ?? '10000');
    const effectiveTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 10_000;

    for (const candidate of candidates) {
      const claimed = await adminPrisma.webhookDelivery.updateMany({
        where: { id: candidate.id, status: { in: ['PENDENTE', 'FALHA'] } },
        data: { status: 'ENVIANDO' },
      });
      if (claimed.count === 0) continue;

      const delivery = await adminPrisma.webhookDelivery.findUnique({
        where: { id: candidate.id },
        include: {
          webhook: { select: { url: true, secret: true, isActive: true } },
        },
      });
      if (!delivery) continue;
      result.processed += 1;
      const attempts = delivery.attempts + 1;

      if (!delivery.webhook.isActive) {
        await adminPrisma.webhookDelivery.update({
          where: { id: delivery.id },
          data: {
            status: 'DESCARTADO',
            attempts,
            deadLetteredAt: now,
            nextRetryAt: null,
            lastError: 'Webhook inativo — entrega descartada.',
          },
        });
        result.deadLettered += 1;
        continue;
      }

      const timestamp = String(Math.floor(now.getTime() / 1000));
      const nonce = generateWebhookNonce();
      const body = JSON.stringify({
        id: delivery.deliveryId,
        event: delivery.event,
        contractId: delivery.contractId,
        createdAt: delivery.createdAt.toISOString(),
        attempt: attempts,
        data: delivery.payload,
      });
      const signature = computeWebhookSignature({
        secret: delivery.webhook.secret,
        timestamp,
        nonce,
        body,
      });

      await adminPrisma.webhookDelivery.update({
        where: { id: delivery.id },
        data: { nonce },
      });

      let statusCode: number | null = null;
      let errorMessage: string | null = null;

      try {
        const response = await fetchImpl(delivery.webhook.url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            [WEBHOOK_EVENT_HEADER]: delivery.event,
            [WEBHOOK_DELIVERY_HEADER]: delivery.deliveryId,
            [WEBHOOK_TIMESTAMP_HEADER]: timestamp,
            [WEBHOOK_NONCE_HEADER]: nonce,
            [WEBHOOK_SIGNATURE_HEADER]: signature,
          },
          body,
          signal: AbortSignal.timeout(effectiveTimeout),
        });
        statusCode = response.status;
        const responseBody = await response.text().catch(() => '');
        if (!response.ok) {
          errorMessage = `HTTP ${response.status}${responseBody ? `: ${responseBody.slice(0, 300)}` : ''}`;
        }
      } catch (error) {
        errorMessage = error instanceof Error ? error.message : String(error);
      }

      if (!errorMessage) {
        await adminPrisma.webhookDelivery.update({
          where: { id: delivery.id },
          data: {
            status: 'ENTREGUE',
            attempts,
            lastStatusCode: statusCode,
            lastError: null,
            deliveredAt: now,
            nextRetryAt: null,
          },
        });
        result.delivered += 1;
        continue;
      }

      if (attempts >= delivery.maxAttempts) {
        await adminPrisma.webhookDelivery.update({
          where: { id: delivery.id },
          data: {
            status: 'DESCARTADO',
            attempts,
            lastStatusCode: statusCode,
            lastError: errorMessage.slice(0, 4000),
            nextRetryAt: null,
            deadLetteredAt: now,
          },
        });
        result.deadLettered += 1;
      } else {
        const nextRetryAt = new Date(now.getTime() + computeWebhookBackoffMs(attempts));
        await adminPrisma.webhookDelivery.update({
          where: { id: delivery.id },
          data: {
            status: 'FALHA',
            attempts,
            lastStatusCode: statusCode,
            lastError: errorMessage.slice(0, 4000),
            nextRetryAt,
          },
        });
        result.retried += 1;
      }
    }

    return result;
  }
}
