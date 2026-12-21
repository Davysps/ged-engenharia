import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Fase 4.4 — Webhooks de saída com HMAC-SHA256, timestamp e nonce.
 *
 * Cabeçalhos enviados:
 *  - X-Bramen-Event: nome do evento
 *  - X-Bramen-Delivery: id lógico da entrega (idempotência)
 *  - X-Bramen-Timestamp: unix seconds da tentativa
 *  - X-Bramen-Nonce: nonce aleatório por tentativa
 *  - X-Bramen-Signature: `sha256=<hex>` sobre `${timestamp}.${nonce}.${rawBody}`
 */
export const WEBHOOK_SIGNATURE_HEADER = 'x-bramen-signature';
export const WEBHOOK_TIMESTAMP_HEADER = 'x-bramen-timestamp';
export const WEBHOOK_NONCE_HEADER = 'x-bramen-nonce';
export const WEBHOOK_DELIVERY_HEADER = 'x-bramen-delivery';
export const WEBHOOK_EVENT_HEADER = 'x-bramen-event';

export const DEFAULT_WEBHOOK_TOLERANCE_SECONDS = 300;

export function generateWebhookNonce(): string {
  return randomBytes(16).toString('hex');
}

export function computeWebhookSignature(params: {
  secret: string;
  timestamp: string;
  nonce: string;
  body: string;
}): string {
  const canonical = `${params.timestamp}.${params.nonce}.${params.body}`;
  return `sha256=${createHmac('sha256', params.secret).update(canonical, 'utf8').digest('hex')}`;
}

function safeCompare(a: string, b: string): boolean {
  const aBytes = Buffer.from(a, 'utf8');
  const bBytes = Buffer.from(b, 'utf8');
  if (aBytes.length !== bBytes.length) return false;
  return timingSafeEqual(aBytes, bBytes);
}

/**
 * Guarda de anti-replay por nonce (em memória). Um nonce/timestamp já visto
 * dentro da janela de tolerância é rejeitado; entradas expiram com a janela.
 */
export class WebhookReplayGuard {
  private readonly seen = new Map<string, number>();
  private readonly toleranceSeconds: number;

  constructor(toleranceSeconds = DEFAULT_WEBHOOK_TOLERANCE_SECONDS) {
    this.toleranceSeconds = toleranceSeconds;
  }

  checkAndRemember(nonce: string, timestamp: number, nowMs = Date.now()): boolean {
    const nowSeconds = Math.floor(nowMs / 1000);
    this.prune(nowSeconds);
    const key = `${timestamp}:${nonce}`;
    if (this.seen.has(key)) return false;
    this.seen.set(key, timestamp + this.toleranceSeconds);
    return true;
  }

  private prune(nowSeconds: number): void {
    for (const [key, expiresAt] of this.seen.entries()) {
      if (expiresAt < nowSeconds) this.seen.delete(key);
    }
  }
}

export interface VerifyWebhookParams {
  secret: string;
  timestamp: string | number | undefined;
  nonce: string | undefined;
  body: string;
  signature: string | undefined;
  toleranceSeconds?: number;
  nowMs?: number;
  replayGuard?: WebhookReplayGuard;
}

export interface VerifyWebhookResult {
  valid: boolean;
  reason?: string;
}

export function verifyWebhookSignature(params: VerifyWebhookParams): VerifyWebhookResult {
  const tolerance = params.toleranceSeconds ?? DEFAULT_WEBHOOK_TOLERANCE_SECONDS;
  const nowMs = params.nowMs ?? Date.now();
  const nowSeconds = Math.floor(nowMs / 1000);

  if (!params.secret) return { valid: false, reason: 'SECRET_MISSING' };
  if (params.timestamp === undefined || params.timestamp === null || params.timestamp === '') {
    return { valid: false, reason: 'TIMESTAMP_MISSING' };
  }
  const timestampNumber = Number(params.timestamp);
  if (!Number.isFinite(timestampNumber) || timestampNumber <= 0) {
    return { valid: false, reason: 'TIMESTAMP_INVALID' };
  }
  if (Math.abs(nowSeconds - timestampNumber) > tolerance) {
    return { valid: false, reason: 'TIMESTAMP_OUT_OF_WINDOW' };
  }
  if (!params.nonce || params.nonce.length < 8 || params.nonce.length > 128) {
    return { valid: false, reason: 'NONCE_INVALID' };
  }
  if (!params.signature) return { valid: false, reason: 'SIGNATURE_MISSING' };

  const expected = computeWebhookSignature({
    secret: params.secret,
    timestamp: String(params.timestamp),
    nonce: params.nonce,
    body: params.body,
  });
  if (!safeCompare(expected, params.signature)) {
    return { valid: false, reason: 'SIGNATURE_MISMATCH' };
  }
  if (params.replayGuard && !params.replayGuard.checkAndRemember(params.nonce, timestampNumber, nowMs)) {
    return { valid: false, reason: 'NONCE_REPLAYED' };
  }
  return { valid: true };
}
