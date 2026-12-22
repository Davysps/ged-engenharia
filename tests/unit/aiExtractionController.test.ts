import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import {
  acceptAiExtraction,
  createAiExtraction,
  getAiExtraction,
  listAiExtractions,
  rejectAiExtraction,
} from '../../src/modules/ai/aiExtraction.controller';
import {
  AiExtractionAlreadyReviewedError,
  AiExtractionCodeConflictError,
  AiExtractionNoTextError,
  AiExtractionNotFoundError,
  AiExtractionRevisionNotFoundError,
  AiExtractionService,
} from '../../src/modules/ai/aiExtraction.service';
import {
  AiExtractionInvalidFieldsError,
  AiExtractionInvalidResponseError,
} from '../../src/lib/ai/extraction';
import { AiFeatureDisabledError } from '../../src/modules/ai/ai.service';
import { AiProviderRequestError } from '../../src/lib/ai/types';

interface FakeResponse {
  statusCode: number;
  body: unknown;
  status: (code: number) => FakeResponse;
  json: (payload: unknown) => FakeResponse;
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
  };
  return res;
}

function makeReq(overrides: Record<string, unknown> = {}): Request {
  return {
    params: { contractId: '10' },
    query: {},
    body: {},
    userId: 7,
    contractRole: 'ENGENHEIRO',
    ...overrides,
  } as unknown as Request;
}

const run = (handler: (req: any, res: any) => Promise<void>, req: Request, res: FakeResponse) =>
  handler(req, res as unknown as Response);

describe('AiExtractionController (Fase 5.2)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('valida autenticação, RBAC, parâmetros e payload na geração', async () => {
    const noUser = makeRes();
    await run(createAiExtraction, makeReq({ userId: undefined, body: { revisionId: 1 } }), noUser);
    expect(noUser.statusCode).toBe(401);

    const leitor = makeRes();
    await run(
      createAiExtraction,
      makeReq({ contractRole: 'LEITOR', body: { revisionId: 1 } }),
      leitor
    );
    expect(leitor.statusCode).toBe(403);
    expect(leitor.body).toMatchObject({ code: 'AI_EXTRACTION_FORBIDDEN' });

    const invalidContract = makeRes();
    await run(
      createAiExtraction,
      makeReq({ params: { contractId: 'x' }, body: { revisionId: 1 } }),
      invalidContract
    );
    expect(invalidContract.statusCode).toBe(400);

    const invalidBody = makeRes();
    await run(createAiExtraction, makeReq({ body: { revisionId: 'abc' } }), invalidBody);
    expect(invalidBody.statusCode).toBe(400);

    vi.spyOn(AiExtractionService, 'createExtraction').mockResolvedValueOnce({
      suggestion: { id: 1, status: 'PENDING' },
      usage: { requestId: 'req' },
    } as never);
    const ok = makeRes();
    await run(createAiExtraction, makeReq({ body: { revisionId: '5' } }), ok);
    expect(ok.statusCode).toBe(201);
    expect(ok.body).toMatchObject({ suggestion: { id: 1 }, usage: { requestId: 'req' } });
    expect(AiExtractionService.createExtraction).toHaveBeenCalledWith(10, 7, 5);
  });

  it('mapeia erros de geração em respostas HTTP tipadas', async () => {
    const cases: Array<{ error: unknown; status: number; code: string }> = [
      { error: new AiExtractionRevisionNotFoundError(), status: 404, code: 'AI_EXTRACTION_REVISION_NOT_FOUND' },
      { error: new AiExtractionNoTextError(), status: 422, code: 'AI_EXTRACTION_NO_TEXT' },
      { error: new AiExtractionInvalidResponseError(), status: 502, code: 'AI_EXTRACTION_INVALID_RESPONSE' },
      { error: new AiFeatureDisabledError(), status: 403, code: 'AI_FEATURE_DISABLED' },
      {
        error: new AiProviderRequestError('gemini', 'falhou', 500),
        status: 502,
        code: 'AI_PROVIDER_ERROR',
      },
      { error: new AiExtractionNotFoundError(), status: 404, code: 'AI_EXTRACTION_NOT_FOUND' },
      { error: new AiExtractionAlreadyReviewedError(), status: 409, code: 'AI_EXTRACTION_ALREADY_REVIEWED' },
      { error: new AiExtractionCodeConflictError(), status: 409, code: 'AI_EXTRACTION_CODE_CONFLICT' },
      { error: new AiExtractionInvalidFieldsError(), status: 400, code: 'AI_EXTRACTION_INVALID_FIELDS' },
    ];
    for (const item of cases) {
      vi.spyOn(AiExtractionService, 'createExtraction').mockRejectedValueOnce(item.error);
      const res = makeRes();
      await run(createAiExtraction, makeReq({ body: { revisionId: 1 } }), res);
      expect(res.statusCode).toBe(item.status);
      expect(res.body).toMatchObject({ code: item.code });
    }
  });

  it('lista, detalha e filtra sugestões com validação de entrada', async () => {
    const noUser = makeRes();
    await run(listAiExtractions, makeReq({ userId: undefined }), noUser);
    expect(noUser.statusCode).toBe(401);

    const invalidContract = makeRes();
    await run(listAiExtractions, makeReq({ params: { contractId: '0' } }), invalidContract);
    expect(invalidContract.statusCode).toBe(400);

    const invalidQuery = makeRes();
    await run(listAiExtractions, makeReq({ query: { status: 'INVALIDO' } }), invalidQuery);
    expect(invalidQuery.statusCode).toBe(400);

    vi.spyOn(AiExtractionService, 'listExtractions').mockResolvedValueOnce({
      suggestions: [],
      total: 0,
      limit: 10,
      offset: 0,
    });
    const listRes = makeRes();
    await run(
      listAiExtractions,
      makeReq({
        query: {
          limit: '10',
          offset: '0',
          status: 'PENDING',
          documentId: '3',
          revisionId: '4',
        },
      }),
      listRes
    );
    expect(listRes.statusCode).toBe(200);
    expect(listRes.body).toMatchObject({ total: 0, limit: 10 });
    expect(AiExtractionService.listExtractions).toHaveBeenCalledWith(10, {
      limit: 10,
      offset: 0,
      status: 'PENDING',
      documentId: 3,
      revisionId: 4,
    });

    const noUserGet = makeRes();
    await run(
      getAiExtraction,
      makeReq({ userId: undefined, params: { contractId: '10', extractionId: '1' } }),
      noUserGet
    );
    expect(noUserGet.statusCode).toBe(401);

    const invalidGet = makeRes();
    await run(
      getAiExtraction,
      makeReq({ params: { contractId: '10', extractionId: 'x' } }),
      invalidGet
    );
    expect(invalidGet.statusCode).toBe(400);

    vi.spyOn(AiExtractionService, 'getExtraction').mockResolvedValueOnce({
      id: 1,
      status: 'PENDING',
    } as never);
    const getRes = makeRes();
    await run(
      getAiExtraction,
      makeReq({ params: { contractId: '10', extractionId: '1' } }),
      getRes
    );
    expect(getRes.statusCode).toBe(200);
    expect(getRes.body).toMatchObject({ suggestion: { id: 1 } });

    vi.spyOn(AiExtractionService, 'getExtraction').mockRejectedValueOnce(
      new AiExtractionNotFoundError()
    );
    const missingRes = makeRes();
    await run(
      getAiExtraction,
      makeReq({ params: { contractId: '10', extractionId: '1' } }),
      missingRes
    );
    expect(missingRes.statusCode).toBe(404);
  });

  it('aceita e rejeita sugestões com RBAC e validação de payload', async () => {
    const noUserAccept = makeRes();
    await run(
      acceptAiExtraction,
      makeReq({ userId: undefined, params: { contractId: '10', extractionId: '1' } }),
      noUserAccept
    );
    expect(noUserAccept.statusCode).toBe(401);

    const leitorAccept = makeRes();
    await run(
      acceptAiExtraction,
      makeReq({ contractRole: 'LEITOR', params: { contractId: '10', extractionId: '1' } }),
      leitorAccept
    );
    expect(leitorAccept.statusCode).toBe(403);

    const invalidParams = makeRes();
    await run(
      acceptAiExtraction,
      makeReq({ params: { contractId: '10', extractionId: '0' } }),
      invalidParams
    );
    expect(invalidParams.statusCode).toBe(400);

    const invalidFieldsBody = makeRes();
    await run(
      acceptAiExtraction,
      makeReq({
        params: { contractId: '10', extractionId: '1' },
        body: { fields: { titulo: { a: 1 } } },
      }),
      invalidFieldsBody
    );
    expect(invalidFieldsBody.statusCode).toBe(400);

    vi.spyOn(AiExtractionService, 'acceptExtraction').mockResolvedValueOnce({
      suggestion: { id: 1, status: 'ACCEPTED' },
      document: { id: 4, titulo: 'Planta revisada' },
    } as never);
    const acceptRes = makeRes();
    await run(
      acceptAiExtraction,
      makeReq({
        params: { contractId: '10', extractionId: '1' },
        body: { fields: { titulo: 'Planta revisada' }, note: 'ok' },
      }),
      acceptRes
    );
    expect(acceptRes.statusCode).toBe(200);
    expect(acceptRes.body).toMatchObject({
      suggestion: { status: 'ACCEPTED' },
      document: { titulo: 'Planta revisada' },
    });
    expect(AiExtractionService.acceptExtraction).toHaveBeenCalledWith(10, 1, 7, {
      fields: { titulo: 'Planta revisada' },
      note: 'ok',
    });

    const noUserReject = makeRes();
    await run(
      rejectAiExtraction,
      makeReq({ userId: undefined, params: { contractId: '10', extractionId: '1' } }),
      noUserReject
    );
    expect(noUserReject.statusCode).toBe(401);

    const invalidRejectParams = makeRes();
    await run(
      rejectAiExtraction,
      makeReq({ contractRole: 'LEITOR', params: { contractId: '10', extractionId: 'x' } }),
      invalidRejectParams
    );
    expect(invalidRejectParams.statusCode).toBe(403);

    const invalidRejectBody = makeRes();
    await run(
      rejectAiExtraction,
      makeReq({
        params: { contractId: '10', extractionId: '1' },
        body: { note: 'x'.repeat(1001) },
      }),
      invalidRejectBody
    );
    expect(invalidRejectBody.statusCode).toBe(400);

    vi.spyOn(AiExtractionService, 'rejectExtraction').mockResolvedValueOnce({
      id: 1,
      status: 'REJECTED',
    } as never);
    const rejectRes = makeRes();
    await run(
      rejectAiExtraction,
      makeReq({
        params: { contractId: '10', extractionId: '1' },
        body: { note: 'não confere' },
      }),
      rejectRes
    );
    expect(rejectRes.statusCode).toBe(200);
    expect(rejectRes.body).toMatchObject({ suggestion: { status: 'REJECTED' } });
    expect(AiExtractionService.rejectExtraction).toHaveBeenCalledWith(10, 1, 7, {
      note: 'não confere',
    });
  });
});
