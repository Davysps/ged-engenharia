import type { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { adminPrisma } from '../lib/db/adminPool';
import { getMailProvider, type MailProvider } from '../lib/mail/mailProvider';
import { resolveEmailSender } from '../lib/branding';
import { getTenantContractId, getTenantOrganizationId } from '../lib/tenantContext';

/**
 * Fase 4.4 — fila transacional de e-mails (outbox).
 *
 * Os fluxos de negócio apenas gravam o e-mail em `EmailOutbox` (PENDENTE)
 * dentro do contexto de tenant; o envio real (SES/Resend/Noop) acontece no
 * processador, com retry exponencial e DLQ lógica (status FALHA após
 * `maxAttempts`). Nenhuma chamada externa bloqueia a operação principal.
 */
export interface EnqueueEmailInput {
  to: string;
  subject: string;
  text: string;
  html: string;
  template: string;
  organizationId?: number | null;
  contractId?: number | null;
  maxAttempts?: number;
  metadata?: Record<string, unknown>;
}

export interface ProcessEmailOptions {
  limit?: number;
  now?: Date;
  provider?: MailProvider;
}

export interface ProcessEmailResult {
  candidates: number;
  processed: number;
  sent: number;
  retried: number;
  deadLettered: number;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function getMaxAttempts(): number {
  const raw = Number(process.env.EMAIL_OUTBOX_MAX_ATTEMPTS ?? '5');
  return Number.isInteger(raw) && raw >= 1 && raw <= 20 ? raw : 5;
}

function getRetryBaseMs(): number {
  const raw = Number(process.env.EMAIL_OUTBOX_RETRY_BASE_MS ?? '60000');
  return Number.isFinite(raw) && raw >= 0 ? raw : 60_000;
}

export function computeEmailBackoffMs(attempts: number, baseMs = getRetryBaseMs()): number {
  const exponent = Math.max(0, attempts - 1);
  return Math.min(baseMs * 2 ** exponent, 24 * 60 * 60 * 1000);
}

export class EmailOutboxService {
  static async enqueue(input: EnqueueEmailInput) {
    const to = input.to.trim().toLowerCase();
    if (!EMAIL_REGEX.test(to)) {
      throw new Error('Destinatário de e-mail inválido.');
    }
    if (!input.subject.trim() || !input.template.trim()) {
      throw new Error('Assunto e template de e-mail são obrigatórios.');
    }

    const organizationId = input.organizationId ?? getTenantOrganizationId() ?? null;
    const contractId = input.contractId ?? getTenantContractId() ?? null;

    return prisma.emailOutbox.create({
      data: {
        toEmail: to,
        subject: input.subject,
        textBody: input.text,
        htmlBody: input.html,
        template: input.template,
        organizationId,
        contractId,
        maxAttempts: input.maxAttempts ?? getMaxAttempts(),
        ...(input.metadata
          ? { metadata: input.metadata as Prisma.InputJsonValue }
          : {}),
      },
      select: { id: true, toEmail: true, template: true, status: true },
    });
  }

  /**
   * Enfileira sem propagar falha para o fluxo de negócio (e-mail é
   * notificação best-effort; a operação principal já foi persistida).
   */
  static async enqueueSafe(input: EnqueueEmailInput): Promise<boolean> {
    try {
      await this.enqueue(input);
      return true;
    } catch (error) {
      console.error('[EmailOutbox] Falha ao enfileirar e-mail transacional:', error);
      return false;
    }
  }

  static async processPending(options: ProcessEmailOptions = {}): Promise<ProcessEmailResult> {
    const limit = Math.min(Math.max(options.limit ?? 20, 1), 100);
    const now = options.now ?? new Date();
    const result: ProcessEmailResult = {
      candidates: 0,
      processed: 0,
      sent: 0,
      retried: 0,
      deadLettered: 0,
    };

    // O processador é um job privilegiado que varre a fila de todos os tenants.
    const candidates = await adminPrisma.emailOutbox.findMany({
      where: { status: 'PENDENTE', nextAttemptAt: { lte: now } },
      orderBy: [{ nextAttemptAt: 'asc' }, { id: 'asc' }],
      take: limit,
      select: { id: true },
    });
    result.candidates = candidates.length;

    let provider = options.provider;
    let providerInitError: Error | null = null;
    if (!provider) {
      try {
        provider = getMailProvider();
      } catch (error) {
        providerInitError = error instanceof Error ? error : new Error(String(error));
      }
    }

    // Cache do remetente por organização dentro do lote (white-label, Fase 6.1).
    const senderCache = new Map<number, { from: string | null; replyTo: string | null }>();
    const resolveSender = async (organizationId: number | null) => {
      if (!organizationId) return { from: null, replyTo: null };
      const cached = senderCache.get(organizationId);
      if (cached) return cached;
      const organization = await adminPrisma.organization.findUnique({
        where: { id: organizationId },
        select: { nome: true, branding: true },
      });
      const sender = organization
        ? resolveEmailSender(organization)
        : { from: null, replyTo: null };
      senderCache.set(organizationId, sender);
      return sender;
    };

    for (const candidate of candidates) {
      const claimed = await adminPrisma.emailOutbox.updateMany({
        where: { id: candidate.id, status: 'PENDENTE' },
        data: { status: 'ENVIANDO' },
      });
      if (claimed.count === 0) continue;

      const email = await adminPrisma.emailOutbox.findUnique({ where: { id: candidate.id } });
      if (!email) continue;
      result.processed += 1;
      const attempts = email.attempts + 1;

      try {
        if (providerInitError || !provider) {
          throw providerInitError ?? new Error('Provedor de e-mail indisponível.');
        }
        const sender = await resolveSender(email.organizationId);
        await provider.send({
          to: email.toEmail,
          subject: email.subject,
          text: email.textBody,
          html: email.htmlBody,
          ...(sender.from ? { from: sender.from } : {}),
          ...(sender.replyTo ? { replyTo: sender.replyTo } : {}),
        });

        await adminPrisma.emailOutbox.update({
          where: { id: email.id },
          data: {
            status: 'ENVIADO',
            attempts,
            sentAt: now,
            provider: provider.name,
            lastError: null,
            nextAttemptAt: now,
          },
        });
        result.sent += 1;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (attempts >= email.maxAttempts) {
          await adminPrisma.emailOutbox.update({
            where: { id: email.id },
            data: {
              status: 'FALHA',
              attempts,
              lastError: message.slice(0, 4000),
            },
          });
          result.deadLettered += 1;
        } else {
          const nextAttemptAt = new Date(now.getTime() + computeEmailBackoffMs(attempts));
          await adminPrisma.emailOutbox.update({
            where: { id: email.id },
            data: {
              status: 'PENDENTE',
              attempts,
              lastError: message.slice(0, 4000),
              nextAttemptAt,
            },
          });
          result.retried += 1;
        }
      }
    }

    return result;
  }
}
