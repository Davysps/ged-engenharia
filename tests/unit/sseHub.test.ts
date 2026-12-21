import { describe, expect, it, vi } from 'vitest';
import { createSseClientId, SseHub, type SseClient } from '../../src/modules/portal/sseHub';

function makeClient(id: string, contractIds: number[], overrides: Partial<SseClient> = {}): SseClient {
  return {
    id,
    userId: 1,
    organizationId: 1,
    contractIds: new Set(contractIds),
    send: vi.fn(),
    heartbeat: vi.fn(),
    close: vi.fn(),
    ...overrides,
  };
}

describe('SseHub (Fase 4.4)', () => {
  it('entrega eventos apenas às conexões autorizadas no contrato e inclui contractId no payload', () => {
    const hub = new SseHub();
    const clientA = makeClient('a', [10, 11]);
    const clientB = makeClient('b', [20]);

    const unsubscribeA = hub.subscribe(clientA);
    hub.subscribe(clientB);
    expect(hub.connectionCount()).toBe(2);
    expect(hub.getClient('a')).toBe(clientA);

    const delivered = hub.publishToContract(10, 'inbox.updated', { type: 'GRD_EMITTED' });
    expect(delivered).toBe(1);
    expect(clientA.send).toHaveBeenCalledWith('inbox.updated', {
      type: 'GRD_EMITTED',
      contractId: 10,
    });
    expect(clientB.send).not.toHaveBeenCalled();

    // Nenhuma conexão autorizada para o contrato.
    expect(hub.publishToContract(99, 'inbox.updated', { type: 'X' })).toBe(0);

    unsubscribeA();
    expect(hub.connectionCount()).toBe(1);
    expect(hub.getClient('a')).toBeUndefined();
    expect(hub.publishToContract(10, 'inbox.updated', { type: 'X' })).toBe(0);
  });

  it('remove conexão que falha no envio e tolera erro no close', () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const hub = new SseHub();
    const broken = makeClient('broken', [1], {
      send: vi.fn(() => {
        throw new Error('socket fechado');
      }),
      close: vi.fn(() => {
        throw new Error('já fechado');
      }),
    });
    const healthy = makeClient('healthy', [1]);
    hub.subscribe(broken);
    hub.subscribe(healthy);

    const delivered = hub.publishToContract(1, 'inbox.updated', { type: 'X' });
    expect(delivered).toBe(1);
    expect(broken.close).toHaveBeenCalledTimes(1);
    expect(hub.getClient('broken')).toBeUndefined();
    expect(hub.getClient('healthy')).toBe(healthy);
    consoleSpy.mockRestore();
  });

  it('heartbeatAll envia heartbeat e descarta conexões quebradas', () => {
    const hub = new SseHub();
    const ok = makeClient('ok', [1]);
    const broken = makeClient('broken', [1], {
      heartbeat: vi.fn(() => {
        throw new Error('pipe quebrado');
      }),
    });
    hub.subscribe(ok);
    hub.subscribe(broken);

    hub.heartbeatAll();
    expect(ok.heartbeat).toHaveBeenCalledTimes(1);
    expect(hub.getClient('broken')).toBeUndefined();
    expect(hub.connectionCount()).toBe(1);
  });

  it('closeAll fecha todas as conexões, tolera erros e limpa o hub', () => {
    const hub = new SseHub();
    const ok = makeClient('ok', [1]);
    const broken = makeClient('broken', [1], {
      close: vi.fn(() => {
        throw new Error('já encerrado');
      }),
    });
    hub.subscribe(ok);
    hub.subscribe(broken);

    hub.closeAll();
    expect(ok.close).toHaveBeenCalledTimes(1);
    expect(broken.close).toHaveBeenCalledTimes(1);
    expect(hub.connectionCount()).toBe(0);
  });

  it('gera identificadores opacos de conexão', () => {
    const first = createSseClientId();
    const second = createSseClientId();
    expect(first).toMatch(/^sse_[a-f0-9]{24}$/);
    expect(first).not.toBe(second);
  });
});
