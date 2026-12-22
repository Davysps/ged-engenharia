import { afterEach, describe, expect, it, vi } from 'vitest';
import { adminPrisma } from '../../src/lib/db/adminPool';
import { EmailOutboxService } from '../../src/services/emailOutbox.service';

describe('EmailOutboxService — casos de borda (Fase 4.4)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('rejeita assunto/template vazios e destinatário inválido', async () => {
    await expect(
      EmailOutboxService.enqueue({
        to: 'dest@exemplo.com',
        subject: '   ',
        text: 'x',
        html: '<p>x</p>',
        template: 'tpl',
      })
    ).rejects.toThrow(/obrigatórios/);

    await expect(
      EmailOutboxService.enqueue({
        to: 'dest@exemplo.com',
        subject: 'Assunto',
        text: 'x',
        html: '<p>x</p>',
        template: '  ',
      })
    ).rejects.toThrow(/obrigatórios/);

    await expect(
      EmailOutboxService.enqueue({
        to: 'sem-arroba',
        subject: 'Assunto',
        text: 'x',
        html: '<p>x</p>',
        template: 'tpl',
      })
    ).rejects.toThrow(/inválido/);
  });

  it('ignora candidato cujo claim atômico perdeu a corrida (count 0)', async () => {
    const now = new Date('2026-12-21T12:00:00.000Z');
    vi.spyOn(adminPrisma.emailOutbox, 'findMany').mockResolvedValueOnce([
      { id: 900001 },
    ] as never);
    const updateManySpy = vi
      .spyOn(adminPrisma.emailOutbox, 'updateMany')
      .mockResolvedValueOnce({ count: 0 } as never);
    const findUniqueSpy = vi.spyOn(adminPrisma.emailOutbox, 'findUnique');

    const result = await EmailOutboxService.processPending({
      limit: 1,
      now,
      provider: { name: 'fake', send: vi.fn() },
    });

    expect(result).toEqual({
      candidates: 1,
      processed: 0,
      sent: 0,
      retried: 0,
      deadLettered: 0,
    });
    expect(updateManySpy).toHaveBeenCalledWith({
      where: { id: 900001, status: 'PENDENTE' },
      data: { status: 'ENVIANDO' },
    });
    expect(findUniqueSpy).not.toHaveBeenCalled();
  });

  it('ignora candidato removido entre o claim e a leitura do registro', async () => {
    const now = new Date('2026-12-21T12:00:00.000Z');
    vi.spyOn(adminPrisma.emailOutbox, 'findMany').mockResolvedValueOnce([
      { id: 900002 },
    ] as never);
    vi.spyOn(adminPrisma.emailOutbox, 'updateMany').mockResolvedValueOnce({ count: 1 } as never);
    vi.spyOn(adminPrisma.emailOutbox, 'findUnique').mockResolvedValueOnce(null);

    const result = await EmailOutboxService.processPending({
      limit: 1,
      now,
      provider: { name: 'fake', send: vi.fn() },
    });

    expect(result.processed).toBe(0);
    expect(result.sent).toBe(0);
  });

  it('envia com remetente white-label da organização e faz cache por lote', async () => {
    const now = new Date('2026-12-21T12:00:00.000Z');
    vi.spyOn(adminPrisma.emailOutbox, 'findMany').mockResolvedValueOnce([
      { id: 900010 },
      { id: 900011 },
    ] as never);
    vi.spyOn(adminPrisma.emailOutbox, 'updateMany').mockResolvedValue({ count: 1 } as never);
    const emailBase = {
      toEmail: 'dest@exemplo.com',
      subject: 'Assunto',
      textBody: 'texto',
      htmlBody: '<p>texto</p>',
      attempts: 0,
      maxAttempts: 5,
      organizationId: 5,
      status: 'PENDENTE',
    };
    vi.spyOn(adminPrisma.emailOutbox, 'findUnique')
      .mockResolvedValueOnce({ id: 900010, ...emailBase } as never)
      .mockResolvedValueOnce({ id: 900011, ...emailBase } as never);
    const orgSpy = vi
      .spyOn(adminPrisma.organization, 'findUnique')
      .mockResolvedValue({
        nome: 'Org Exemplo',
        branding: {
          senderName: 'Equipe Docs',
          senderEmail: 'docs@org.com',
          replyTo: 'reply@org.com',
        },
      } as never);
    const updateSpy = vi.spyOn(adminPrisma.emailOutbox, 'update').mockResolvedValue({} as never);
    const send = vi.fn().mockResolvedValue(undefined);

    const result = await EmailOutboxService.processPending({
      limit: 2,
      now,
      provider: { name: 'fake', send },
    });

    expect(result).toEqual({
      candidates: 2,
      processed: 2,
      sent: 2,
      retried: 0,
      deadLettered: 0,
    });
    expect(orgSpy).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        from: 'Equipe Docs <docs@org.com>',
        replyTo: 'reply@org.com',
      })
    );
    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'ENVIADO', provider: 'fake' }),
      })
    );
  });

  it('usa fallback sem remetente quando a organização não existe ou não tem branding', async () => {
    const now = new Date('2026-12-21T12:00:00.000Z');
    vi.spyOn(adminPrisma.emailOutbox, 'findMany').mockResolvedValueOnce([{ id: 900012 }] as never);
    vi.spyOn(adminPrisma.emailOutbox, 'updateMany').mockResolvedValueOnce({ count: 1 } as never);
    vi.spyOn(adminPrisma.emailOutbox, 'findUnique').mockResolvedValueOnce({
      id: 900012,
      toEmail: 'dest@exemplo.com',
      subject: 'Assunto',
      textBody: 'texto',
      htmlBody: '<p>texto</p>',
      attempts: 0,
      maxAttempts: 5,
      organizationId: 99,
      status: 'PENDENTE',
    } as never);
    vi.spyOn(adminPrisma.organization, 'findUnique').mockResolvedValueOnce(null);
    vi.spyOn(adminPrisma.emailOutbox, 'update').mockResolvedValue({} as never);
    const send = vi.fn().mockResolvedValue(undefined);

    const result = await EmailOutboxService.processPending({
      limit: 1,
      now,
      provider: { name: 'fake', send },
    });

    expect(result.sent).toBe(1);
    const message = send.mock.calls[0]![0] as Record<string, unknown>;
    expect(message.from).toBeUndefined();
    expect(message.replyTo).toBeUndefined();
  });

  it('faz retry com backoff e dead-letter após maxAttempts', async () => {
    const now = new Date('2026-12-21T12:00:00.000Z');
    vi.spyOn(adminPrisma.emailOutbox, 'findMany').mockResolvedValueOnce([
      { id: 900013 },
      { id: 900014 },
    ] as never);
    vi.spyOn(adminPrisma.emailOutbox, 'updateMany').mockResolvedValue({ count: 1 } as never);
    vi.spyOn(adminPrisma.emailOutbox, 'findUnique')
      .mockResolvedValueOnce({
        id: 900013,
        toEmail: 'dest@exemplo.com',
        subject: 'Assunto',
        textBody: 'texto',
        htmlBody: '<p>texto</p>',
        attempts: 0,
        maxAttempts: 2,
        organizationId: null,
        status: 'PENDENTE',
      } as never)
      .mockResolvedValueOnce({
        id: 900014,
        toEmail: 'dest@exemplo.com',
        subject: 'Assunto',
        textBody: 'texto',
        htmlBody: '<p>texto</p>',
        attempts: 1,
        maxAttempts: 2,
        organizationId: null,
        status: 'PENDENTE',
      } as never);
    const updateSpy = vi.spyOn(adminPrisma.emailOutbox, 'update').mockResolvedValue({} as never);
    const send = vi.fn().mockRejectedValue(new Error('provedor fora'));

    const result = await EmailOutboxService.processPending({
      limit: 2,
      now,
      provider: { name: 'fake', send },
    });

    expect(result).toEqual({
      candidates: 2,
      processed: 2,
      sent: 0,
      retried: 1,
      deadLettered: 1,
    });
    expect(updateSpy).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: { id: 900013 },
        data: expect.objectContaining({
          status: 'PENDENTE',
          attempts: 1,
          lastError: 'provedor fora',
        }),
      })
    );
    const retryData = (updateSpy.mock.calls[0]![0] as any).data;
    expect(retryData.nextAttemptAt.getTime()).toBeGreaterThan(now.getTime());
    expect(updateSpy).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: { id: 900014 },
        data: expect.objectContaining({
          status: 'FALHA',
          attempts: 2,
          lastError: 'provedor fora',
        }),
      })
    );
  });

  it('trata falha de inicialização do provedor como erro de envio', async () => {
    const originalProvider = process.env.MAIL_PROVIDER;
    const originalFrom = process.env.SES_FROM_ADDRESS;
    process.env.MAIL_PROVIDER = 'ses';
    delete process.env.SES_FROM_ADDRESS;
    try {
      const now = new Date('2026-12-21T12:00:00.000Z');
      vi.spyOn(adminPrisma.emailOutbox, 'findMany').mockResolvedValueOnce([{ id: 900015 }] as never);
      vi.spyOn(adminPrisma.emailOutbox, 'updateMany').mockResolvedValueOnce({ count: 1 } as never);
      vi.spyOn(adminPrisma.emailOutbox, 'findUnique').mockResolvedValueOnce({
        id: 900015,
        toEmail: 'dest@exemplo.com',
        subject: 'Assunto',
        textBody: 'texto',
        htmlBody: '<p>texto</p>',
        attempts: 0,
        maxAttempts: 1,
        organizationId: null,
        status: 'PENDENTE',
      } as never);
      const updateSpy = vi.spyOn(adminPrisma.emailOutbox, 'update').mockResolvedValue({} as never);

      const result = await EmailOutboxService.processPending({ limit: 1, now });

      expect(result.deadLettered).toBe(1);
      expect(result.sent).toBe(0);
      expect(updateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: 'FALHA',
            lastError: expect.stringMatching(/SES_FROM_ADDRESS/),
          }),
        })
      );
    } finally {
      if (originalProvider === undefined) delete process.env.MAIL_PROVIDER;
      else process.env.MAIL_PROVIDER = originalProvider;
      if (originalFrom === undefined) delete process.env.SES_FROM_ADDRESS;
      else process.env.SES_FROM_ADDRESS = originalFrom;
    }
  });
});
