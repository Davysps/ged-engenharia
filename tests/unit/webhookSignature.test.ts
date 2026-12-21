import { describe, expect, it } from 'vitest';
import {
  computeWebhookSignature,
  generateWebhookNonce,
  verifyWebhookSignature,
  WebhookReplayGuard,
} from '../../src/lib/webhookSignature';
import { isPrivateHostname, validateWebhookUrl } from '../../src/lib/webhookUrl';
import { computeEmailBackoffMs } from '../../src/services/emailOutbox.service';
import { computeWebhookBackoffMs } from '../../src/modules/webhooks/webhook.service';

describe('Webhook signature / anti-replay (Fase 4.4)', () => {
  const secret = 'segredo-super-secreto-de-webhook';
  const nowMs = 1_800_000_000_000;
  const timestamp = String(Math.floor(nowMs / 1000));
  const nonce = generateWebhookNonce();
  const body = JSON.stringify({ id: 'delivery-1', event: 'grd.emitted', data: { ok: true } });

  it('gera assinatura HMAC-SHA256 determinística sobre timestamp.nonce.body', () => {
    const first = computeWebhookSignature({ secret, timestamp, nonce, body });
    const second = computeWebhookSignature({ secret, timestamp, nonce, body });
    expect(first).toBe(second);
    expect(first).toMatch(/^sha256=[a-f0-9]{64}$/);
  });

  it('valida assinatura correta dentro da janela de tolerância', () => {
    const signature = computeWebhookSignature({ secret, timestamp, nonce, body });
    const result = verifyWebhookSignature({
      secret,
      timestamp,
      nonce,
      body,
      signature,
      nowMs,
    });
    expect(result).toEqual({ valid: true });
  });

  it('rejeita corpo adulterado (SIGNATURE_MISMATCH)', () => {
    const signature = computeWebhookSignature({ secret, timestamp, nonce, body });
    const result = verifyWebhookSignature({
      secret,
      timestamp,
      nonce,
      body: body.replace('true', 'false'),
      signature,
      nowMs,
    });
    expect(result).toEqual({ valid: false, reason: 'SIGNATURE_MISMATCH' });
  });

  it('rejeita segredo diferente', () => {
    const signature = computeWebhookSignature({ secret, timestamp, nonce, body });
    const result = verifyWebhookSignature({
      secret: 'outro-segredo',
      timestamp,
      nonce,
      body,
      signature,
      nowMs,
    });
    expect(result).toEqual({ valid: false, reason: 'SIGNATURE_MISMATCH' });
  });

  it('rejeita timestamp fora da janela de tolerância (anti-replay temporal)', () => {
    const oldTimestamp = String(Math.floor(nowMs / 1000) - 301);
    const signature = computeWebhookSignature({
      secret,
      timestamp: oldTimestamp,
      nonce,
      body,
    });
    const result = verifyWebhookSignature({
      secret,
      timestamp: oldTimestamp,
      nonce,
      body,
      signature,
      nowMs,
    });
    expect(result).toEqual({ valid: false, reason: 'TIMESTAMP_OUT_OF_WINDOW' });
  });

  it('rejeita replay do mesmo nonce com assinatura válida (NONCE_REPLAYED)', () => {
    const guard = new WebhookReplayGuard(300);
    const signature = computeWebhookSignature({ secret, timestamp, nonce, body });
    const first = verifyWebhookSignature({
      secret,
      timestamp,
      nonce,
      body,
      signature,
      nowMs,
      replayGuard: guard,
    });
    const second = verifyWebhookSignature({
      secret,
      timestamp,
      nonce,
      body,
      signature,
      nowMs: nowMs + 1000,
      replayGuard: guard,
    });
    expect(first.valid).toBe(true);
    expect(second).toEqual({ valid: false, reason: 'NONCE_REPLAYED' });
  });

  it('rejeita headers obrigatórios ausentes', () => {
    expect(
      verifyWebhookSignature({ secret, timestamp: undefined, nonce, body, signature: 'x' }).reason
    ).toBe('TIMESTAMP_MISSING');
    expect(
      verifyWebhookSignature({ secret, timestamp, nonce: undefined, body, signature: 'x', nowMs }).reason
    ).toBe('NONCE_INVALID');
    expect(
      verifyWebhookSignature({ secret, timestamp, nonce, body, signature: undefined, nowMs }).reason
    ).toBe('SIGNATURE_MISSING');
    expect(
      verifyWebhookSignature({ secret: '', timestamp, nonce, body, signature: 'x', nowMs }).reason
    ).toBe('SECRET_MISSING');
  });

  it('backoff exponencial de retry cresce com tentativas e tem teto', () => {
    expect(computeEmailBackoffMs(1, 1000)).toBe(1000);
    expect(computeEmailBackoffMs(2, 1000)).toBe(2000);
    expect(computeEmailBackoffMs(3, 1000)).toBe(4000);
    expect(computeEmailBackoffMs(20, 1000)).toBe(24 * 60 * 60 * 1000);

    expect(computeWebhookBackoffMs(1, 1000)).toBe(1000);
    expect(computeWebhookBackoffMs(3, 1000)).toBe(4000);
    expect(computeWebhookBackoffMs(30, 1000)).toBe(6 * 60 * 60 * 1000);
  });
});

describe('Validação de URL de webhook / proteção SSRF (Fase 4.4)', () => {
  it('identifica hosts privados/locais', () => {
    expect(isPrivateHostname('localhost')).toBe(true);
    expect(isPrivateHostname('127.0.0.1')).toBe(true);
    expect(isPrivateHostname('10.0.0.5')).toBe(true);
    expect(isPrivateHostname('172.16.0.10')).toBe(true);
    expect(isPrivateHostname('192.168.1.20')).toBe(true);
    expect(isPrivateHostname('169.254.169.254')).toBe(true);
    expect(isPrivateHostname('[::1]')).toBe(true);
    expect(isPrivateHostname('::ffff:127.0.0.1')).toBe(true);
    expect(isPrivateHostname('api.exemplo.com')).toBe(false);
    expect(isPrivateHostname('8.8.8.8')).toBe(false);
  });

  it('bloqueia rede privada em produção e permite quando explicitamente liberado', () => {
    expect(validateWebhookUrl('http://localhost:9999/hook', { allowPrivateNetworks: false }).valid).toBe(
      false
    );
    expect(validateWebhookUrl('http://10.1.2.3/hook', { allowPrivateNetworks: false }).valid).toBe(
      false
    );
    expect(validateWebhookUrl('https://api.exemplo.com/hook', { allowPrivateNetworks: false }).valid).toBe(
      true
    );
    expect(validateWebhookUrl('http://localhost:9999/hook', { allowPrivateNetworks: true }).valid).toBe(
      true
    );
  });

  it('rejeita protocolos não HTTP(S), credenciais embutidas e URLs inválidas', () => {
    expect(validateWebhookUrl('ftp://exemplo.com/hook').valid).toBe(false);
    expect(validateWebhookUrl('https://user:pass@exemplo.com/hook').valid).toBe(false);
    expect(validateWebhookUrl('nao-e-url').valid).toBe(false);
  });
});
