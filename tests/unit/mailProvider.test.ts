import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  NoopMailProvider,
  ResendMailProvider,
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
    delete process.env.RESEND_API_KEY;
    delete process.env.RESEND_FROM_ADDRESS;
    delete process.env.RESEND_API_URL;
  });

  afterEach(() => {
    warnSpy.mockRestore();
    if (originalEnv.MAIL_PROVIDER === undefined) delete process.env.MAIL_PROVIDER;
    else process.env.MAIL_PROVIDER = originalEnv.MAIL_PROVIDER;
    if (originalEnv.SES_FROM_ADDRESS === undefined) delete process.env.SES_FROM_ADDRESS;
    else process.env.SES_FROM_ADDRESS = originalEnv.SES_FROM_ADDRESS;
    for (const key of ['RESEND_API_KEY', 'RESEND_FROM_ADDRESS', 'RESEND_API_URL'] as const) {
      if (originalEnv[key] === undefined) delete process.env[key];
      else process.env[key] = originalEnv[key];
    }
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
    process.env.MAIL_PROVIDER = 'sendgrid';
    const provider = getMailProvider();
    expect(provider).toBeInstanceOf(NoopMailProvider);
    expect(warnSpy.mock.calls.flat().join(' ')).toContain('MAIL_PROVIDER não configurado');
  });

  it('MAIL_PROVIDER=resend exige RESEND_API_KEY', () => {
    process.env.MAIL_PROVIDER = 'resend';
    expect(() => getMailProvider()).toThrow(/RESEND_API_KEY/);
  });

  it('MAIL_PROVIDER=resend instancia o provedor Resend e envia via HTTP', async () => {
    process.env.MAIL_PROVIDER = 'resend';
    process.env.RESEND_API_KEY = 're_test_key';
    process.env.RESEND_FROM_ADDRESS = 'nao-responda@bramen.test';
    process.env.RESEND_API_URL = 'https://resend.local/emails';

    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ id: 'msg_1' }), { status: 200 }));
    try {
      const provider = getMailProvider();
      expect(provider).toBeInstanceOf(ResendMailProvider);
      expect(provider.name).toBe('resend');

      await provider.send({
        to: 'cliente@exemplo.com',
        subject: 'Assunto',
        text: 'texto',
        html: '<p>texto</p>',
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0]!;
      expect(url).toBe('https://resend.local/emails');
      expect((init as RequestInit).method).toBe('POST');
      expect(JSON.parse(String((init as RequestInit).body))).toEqual({
        from: 'nao-responda@bramen.test',
        to: ['cliente@exemplo.com'],
        subject: 'Assunto',
        text: 'texto',
        html: '<p>texto</p>',
      });
    } finally {
      fetchMock.mockRestore();
    }
  });

  it('ResendMailProvider respeita from e reply_to white-label da organização', async () => {
    process.env.MAIL_PROVIDER = 'resend';
    process.env.RESEND_API_KEY = 're_test_key';
    process.env.RESEND_FROM_ADDRESS = 'nao-responda@bramen.test';
    process.env.RESEND_API_URL = 'https://resend.local/emails';

    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ id: 'msg_2' }), { status: 200 }));
    try {
      const provider = getMailProvider();
      await provider.send({
        to: 'cliente@exemplo.com',
        subject: 'Assunto',
        text: 'texto',
        html: '<p>texto</p>',
        from: 'Equipe Alfa <docs@alfa.com.br>',
        replyTo: 'resposta@alfa.com.br',
      });
      const [, init] = fetchMock.mock.calls[0]!;
      expect(JSON.parse(String((init as RequestInit).body))).toMatchObject({
        from: 'Equipe Alfa <docs@alfa.com.br>',
        reply_to: 'resposta@alfa.com.br',
      });
    } finally {
      fetchMock.mockRestore();
    }
  });

  it('ResendMailProvider propaga erro HTTP sem fingir envio', async () => {
    process.env.MAIL_PROVIDER = 'resend';
    process.env.RESEND_API_KEY = 're_test_key';
    process.env.RESEND_FROM_ADDRESS = 'nao-responda@bramen.test';
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('invalid key', { status: 401 }));
    try {
      const provider = getMailProvider();
      await expect(
        provider.send({ to: 'cliente@exemplo.com', subject: 'x', text: 'x', html: '<p>x</p>' })
      ).rejects.toThrow(/Resend respondeu 401/);
    } finally {
      fetchMock.mockRestore();
    }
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

  it('SesMailProvider usa from/replyTo white-label quando fornecidos', async () => {
    process.env.MAIL_PROVIDER = 'ses';
    process.env.SES_FROM_ADDRESS = 'nao-responda@bramen.test';
    const provider = getMailProvider() as SesMailProvider;
    const sendMock = vi.fn().mockResolvedValue({});
    (provider as unknown as { client: { send: typeof sendMock } }).client = { send: sendMock };

    await provider.send({
      to: 'cliente@exemplo.com',
      subject: 'Assunto',
      text: 'texto',
      html: '<p>texto</p>',
      from: 'Equipe Alfa <docs@alfa.com.br>',
      replyTo: 'resposta@alfa.com.br',
    });

    expect(sendMock).toHaveBeenCalledTimes(1);
    const command = sendMock.mock.calls[0]![0] as { input: Record<string, unknown> };
    expect(command.input.FromEmailAddress).toBe('Equipe Alfa <docs@alfa.com.br>');
    expect(command.input.ReplyToAddresses).toEqual(['resposta@alfa.com.br']);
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
