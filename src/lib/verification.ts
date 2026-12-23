import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

/**
 * Fase 6.2 — QR de verificação de revisão vigente (DEC-035).
 *
 * Token auto-contido assinado com HMAC-SHA256 (base64url payload + assinatura).
 * O payload identifica contrato/documento/revisão e permite que a rota pública
 * valide a autenticidade sem sessão; a rota pública consulta apenas metadados
 * de verificação e nunca expõe OCR, comentários, carimbos ou caminhos S3.
 */

export interface VerificationTokenPayload {
  version: 1;
  documentId: number;
  revisionId: number;
  contractId: number;
  issuedAt: Date;
  expiresAt: Date | null;
}

export interface CreateVerificationTokenInput {
  documentId: number;
  revisionId: number;
  contractId: number;
  now?: Date;
  ttlDays?: number | null;
}

export type VerificationErrorCode = 'VERIFICATION_INVALID' | 'VERIFICATION_EXPIRED';

export class VerificationTokenError extends Error {
  readonly code: VerificationErrorCode;
  constructor(code: VerificationErrorCode, message: string) {
    super(message);
    this.name = 'VerificationTokenError';
    this.code = code;
  }
}

const TOKEN_MAX_LENGTH = 2048;
const BASE64URL = /^[A-Za-z0-9_-]+$/;
const MAX_TTL_DAYS = 3650;

const payloadSchema = z
  .object({
    v: z.literal(1),
    d: z.number().int().positive(),
    r: z.number().int().positive(),
    c: z.number().int().positive(),
    iat: z.number().int().nonnegative(),
    exp: z.number().int().positive().optional(),
  })
  .strict();

function resolveSecret(): string {
  const secret = process.env.VERIFICATION_SECRET || process.env.JWT_SECRET;
  if (!secret || secret.trim().length === 0) {
    throw new Error('VERIFICATION_SECRET ou JWT_SECRET ausente para assinar verificações.');
  }
  return secret;
}

function encodeBase64Url(value: Buffer | string): string {
  return Buffer.from(value)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function decodeBase64Url(value: string): Buffer | null {
  if (!BASE64URL.test(value)) return null;
  try {
    const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    return Buffer.from(padded, 'base64');
  } catch {
    return null;
  }
}

function sign(payloadPart: string, secret: string): string {
  return encodeBase64Url(createHmac('sha256', secret).update(payloadPart).digest());
}

/**
 * TTL opcional em dias. Ausente, vazio ou 0 significa token sem expiração
 * (adequado para QR impresso em prancha). Valores inválidos caem em `null`.
 */
export function resolveVerificationTtlDays(
  raw: string | undefined = process.env.VERIFICATION_TTL_DAYS
): number | null {
  if (raw === undefined) return null;
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed)) return null;
  if (parsed <= 0) return null;
  return Math.min(parsed, MAX_TTL_DAYS);
}

export function createVerificationToken(
  input: CreateVerificationTokenInput
): { token: string; issuedAt: Date; expiresAt: Date | null } {
  const now = input.now ?? new Date();
  const issuedAt = new Date(Math.floor(now.getTime() / 1000) * 1000);
  const ttlDays = input.ttlDays === undefined ? resolveVerificationTtlDays() : input.ttlDays;
  const expiresAt =
    ttlDays && ttlDays > 0
      ? new Date(issuedAt.getTime() + ttlDays * 24 * 60 * 60 * 1000)
      : null;

  const payload: Record<string, number> = {
    v: 1,
    d: input.documentId,
    r: input.revisionId,
    c: input.contractId,
    iat: Math.floor(issuedAt.getTime() / 1000),
  };
  if (expiresAt) {
    payload.exp = Math.floor(expiresAt.getTime() / 1000);
  }

  const payloadPart = encodeBase64Url(JSON.stringify(payload));
  const signature = sign(payloadPart, resolveSecret());
  return { token: `${payloadPart}.${signature}`, issuedAt, expiresAt };
}

export function verifyVerificationToken(
  token: string,
  now: Date = new Date()
): VerificationTokenPayload {
  if (typeof token !== 'string' || token.length === 0 || token.length > TOKEN_MAX_LENGTH) {
    throw new VerificationTokenError('VERIFICATION_INVALID', 'Token de verificação inválido.');
  }
  const parts = token.split('.');
  if (parts.length !== 2) {
    throw new VerificationTokenError('VERIFICATION_INVALID', 'Token de verificação inválido.');
  }
  const [payloadPart, signaturePart] = parts;
  if (!payloadPart || !signaturePart) {
    throw new VerificationTokenError('VERIFICATION_INVALID', 'Token de verificação inválido.');
  }

  const expectedSignature = sign(payloadPart, resolveSecret());
  const expectedBytes = Buffer.from(expectedSignature, 'utf8');
  const providedBytes = Buffer.from(signaturePart, 'utf8');
  if (
    expectedBytes.length !== providedBytes.length ||
    !timingSafeEqual(expectedBytes, providedBytes)
  ) {
    throw new VerificationTokenError('VERIFICATION_INVALID', 'Token de verificação inválido.');
  }

  const payloadBytes = decodeBase64Url(payloadPart);
  if (!payloadBytes) {
    throw new VerificationTokenError('VERIFICATION_INVALID', 'Token de verificação inválido.');
  }

  let rawPayload: unknown;
  try {
    rawPayload = JSON.parse(payloadBytes.toString('utf8'));
  } catch {
    throw new VerificationTokenError('VERIFICATION_INVALID', 'Token de verificação inválido.');
  }

  const parsed = payloadSchema.safeParse(rawPayload);
  if (!parsed.success) {
    throw new VerificationTokenError('VERIFICATION_INVALID', 'Token de verificação inválido.');
  }

  const data = parsed.data;
  const issuedAt = new Date(data.iat * 1000);
  const expiresAt = data.exp !== undefined ? new Date(data.exp * 1000) : null;

  if (expiresAt && expiresAt.getTime() <= now.getTime()) {
    throw new VerificationTokenError('VERIFICATION_EXPIRED', 'Token de verificação expirado.');
  }

  return {
    version: 1,
    documentId: data.d,
    revisionId: data.r,
    contractId: data.c,
    issuedAt,
    expiresAt,
  };
}

export function buildVerificationUrl(
  token: string,
  appUrl: string = process.env.APP_URL ?? 'http://localhost:5173'
): string {
  return `${appUrl.replace(/\/+$/, '')}/verificar/${encodeURIComponent(token)}`;
}
