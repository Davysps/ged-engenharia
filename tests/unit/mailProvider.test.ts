import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  NoopMailProvider,
  SesMailProvider,
  generateInvitationToken,
  getMailProvider,
} from '../../src/lib/mail/mailProvider';

/**
 * Testes unitários do provedor de e-mail (DEC-015).
 *
 * O envio real depende de SES credenciado, então aqui garante-se o contrato:
 * noop nunca envia, configuração inválida falha explicitamente e o token do
 * convite tem entropia e hash corretos.
 */
describe('MailProvider (DEC-015)', () => {
  const originalEnv = { ...process.env };
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    delete process.env.MAIL_PROVIDER;
    delete process.env.SES_FROM_ADDRESS;
  });

  afterEach(() => {
    warnSpy.mockRestore();
    if (originalEnv.MAIL_PROVIDER === undefined) delete process.env.MAIL_PROVIDER;
    else process.env.MAIL_PROVIDER = originalEnv.MAIL_PROVIDER;
    if (originalEnv.SES_FROM_ADDRESS === undefined) delete process.env.SES_FROM_ADDRESS;
    else process.env.SES_FROM_ADDRESS = originalEnv.SES_FROM_ADDRESS;
  });

  it('sem MAIL_PROVIDER configurado usa noop e avisa no log', async () => {
    const provider = getMailProvider();

    expect(provider).toBeInstanceOf(NoopMailProvider);
    expect(provider.name).toBe('noop');

    await provider.send({
      to: 'cliente@exemplo.com',
      subject: 'Convite',
      text: 'texto',
      html: '<p>texto</p>',
    });

    expect(warnSpy).toHaveBeenCalled();
    const logged = warnSpy.mock.calls.flat().join(' ');
    expect(logged).toContain('cliente@exemplo.com');
    expect(logged).toContain('noop');
  });

  it('MAIL_PROVIDER=noop devolve o provedor noop sem exigir credenciais', () => {
    process.env.MAIL_PROVIDER = 'NOOP';
    expect(getMailProvider()).toBeInstanceOf(NoopMailProvider);
  });

  it('MAIL_PROVIDER desconhecido cai no noop (nunca finge enviar)', () => {
    process.env.MAIL_PROVIDER = 'resend';
    const provider = getMailProvider();
    expect(provider).toBeInstanceOf(NoopMailProvider);
    expect(warnSpy.mock.calls.flat().join(' ')).toContain('MAIL_PROVIDER não configurado');
  });

  it('MAIL_PROVIDER=ses exige SES_FROM_ADDRESS', () => {
    process.env.MAIL_PROVIDER = 'ses';
    expect(() => getMailProvider()).toThrow(/SES_FROM_ADDRESS/);
  });

  it('MAIL_PROVIDER=ses instancia o provedor SES real (SDK instalado)', () => {
    process.env.MAIL_PROVIDER = 'ses';
    process.env.SES_FROM_ADDRESS = 'nao-responda@bramen.test';

    const provider = getMailProvider();
    expect(provider).toBeInstanceOf(SesMailProvider);
    expect(provider.name).toBe('ses');
  });

  it('generateInvitationToken gera 32 bytes em base64url e hash SHA-256 ', () => {
    const first = generateInvitationToken();
    const second = generateInvitationToken();

    expect(first.token).not.toBe(second.token);
    expect(first.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(first.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(first.tokenHash).not.toBe(second.tokenHash);
  });
});
