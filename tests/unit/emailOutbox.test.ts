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
});
