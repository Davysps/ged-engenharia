import { CollaborationHub } from '../../src/modules/collaboration/collaborationHub';

describe('CollaborationHub (unit)', () => {
  it('publica eventos apenas para o contrato/documento alvo e mantém presença', () => {
    const hub = new CollaborationHub();
    const aEvents: Array<{ event: string; data: any }> = [];
    const bEvents: Array<{ event: string; data: any }> = [];
    const cEvents: Array<{ event: string; data: any }> = [];

    const unsubA = hub.subscribe({
      id: 'a',
      userId: 1,
      userName: 'Ana',
      contractId: 10,
      documentId: 100,
      connectedAt: '2026-01-01T00:00:00.000Z',
      send: (event, data) => aEvents.push({ event, data }),
      heartbeat: () => {},
      close: () => {},
    });
    const unsubB = hub.subscribe({
      id: 'b',
      userId: 2,
      userName: 'Beto',
      contractId: 10,
      documentId: 100,
      connectedAt: '2026-01-01T00:00:01.000Z',
      send: (event, data) => bEvents.push({ event, data }),
      heartbeat: () => {},
      close: () => {},
    });
    const unsubC = hub.subscribe({
      id: 'c',
      userId: 3,
      userName: 'Cris',
      contractId: 10,
      documentId: 200,
      connectedAt: '2026-01-01T00:00:02.000Z',
      send: (event, data) => cEvents.push({ event, data }),
      heartbeat: () => {},
      close: () => {},
    });

    expect(aEvents.some((e) => e.event === 'presence.updated')).toBe(true);
    expect(bEvents.some((e) => e.event === 'presence.updated')).toBe(true);
    expect(cEvents.some((e) => e.event === 'presence.updated')).toBe(true);

    const delivered = hub.publish({ contractId: 10, documentId: 100, event: 'comment.created', data: { comment: { id: 1 } } });
    expect(delivered).toBe(2);
    expect(aEvents.filter((e) => e.event === 'comment.created')).toHaveLength(1);
    expect(bEvents.filter((e) => e.event === 'comment.created')).toHaveLength(1);
    expect(cEvents.filter((e) => e.event === 'comment.created')).toHaveLength(0);

    const presence = hub.presence(10, 100);
    expect(presence.map((p) => p.userId).sort()).toEqual([1, 2]);
    expect(hub.presence(10, 200).map((p) => p.userId)).toEqual([3]);

    unsubA();
    const lastBPresence = [...bEvents].reverse().find((e) => e.event === 'presence.updated');
    expect(lastBPresence?.data.users.map((u: any) => u.userId)).toEqual([2]);

    unsubB();
    unsubC();
    expect(hub.connectionCount()).toBe(0);
  });

  it('remove cliente quebrado no publish/heartbeat e tolera erros no close', () => {
    const hub = new CollaborationHub();
    const errors: unknown[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => { errors.push(args[0]); });

    const bad = {
      id: 'bad',
      userId: 1,
      userName: 'Bad',
      contractId: 1,
      documentId: 1,
      connectedAt: '2026-01-01T00:00:00.000Z',
      send: vi.fn(() => { throw new Error('boom'); }),
      heartbeat: vi.fn(() => { throw new Error('hb'); }),
      close: vi.fn(() => { throw new Error('close'); }),
    };
    const goodEvents: any[] = [];
    const good = {
      id: 'good',
      userId: 2,
      userName: 'Good',
      contractId: 1,
      documentId: 1,
      connectedAt: '2026-01-01T00:00:01.000Z',
      send: vi.fn((event: string, data: unknown) => { goodEvents.push({ event, data }); }),
      heartbeat: vi.fn(),
      close: vi.fn(),
    };

    hub.subscribe(bad);
    hub.subscribe(good);
    // publish triggers send failure on bad; bad should be removed
    const delivered = hub.publish({ contractId: 1, documentId: 1, event: 'x', data: {} });
    expect(delivered).toBe(1);
    expect(goodEvents.some((e) => e.event === 'x')).toBe(true);

    // re-add bad to test heartbeat/closeAll
    hub.subscribe(bad);
    hub.heartbeatAll();
    expect(good.heartbeat).toHaveBeenCalled();
    expect(hub.connectionCount()).toBe(1); // bad removed by heartbeat failure

    hub.subscribe(bad);
    hub.closeAll();
    expect(hub.connectionCount()).toBe(0);
    expect(errors.length).toBeGreaterThan(0);
    spy.mockRestore();
  });
});
