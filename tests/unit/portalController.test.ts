import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';

const bootstrapMock = vi.hoisted(() => ({
  resolveApprovalClientScope: vi.fn(),
}));

vi.mock('../../src/lib/db/adminBootstrap', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/lib/db/adminBootstrap')>();
  return {
    ...actual,
    resolveApprovalClientScope: bootstrapMock.resolveApprovalClientScope,
  };
});

import {
  acknowledgePortalGrd,
  decidePortalApproval,
  getPortalDocument,
  listPortalContracts,
  listPortalInbox,
  streamPortalEvents,
} from '../../src/modules/portal/portal.controller';
import { PortalService } from '../../src/modules/portal/portal.service';

interface FakeResponse {
  statusCode: number;
  body: unknown;
  headersSent: boolean;
  headers: Record<string, string>;
  ended: boolean;
  status: (code: number) => FakeResponse;
  json: (payload: unknown) => FakeResponse;
  send: (payload?: unknown) => FakeResponse;
  setHeader: (name: string, value: string) => void;
  flushHeaders: () => void;
  write: (chunk: string) => void;
  end: () => void;
  on: () => void;
}

function makeRes(headersSent = false): FakeResponse {
  const res: FakeResponse = {
    statusCode: 0,
    body: undefined,
    headersSent,
    headers: {},
    ended: false,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(payload: unknown) {
      res.body = payload;
      return res;
    },
    send(payload?: unknown) {
      res.body = payload;
      return res;
    },
    setHeader(name: string, value: string) {
      res.headers[name] = value;
    },
    flushHeaders() {},
    write() {},
    end() {
      res.ended = true;
    },
    on() {},
  };
  return res;
}

function makeReq(overrides: Record<string, unknown> = {}): Request {
  return {
    params: {},
    query: {},
    body: {},
    userId: 5,
    ip: '127.0.0.1',
    on: vi.fn(),
    ...overrides,
  } as unknown as Request;
}

const run = (handler: (req: any, res: any) => Promise<void>, req: Request, res: FakeResponse) =>
  handler(req, res as unknown as Response);

describe('PortalController — autenticação e erros inesperados (Fase 4.4)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('retorna 401 quando não há userId em todas as rotas do portal', async () => {
    const handlers = [
      listPortalContracts,
      listPortalInbox,
      getPortalDocument,
      decidePortalApproval,
      acknowledgePortalGrd,
      streamPortalEvents,
    ];
    for (const handler of handlers) {
      const res = makeRes();
      await run(handler, makeReq({ userId: undefined }), res);
      expect(res.statusCode).toBe(401);
    }
  });

  it('retorna 400 para identificadores inválidos', async () => {
    const docRes = makeRes();
    await run(getPortalDocument, makeReq({ params: { documentId: 'x' } }), docRes);
    expect(docRes.statusCode).toBe(400);

    const approvalRes = makeRes();
    await run(decidePortalApproval, makeReq({ params: { id: '-1' } }), approvalRes);
    expect(approvalRes.statusCode).toBe(400);

    const grdRes = makeRes();
    await run(acknowledgePortalGrd, makeReq({ params: { recipientId: '0' } }), grdRes);
    expect(grdRes.statusCode).toBe(400);
  });

  it('retorna 400 quando payload de ciência de GRD é inválido', async () => {
    const res = makeRes();
    await run(
      acknowledgePortalGrd,
      makeReq({ params: { recipientId: '10' }, body: { nome: 'X' } }),
      res
    );
    expect(res.statusCode).toBe(400);
    expect(String((res.body as { error: string }).error)).toContain('pelo menos 2 caracteres');
  });

  it('traduz erros inesperados em 500 sem derrubar a API', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    vi.spyOn(PortalService, 'isClientUser').mockRejectedValueOnce(new Error('db down'));
    const contractsRes = makeRes();
    await run(listPortalContracts, makeReq(), contractsRes);
    expect(contractsRes.statusCode).toBe(500);

    vi.spyOn(PortalService, 'listInbox').mockRejectedValueOnce(new Error('db down'));
    const inboxRes = makeRes();
    await run(listPortalInbox, makeReq(), inboxRes);
    expect(inboxRes.statusCode).toBe(500);

    vi.spyOn(PortalService, 'getPortalDocument').mockRejectedValueOnce(new Error('db down'));
    const docRes = makeRes();
    await run(getPortalDocument, makeReq({ params: { documentId: '10' } }), docRes);
    expect(docRes.statusCode).toBe(500);

    vi.spyOn(PortalService, 'acknowledgeGrdRecipient').mockRejectedValueOnce(new Error('db down'));
    const grdRes = makeRes();
    await run(acknowledgePortalGrd, makeReq({ params: { recipientId: '10' }, body: {} }), grdRes);
    expect(grdRes.statusCode).toBe(500);

    bootstrapMock.resolveApprovalClientScope.mockResolvedValueOnce({
      contractId: 1,
      organizationId: 1,
      clientId: 1,
    });
    vi.spyOn(PortalService, 'getActor').mockRejectedValueOnce(new Error('db down'));
    const decideRes = makeRes();
    await run(decidePortalApproval, makeReq({ params: { id: '10' }, body: {} }), decideRes);
    expect(decideRes.statusCode).toBe(500);

    // SSE: erro antes de enviar headers retorna JSON 500; depois de enviar, apenas encerra.
    vi.spyOn(PortalService, 'getActor').mockRejectedValueOnce(new Error('db down'));
    const sseRes = makeRes(false);
    await run(streamPortalEvents, makeReq(), sseRes);
    expect(sseRes.statusCode).toBe(500);
    expect(sseRes.body).toMatchObject({ error: 'Erro ao abrir stream de eventos.' });

    vi.spyOn(PortalService, 'getActor').mockRejectedValueOnce(new Error('db down'));
    const sseEndedRes = makeRes(true);
    await run(streamPortalEvents, makeReq(), sseEndedRes);
    expect(sseEndedRes.ended).toBe(true);

    consoleSpy.mockRestore();
  });
});
