import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import {
  createWebhook,
  deleteWebhook,
  listWebhookDeliveries,
  listWebhooks,
  retryWebhookDelivery,
  rotateWebhookSecret,
  updateWebhook,
} from '../../src/modules/webhooks/webhook.controller';
import {
  WebhookDeliveryConflictError,
  WebhookDeliveryNotFoundError,
  WebhookNotFoundError,
  WebhookService,
  WebhookValidationError,
} from '../../src/modules/webhooks/webhook.service';

interface FakeResponse {
  statusCode: number;
  body: unknown;
  status: (code: number) => FakeResponse;
  json: (payload: unknown) => FakeResponse;
  send: (payload?: unknown) => FakeResponse;
}

function makeRes(): FakeResponse {
  const res: FakeResponse = {
    statusCode: 0,
    body: undefined,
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
  };
  return res;
}

function makeReq(overrides: Partial<Request> & Record<string, unknown> = {}): Request {
  return {
    params: {},
    query: {},
    body: {},
    userId: 7,
    contractRole: 'GESTOR',
    ...overrides,
  } as unknown as Request;
}

const run = (handler: (req: any, res: any) => Promise<void>, req: Request, res: FakeResponse) =>
  handler(req, res as unknown as Response);

describe('WebhookController (Fase 4.4)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('exige autenticação e papel de gestão (GESTOR/COORDENADOR)', async () => {
    const resNoUser = makeRes();
    await run(listWebhooks, makeReq({ userId: undefined }), resNoUser);
    expect(resNoUser.statusCode).toBe(401);

    const resLeitor = makeRes();
    await run(listWebhooks, makeReq({ contractRole: 'LEITOR' }), resLeitor);
    expect(resLeitor.statusCode).toBe(403);
    expect(resLeitor.body).toMatchObject({ code: 'WEBHOOK_MANAGE_FORBIDDEN' });
  });

  it('valida contractId/webhookId inválidos em todas as rotas', async () => {
    const listInvalid = makeRes();
    await run(listWebhooks, makeReq({ params: { contractId: 'abc' } }), listInvalid);
    expect(listInvalid.statusCode).toBe(400);

    const createInvalid = makeRes();
    await run(createWebhook, makeReq({ params: { contractId: '0' } }), createInvalid);
    expect(createInvalid.statusCode).toBe(400);

    for (const handler of [updateWebhook, deleteWebhook, rotateWebhookSecret, listWebhookDeliveries]) {
      const res = makeRes();
      await run(handler, makeReq({ params: { contractId: '1', webhookId: 'x' } }), res);
      expect(res.statusCode).toBe(400);
    }

    const retryInvalid = makeRes();
    await run(
      retryWebhookDelivery,
      makeReq({ params: { contractId: '1', deliveryId: 123 } }),
      retryInvalid
    );
    expect(retryInvalid.statusCode).toBe(400);
  });

  it('traduz erros de domínio e validação Zod em respostas HTTP', async () => {
    const zodRes = makeRes();
    await run(createWebhook, makeReq({ params: { contractId: '1' }, body: {} }), zodRes);
    expect(zodRes.statusCode).toBe(400);
    expect(zodRes.body).toMatchObject({ error: 'Dados inválidos.' });
    expect(Array.isArray((zodRes.body as { issues: unknown }).issues)).toBe(true);

    vi.spyOn(WebhookService, 'listWebhooks').mockRejectedValueOnce(new WebhookNotFoundError());
    const notFound = makeRes();
    await run(listWebhooks, makeReq({ params: { contractId: '1' } }), notFound);
    expect(notFound.statusCode).toBe(404);

    vi.spyOn(WebhookService, 'listDeliveries').mockRejectedValueOnce(
      new WebhookDeliveryNotFoundError()
    );
    const deliveryNotFound = makeRes();
    await run(
      listWebhookDeliveries,
      makeReq({ params: { contractId: '1', webhookId: '2' } }),
      deliveryNotFound
    );
    expect(deliveryNotFound.statusCode).toBe(404);

    vi.spyOn(WebhookService, 'createWebhook').mockRejectedValueOnce(
      new WebhookValidationError('URL inválida')
    );
    const validation = makeRes();
    await run(
      createWebhook,
      makeReq({
        params: { contractId: '1' },
        body: { nome: 'Hook', url: 'https://exemplo.com/hook', events: ['grd.emitted'] },
      }),
      validation
    );
    expect(validation.statusCode).toBe(400);
    expect(validation.body).toMatchObject({ code: 'WEBHOOK_VALIDATION_ERROR' });

    vi.spyOn(WebhookService, 'retryDelivery').mockRejectedValueOnce(
      new WebhookDeliveryConflictError('Entrega já concluída')
    );
    const conflict = makeRes();
    await run(
      retryWebhookDelivery,
      makeReq({ params: { contractId: '1', deliveryId: 'del-1' } }),
      conflict
    );
    expect(conflict.statusCode).toBe(409);
    expect(conflict.body).toMatchObject({ code: 'WEBHOOK_DELIVERY_CONFLICT' });
  });

  it('responde 500 para erro inesperado sem vazar detalhes internos', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(WebhookService, 'listWebhooks').mockRejectedValueOnce(new Error('stack secreto'));
    const res = makeRes();
    await run(listWebhooks, makeReq({ params: { contractId: '1' } }), res);
    expect(res.statusCode).toBe(500);
    expect(res.body).toEqual({ error: 'Erro interno ao processar webhooks.' });
    expect(JSON.stringify(res.body)).not.toContain('stack secreto');
    consoleSpy.mockRestore();
  });

  it('listWebhookDeliveries usa limite padrão 50 quando query é inválida', async () => {
    const spy = vi.spyOn(WebhookService, 'listDeliveries').mockResolvedValueOnce([]);
    const res = makeRes();
    await run(
      listWebhookDeliveries,
      makeReq({ params: { contractId: '1', webhookId: '2' }, query: { limit: 'abc' } }),
      res
    );
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ deliveries: [] });
    expect(spy).toHaveBeenCalledWith(1, 2, 50);
  });
});
