import { afterEach, describe, expect, it } from 'vitest';
import { createHmac } from 'node:crypto';
import {
  VerificationTokenError,
  buildVerificationUrl,
  createVerificationToken,
  resolveVerificationTtlDays,
  verifyVerificationToken,
} from '../../src/lib/verification';

const originalVerificationSecret = process.env.VERIFICATION_SECRET;
const originalJwtSecret = process.env.JWT_SECRET;
const originalTtl = process.env.VERIFICATION_TTL_DAYS;

function restoreEnv() {
  if (originalVerificationSecret === undefined) delete process.env.VERIFICATION_SECRET;
  else process.env.VERIFICATION_SECRET = originalVerificationSecret;
  if (originalJwtSecret === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = originalJwtSecret;
  if (originalTtl === undefined) delete process.env.VERIFICATION_TTL_DAYS;
  else process.env.VERIFICATION_TTL_DAYS = originalTtl;
}

describe('Verification lib (Fase 6.2)', () => {
  afterEach(() => {
    restoreEnv();
  });

  it('gera e verifica token HMAC sem expiração por padrão', () => {
    delete process.env.VERIFICATION_TTL_DAYS;
    process.env.VERIFICATION_SECRET = 'segredo-verificacao-teste';
    const now = new Date('2026-12-22T12:00:00.000Z');
    const created = createVerificationToken({
      contractId: 3,
      documentId: 10,
      revisionId: 20,
      now,
    });
    expect(created.expiresAt).toBeNull();
    expect(created.issuedAt.toISOString()).toBe('2026-12-22T12:00:00.000Z');
    expect(created.token).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);

    const verified = verifyVerificationToken(created.token, now);
    expect(verified).toEqual({
      version: 1,
      contractId: 3,
      documentId: 10,
      revisionId: 20,
      issuedAt: new Date('2026-12-22T12:00:00.000Z'),
      expiresAt: null,
    });
  });

  it('respeita TTL configurado e rejeita token expirado', () => {
    process.env.VERIFICATION_SECRET = 'segredo-verificacao-teste';
    const now = new Date('2026-12-22T12:00:00.000Z');
    const created = createVerificationToken({
      contractId: 1,
      documentId: 2,
      revisionId: 3,
      now,
      ttlDays: 5,
    });
    expect(created.expiresAt?.toISOString()).toBe('2026-12-27T12:00:00.000Z');

    const stillValid = verifyVerificationToken(
      created.token,
      new Date('2026-12-27T11:59:59.000Z')
    );
    expect(stillValid.expiresAt?.toISOString()).toBe('2026-12-27T12:00:00.000Z');

    try {
      verifyVerificationToken(created.token, new Date('2026-12-27T12:00:00.000Z'));
      throw new Error('deveria expirar');
    } catch (error) {
      expect(error).toBeInstanceOf(VerificationTokenError);
      expect((error as VerificationTokenError).code).toBe('VERIFICATION_EXPIRED');
    }
  });

  it('rejeita token adulterado, malformado ou com assinatura inválida', () => {
    process.env.VERIFICATION_SECRET = 'segredo-verificacao-teste';
    const { token } = createVerificationToken({
      contractId: 1,
      documentId: 2,
      revisionId: 3,
    });
    const [payloadPart, signaturePart] = token.split('.');
    const tamperedPayload = `${payloadPart.slice(0, -1)}${payloadPart.endsWith('A') ? 'B' : 'A'}.${signaturePart}`;
    const tamperedSignature = `${payloadPart}.${signaturePart.slice(0, -1)}${signaturePart.endsWith('A') ? 'B' : 'A'}`;

    const invalidTokens = [
      '',
      'abc',
      'a.b.c',
      '.sig',
      'payload.',
      tamperedPayload,
      tamperedSignature,
      `${'a'.repeat(2049)}.sig`,
    ];
    for (const invalid of invalidTokens) {
      expect(() => verifyVerificationToken(invalid)).toThrow(VerificationTokenError);
      try {
        verifyVerificationToken(invalid);
      } catch (error) {
        expect((error as VerificationTokenError).code).toBe('VERIFICATION_INVALID');
      }
    }
  });

  it('rejeita payload com schema inválido ou assinado com outro segredo', () => {
    process.env.VERIFICATION_SECRET = 'segredo-a';
    const { token } = createVerificationToken({
      contractId: 1,
      documentId: 2,
      revisionId: 3,
    });
    process.env.VERIFICATION_SECRET = 'segredo-b';
    expect(() => verifyVerificationToken(token)).toThrow(VerificationTokenError);

    process.env.VERIFICATION_SECRET = 'segredo-a';
    const malformedPayload = Buffer.from(JSON.stringify({ v: 2, d: 1, r: 2, c: 3, iat: 1 })).toString(
      'base64url'
    );
    const signature = createHmac('sha256', 'segredo-a')
      .update(malformedPayload)
      .digest('base64url');
    expect(() => verifyVerificationToken(`${malformedPayload}.${signature}`)).toThrow(
      VerificationTokenError
    );

    const nonJson = Buffer.from('nao-json').toString('base64url');
    const nonJsonSig = createHmac('sha256', 'segredo-a')
      .update(nonJson)
      .digest('base64url');
    expect(() => verifyVerificationToken(`${nonJson}.${nonJsonSig}`)).toThrow(
      VerificationTokenError
    );
  });

  it('faz fallback para JWT_SECRET e falha quando não há segredo', () => {
    delete process.env.VERIFICATION_SECRET;
    process.env.JWT_SECRET = 'jwt-segredo-fallback';
    const { token } = createVerificationToken({ contractId: 1, documentId: 2, revisionId: 3 });
    expect(verifyVerificationToken(token).documentId).toBe(2);

    delete process.env.JWT_SECRET;
    expect(() =>
      createVerificationToken({ contractId: 1, documentId: 2, revisionId: 3 })
    ).toThrow(/ausente/);
  });

  it('resolveVerificationTtlDays trata ausente, zero, inválido e limite máximo', () => {
    expect(resolveVerificationTtlDays(undefined)).toBeNull();
    expect(resolveVerificationTtlDays('')).toBeNull();
    expect(resolveVerificationTtlDays('0')).toBeNull();
    expect(resolveVerificationTtlDays('-5')).toBeNull();
    expect(resolveVerificationTtlDays('abc')).toBeNull();
    expect(resolveVerificationTtlDays('1.5')).toBeNull();
    expect(resolveVerificationTtlDays('30')).toBe(30);
    expect(resolveVerificationTtlDays('999999')).toBe(3650);
  });

  it('monta URL pública de verificação', () => {
    expect(buildVerificationUrl('abc.def', 'https://docs.exemplo.com/')).toBe(
      'https://docs.exemplo.com/verificar/abc.def'
    );
    expect(buildVerificationUrl('a/b', 'http://localhost:5173')).toBe(
      'http://localhost:5173/verificar/a%2Fb'
    );
  });
});
