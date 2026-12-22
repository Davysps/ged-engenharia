import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import {
  askAiSemantic,
  indexAiRevision,
  searchAiSemantic,
} from '../../src/modules/ai/aiSemantic.controller';
import {
  AiSemanticNoTextError,
  AiSemanticRevisionNotFoundError,
  AiSemanticService,
} from '../../src/modules/ai/aiSemantic.service';
import { AiRagInvalidResponseError } from '../../src/lib/ai/semantic';
import {
  AiBudgetExceededError,
  AiContractNotFoundError,
  AiFeatureDisabledError,
} from '../../src/modules/ai/ai.service';
import {
  AiProviderNotConfiguredError,
  AiProviderRequestError,
} from '../../src/lib/ai/types';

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

describe('AiSemanticController (Fase 5.3)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('indexa revisão com RBAC, validação de entrada e resposta 201', async () => {
    const noUser = makeRes();
    await run(
      indexAiRevision,
      makeReq({ userId: undefined, body: { revisionId: 1 } }),
      noUser
    );
    expect(noUser.statusCode).toBe(401);

    const leitor = makeRes();
    await run(
      indexAiRevision,
      makeReq({ contractRole: 'LEITOR', body: { revisionId: 1 } }),
      leitor
    );
    expect(leitor.statusCode).toBe(403);
    expect(leitor.body).toMatchObject({ code: 'AI_SEMANTIC_FORBIDDEN' });

    const invalidContract = makeRes();
    await run(
      indexAiRevision,
      makeReq({ params: { contractId: 'x' }, body: { revisionId: 1 } }),
      invalidContract
    );
    expect(invalidContract.statusCode).toBe(400);

    const invalidBody = makeRes();
    await run(indexAiRevision, makeReq({ body: { revisionId: 'abc' } }), invalidBody);
    expect(invalidBody.statusCode).toBe(400);

    vi.spyOn(AiSemanticService, 'indexRevision').mockResolvedValueOnce({
      revisionId: 5,
      documentId: 4,
      chunks: 3,
      batches: 2,
      provider: 'gemini',
      model: 'text-embedding-004',
      usage: {
        usageLogIds: [1, 2],
        promptTokens: 100,
        completionTokens: 0,
        totalTokens: 100,
        costUsd: 0.001,
      },
    });
    const ok = makeRes();
    await run(indexAiRevision, makeReq({ body: { revisionId: '5' } }), ok);
    expect(ok.statusCode).toBe(201);
    expect(ok.body).toMatchObject({ revisionId: 5, chunks: 3 });
    expect(AiSemanticService.indexRevision).toHaveBeenCalledWith(10, 5, 7);
  });

  it('mapeia erros de indexação/busca/pergunta em respostas HTTP tipadas', async () => {
    const cases: Array<{ error: unknown; status: number; code: string }> = [
      { error: new AiSemanticRevisionNotFoundError(), status: 404, code: 'AI_SEMANTIC_REVISION_NOT_FOUND' },
      { error: new AiSemanticNoTextError(), status: 422, code: 'AI_SEMANTIC_NO_TEXT' },
      { error: new AiRagInvalidResponseError(), status: 502, code: 'AI_RAG_INVALID_RESPONSE' },
      { error: new AiFeatureDisabledError(), status: 403, code: 'AI_FEATURE_DISABLED' },
      { error: new AiContractNotFoundError(), status: 404, code: 'AI_CONTRACT_NOT_FOUND' },
      {
        error: new AiBudgetExceededError('orçamento', {
          budgetCents: 0,
          usedUsd: 0,
          source: 'env',
          month: '2026-12',
        }),
        status: 429,
        code: 'AI_BUDGET_EXCEEDED',
      },
      { error: new AiProviderNotConfiguredError(), status: 503, code: 'AI_NOT_CONFIGURED' },
      {
        error: new AiProviderRequestError('gemini', 'falhou', 500),
        status: 502,
        code: 'AI_PROVIDER_ERROR',
      },
    ];
    for (const item of cases) {
      vi.spyOn(AiSemanticService, 'indexRevision').mockRejectedValueOnce(item.error);
      const res = makeRes();
      await run(indexAiRevision, makeReq({ body: { revisionId: 1 } }), res);
      expect(res.statusCode).toBe(item.status);
      expect(res.body).toMatchObject({ code: item.code });
    }
  });

  it('busca semanticamente com autenticação, filtros e validação', async () => {
    const noUser = makeRes();
    await run(searchAiSemantic, makeReq({ userId: undefined, body: { query: 'bomba' } }), noUser);
    expect(noUser.statusCode).toBe(401);

    const invalidContract = makeRes();
    await run(
      searchAiSemantic,
      makeReq({ params: { contractId: '0' }, body: { query: 'bomba' } }),
      invalidContract
    );
    expect(invalidContract.statusCode).toBe(400);

    const shortQuery = makeRes();
    await run(searchAiSemantic, makeReq({ body: { query: 'a' } }), shortQuery);
    expect(shortQuery.statusCode).toBe(400);

    const invalidLimit = makeRes();
    await run(searchAiSemantic, makeReq({ body: { query: 'bomba', limit: 21 } }), invalidLimit);
    expect(invalidLimit.statusCode).toBe(400);

    const invalidSimilarity = makeRes();
    await run(
      searchAiSemantic,
      makeReq({ body: { query: 'bomba', minSimilarity: 2 } }),
      invalidSimilarity
    );
    expect(invalidSimilarity.statusCode).toBe(400);

    vi.spyOn(AiSemanticService, 'search').mockResolvedValueOnce({
      query: 'bomba',
      limit: 5,
      minSimilarity: 0.4,
      total: 0,
      results: [],
      usage: { usageLogId: 1 },
    } as never);
    const ok = makeRes();
    await run(
      searchAiSemantic,
      makeReq({
        body: {
          query: 'bomba',
          limit: '5',
          documentId: '3',
          revisionId: '4',
          minSimilarity: '0.4',
        },
      }),
      ok
    );
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toMatchObject({ query: 'bomba', total: 0 });
    expect(AiSemanticService.search).toHaveBeenCalledWith(10, 7, {
      query: 'bomba',
      limit: 5,
      documentId: 3,
      revisionId: 4,
      minSimilarity: 0.4,
    });

    vi.spyOn(AiSemanticService, 'search').mockRejectedValueOnce(
      new AiProviderRequestError('gemini', 'falhou', 503)
    );
    const providerError = makeRes();
    await run(searchAiSemantic, makeReq({ body: { query: 'bomba' } }), providerError);
    expect(providerError.statusCode).toBe(502);
    expect(providerError.body).toMatchObject({ code: 'AI_PROVIDER_ERROR' });
  });

  it('pergunta ao assistente RAG com validação e mapeamento de resposta', async () => {
    const noUser = makeRes();
    await run(askAiSemantic, makeReq({ userId: undefined, body: { question: 'pergunta' } }), noUser);
    expect(noUser.statusCode).toBe(401);

    const invalidContract = makeRes();
    await run(
      askAiSemantic,
      makeReq({ params: { contractId: 'x' }, body: { question: 'pergunta' } }),
      invalidContract
    );
    expect(invalidContract.statusCode).toBe(400);

    const invalidBody = makeRes();
    await run(askAiSemantic, makeReq({ body: { question: '' } }), invalidBody);
    expect(invalidBody.statusCode).toBe(400);

    const invalidLimit = makeRes();
    await run(
      askAiSemantic,
      makeReq({ body: { question: 'pergunta', limit: 11 } }),
      invalidLimit
    );
    expect(invalidLimit.statusCode).toBe(400);

    vi.spyOn(AiSemanticService, 'ask').mockResolvedValueOnce({
      answer: 'Resposta [1]',
      citations: [{ index: 1, chunkId: 9 }],
      usage: { retrieval: {}, answer: {}, totalCostUsd: 0 },
      provider: 'gemini',
      model: 'gemini-2.0-flash',
    } as never);
    const ok = makeRes();
    await run(
      askAiSemantic,
      makeReq({
        body: {
          question: 'Qual a vazão?',
          limit: '3',
          documentId: '2',
          revisionId: '4',
          minSimilarity: '0.5',
        },
      }),
      ok
    );
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toMatchObject({
      answer: 'Resposta [1]',
      citations: [{ index: 1, chunkId: 9 }],
    });
    expect(AiSemanticService.ask).toHaveBeenCalledWith(10, 7, {
      question: 'Qual a vazão?',
      limit: 3,
      documentId: 2,
      revisionId: 4,
      minSimilarity: 0.5,
    });

    vi.spyOn(AiSemanticService, 'ask').mockRejectedValueOnce(new AiRagInvalidResponseError());
    const invalidResponse = makeRes();
    await run(askAiSemantic, makeReq({ body: { question: 'Qual a vazão?' } }), invalidResponse);
    expect(invalidResponse.statusCode).toBe(502);
    expect(invalidResponse.body).toMatchObject({ code: 'AI_RAG_INVALID_RESPONSE' });
  });
});
