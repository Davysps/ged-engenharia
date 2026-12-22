import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import {
  analyzeAiMdr,
  consolidateAiComments,
  preflightAiGrd,
  queryAiCopilot,
  summarizeAiDiff,
} from '../../src/modules/ai/aiInsights.controller';
import { AiInsightsService } from '../../src/modules/ai/aiInsights.service';
import {
  AiCopilotForbiddenQueryError,
  AiCopilotInvalidQueryError,
  AiCopilotUnsupportedQueryError,
  AiInsightsError,
  AiInsightsInvalidResponseError,
} from '../../src/lib/ai/insights';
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

describe('AiInsightsController (Fase 5.4)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('protege os endpoints internos com autenticação, RBAC, contractId e validação', async () => {
    const handlers: Array<{
      handler: (req: any, res: any) => Promise<void>;
      body: Record<string, unknown>;
      validatesBody?: boolean;
    }> = [
      { handler: analyzeAiMdr, body: {} },
      { handler: summarizeAiDiff, body: { baseRevisionId: 1, targetRevisionId: 2 }, validatesBody: true },
      { handler: preflightAiGrd, body: { revisionIds: [1] }, validatesBody: true },
      { handler: consolidateAiComments, body: { revisionId: 1 }, validatesBody: true },
    ];

    for (const { handler, body, validatesBody } of handlers) {
      const noUser = makeRes();
      await run(handler, makeReq({ userId: undefined, body }), noUser);
      expect(noUser.statusCode).toBe(401);

      const leitor = makeRes();
      await run(handler, makeReq({ contractRole: 'LEITOR', body }), leitor);
      expect(leitor.statusCode).toBe(403);
      expect(leitor.body).toMatchObject({ code: 'AI_INSIGHTS_FORBIDDEN' });

      const invalidContract = makeRes();
      await run(handler, makeReq({ params: { contractId: 'x' }, body }), invalidContract);
      expect(invalidContract.statusCode).toBe(400);

      if (validatesBody) {
        const invalidBody = makeRes();
        await run(handler, makeReq({ body: {} }), invalidBody);
        expect(invalidBody.statusCode).toBe(400);
      }
    }

    const sameRevision = makeRes();
    await run(
      summarizeAiDiff,
      makeReq({ body: { baseRevisionId: 1, targetRevisionId: 1 } }),
      sameRevision
    );
    expect(sameRevision.statusCode).toBe(400);

    const emptyBatch = makeRes();
    await run(preflightAiGrd, makeReq({ body: { revisionIds: [] } }), emptyBatch);
    expect(emptyBatch.statusCode).toBe(400);

    const badDueAt = makeRes();
    await run(
      preflightAiGrd,
      makeReq({ body: { revisionIds: [1], acknowledgmentDueAt: 'amanhã' } }),
      badDueAt
    );
    expect(badDueAt.statusCode).toBe(400);
  });

  it('executa MDR, diff, pré-flight e consolidação chamando o serviço com os parâmetros corretos', async () => {
    vi.spyOn(AiInsightsService, 'analyzeMdr').mockResolvedValueOnce({
      contractId: 10,
      summary: 'ok',
    } as never);
    const mdr = makeRes();
    await run(analyzeAiMdr, makeReq(), mdr);
    expect(mdr.statusCode).toBe(200);
    expect(mdr.body).toMatchObject({ contractId: 10, summary: 'ok' });
    expect(AiInsightsService.analyzeMdr).toHaveBeenCalledWith(10, 7);

    vi.spyOn(AiInsightsService, 'summarizeRevisionDiff').mockResolvedValueOnce({
      summary: 'mudou',
    } as never);
    const diff = makeRes();
    await run(
      summarizeAiDiff,
      makeReq({ body: { baseRevisionId: '1', targetRevisionId: '2' } }),
      diff
    );
    expect(diff.statusCode).toBe(200);
    expect(AiInsightsService.summarizeRevisionDiff).toHaveBeenCalledWith(10, 7, {
      baseRevisionId: 1,
      targetRevisionId: 2,
    });

    vi.spyOn(AiInsightsService, 'preflightGrd').mockResolvedValueOnce({
      ready: true,
    } as never);
    const preflight = makeRes();
    await run(
      preflightAiGrd,
      makeReq({
        body: {
          revisionIds: ['1'],
          supersededRevisions: [{ revisionId: 1, supersededRevisionId: 2 }],
          supersedesTransmittalId: '3',
          acknowledgmentDueAt: '2026-12-31T10:00:00.000Z',
          destinatario: 'Fulano',
          destinatarios: [{ nome: 'Ciclano' }],
        },
      }),
      preflight
    );
    expect(preflight.statusCode).toBe(200);
    expect(AiInsightsService.preflightGrd).toHaveBeenCalledWith(10, 7, {
      revisionIds: [1],
      supersededRevisions: [{ revisionId: 1, supersededRevisionId: 2 }],
      supersedesTransmittalId: 3,
      acknowledgmentDueAt: '2026-12-31T10:00:00.000Z',
      destinatario: 'Fulano',
      destinatarios: [{ nome: 'Ciclano' }],
    });

    vi.spyOn(AiInsightsService, 'consolidateComments').mockResolvedValueOnce({
      groups: [],
    } as never);
    const comments = makeRes();
    await run(
      consolidateAiComments,
      makeReq({ body: { revisionId: '5' } }),
      comments
    );
    expect(comments.statusCode).toBe(200);
    expect(AiInsightsService.consolidateComments).toHaveBeenCalledWith(10, 7, 5);
  });

  it('mapeia erros de insights e do gateway em respostas HTTP tipadas', async () => {
    const cases: Array<{ error: unknown; status: number; code: string }> = [
      {
        error: new AiInsightsError('AI_MDR_NO_DOCUMENTS', 'sem docs', 422),
        status: 422,
        code: 'AI_MDR_NO_DOCUMENTS',
      },
      {
        error: new AiInsightsInvalidResponseError(),
        status: 502,
        code: 'AI_INSIGHTS_INVALID_RESPONSE',
      },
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
      vi.spyOn(AiInsightsService, 'analyzeMdr').mockRejectedValueOnce(item.error);
      const res = makeRes();
      await run(analyzeAiMdr, makeReq(), res);
      expect(res.statusCode).toBe(item.status);
      expect(res.body).toMatchObject({ code: item.code });
    }

    vi.spyOn(AiInsightsService, 'analyzeMdr').mockRejectedValueOnce(new Error('boom'));
    const unexpected = makeRes();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await run(analyzeAiMdr, makeReq(), unexpected);
    expect(unexpected.statusCode).toBe(500);
    expect(spy).toHaveBeenCalled();
  });

  it('permite copilot a qualquer membro e mapeia erros específicos do copilot', async () => {
    const noUser = makeRes();
    await run(queryAiCopilot, makeReq({ userId: undefined, body: { question: 'oi' } }), noUser);
    expect(noUser.statusCode).toBe(401);

    const invalidContract = makeRes();
    await run(
      queryAiCopilot,
      makeReq({ params: { contractId: '0' }, body: { question: 'oi' } }),
      invalidContract
    );
    expect(invalidContract.statusCode).toBe(400);

    const invalidBody = makeRes();
    await run(queryAiCopilot, makeReq({ body: { question: 'x' } }), invalidBody);
    expect(invalidBody.statusCode).toBe(400);

    vi.spyOn(AiInsightsService, 'copilot').mockResolvedValueOnce({
      answer: 'Resposta',
      query: { intent: 'portfolio.overview', params: {} },
    } as never);
    const ok = makeRes();
    await run(
      queryAiCopilot,
      makeReq({ contractRole: 'LEITOR', body: { question: '  Qual o portfólio?  ' } }),
      ok
    );
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toMatchObject({ answer: 'Resposta' });
    expect(AiInsightsService.copilot).toHaveBeenCalledWith(10, 7, {
      question: 'Qual o portfólio?',
    });

    const errors: Array<{ error: unknown; status: number; code: string }> = [
      {
        error: new AiCopilotUnsupportedQueryError(),
        status: 422,
        code: 'AI_COPILOT_UNSUPPORTED_QUERY',
      },
      { error: new AiCopilotInvalidQueryError(), status: 422, code: 'AI_COPILOT_INVALID_QUERY' },
      { error: new AiCopilotForbiddenQueryError(), status: 403, code: 'AI_COPILOT_FORBIDDEN' },
    ];
    for (const item of errors) {
      vi.spyOn(AiInsightsService, 'copilot').mockRejectedValueOnce(item.error);
      const res = makeRes();
      await run(queryAiCopilot, makeReq({ body: { question: 'pergunta' } }), res);
      expect(res.statusCode).toBe(item.status);
      expect(res.body).toMatchObject({ code: item.code });
    }
  });
});
