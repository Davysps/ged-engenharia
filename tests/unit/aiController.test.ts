import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import {
  getAiStatus,
  handleAiError,
  listAiUsage,
  updateAiSettings,
} from '../../src/modules/ai/ai.controller';
import {
  getOrganizationAiSettings,
  updateOrganizationAiSettings,
} from '../../src/modules/ai/organizationAi.controller';
import {
  AiBudgetExceededError,
  AiContractNotFoundError,
  AiFeatureDisabledError,
  AiService,
} from '../../src/modules/ai/ai.service';
import { prisma } from '../../src/prisma';
import {
  AiProviderNotConfiguredError,
  AiProviderRequestError,
} from '../../src/lib/ai/types';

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

function makeReq(overrides: Record<string, unknown> = {}): Request {
  return {
    params: {},
    query: {},
    body: {},
    userId: 7,
    contractRole: 'GESTOR',
    organizationRole: 'ORG_ADMIN',
    ...overrides,
  } as unknown as Request;
}

const run = (handler: (req: any, res: any) => Promise<void>, req: Request, res: FakeResponse) =>
  handler(req, res as unknown as Response);

describe('AiController (Fase 5.1)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('traduz erros de domínio, provider e validação em respostas HTTP', () => {
    const cases: Array<{ error: unknown; status: number; code?: string }> = [
      { error: new AiContractNotFoundError(), status: 404, code: 'AI_CONTRACT_NOT_FOUND' },
      { error: new AiFeatureDisabledError(), status: 403, code: 'AI_FEATURE_DISABLED' },
      {
        error: new AiBudgetExceededError('estourou', {
          budgetCents: 100,
          usedUsd: 1.5,
          source: 'contract',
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
      { error: { issues: [{ message: 'inválido' }] }, status: 400 },
    ];

    for (const item of cases) {
      const res = makeRes();
      handleAiError(res as unknown as Response, item.error);
      expect(res.statusCode).toBe(item.status);
      if (item.code) {
        expect(res.body).toMatchObject({ code: item.code });
      }
    }

    const budgetRes = makeRes();
    handleAiError(
      budgetRes as unknown as Response,
      new AiBudgetExceededError('estourou', {
        budgetCents: 100,
        usedUsd: 1.5,
        source: 'contract',
        month: '2026-12',
      })
    );
    expect(budgetRes.body).toMatchObject({
      details: { budgetCents: 100, usedUsd: 1.5, source: 'contract', month: '2026-12' },
    });

    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const unknownRes = makeRes();
    handleAiError(unknownRes as unknown as Response, new Error('boom'));
    expect(unknownRes.statusCode).toBe(500);
    expect(consoleSpy).toHaveBeenCalled();
  });

  it('valida autenticação, parâmetros e RBAC nas rotas de contrato', async () => {
    const noUser = makeRes();
    await run(getAiStatus, makeReq({ userId: undefined }), noUser);
    expect(noUser.statusCode).toBe(401);

    const invalidContract = makeRes();
    await run(getAiStatus, makeReq({ params: { contractId: 'abc' } }), invalidContract);
    expect(invalidContract.statusCode).toBe(400);

    const leitorUpdate = makeRes();
    await run(
      updateAiSettings,
      makeReq({ contractRole: 'LEITOR', params: { contractId: '1' }, body: { enabled: true } }),
      leitorUpdate
    );
    expect(leitorUpdate.statusCode).toBe(403);
    expect(leitorUpdate.body).toMatchObject({ code: 'AI_MANAGE_FORBIDDEN' });

    const noUserUpdate = makeRes();
    await run(updateAiSettings, makeReq({ userId: undefined, params: { contractId: '1' } }), noUserUpdate);
    expect(noUserUpdate.statusCode).toBe(401);

    const invalidUpdateContract = makeRes();
    await run(updateAiSettings, makeReq({ params: { contractId: '0' } }), invalidUpdateContract);
    expect(invalidUpdateContract.statusCode).toBe(400);

    const leitorUsage = makeRes();
    await run(listAiUsage, makeReq({ contractRole: 'LEITOR', params: { contractId: '1' } }), leitorUsage);
    expect(leitorUsage.statusCode).toBe(403);

    const noUserUsage = makeRes();
    await run(listAiUsage, makeReq({ userId: undefined, params: { contractId: '1' } }), noUserUsage);
    expect(noUserUsage.statusCode).toBe(401);

    const invalidUsageContract = makeRes();
    await run(listAiUsage, makeReq({ params: { contractId: 'x' } }), invalidUsageContract);
    expect(invalidUsageContract.statusCode).toBe(400);

    const invalidUsageQuery = makeRes();
    await run(
      listAiUsage,
      makeReq({ params: { contractId: '1' }, query: { status: 'INVALIDO' } }),
      invalidUsageQuery
    );
    expect(invalidUsageQuery.statusCode).toBe(400);
  });

  it('devolve status, atualiza configurações e lista uso com sucesso', async () => {
    vi.spyOn(AiService, 'getStatus').mockResolvedValueOnce({
      enabled: true,
      contractId: 1,
    } as never);
    const statusRes = makeRes();
    await run(getAiStatus, makeReq({ params: { contractId: '1' } }), statusRes);
    expect(statusRes.statusCode).toBe(200);
    expect(statusRes.body).toMatchObject({ enabled: true });

    vi.spyOn(AiService, 'updateContractSettings').mockResolvedValueOnce({
      contractId: 1,
      enabled: true,
      monthlyBudgetCents: 100,
    });
    vi.spyOn(AiService, 'getStatus').mockResolvedValueOnce({ enabled: true } as never);
    const updateRes = makeRes();
    await run(
      updateAiSettings,
      makeReq({ params: { contractId: '1' }, body: { enabled: true, monthlyBudgetCents: 100 } }),
      updateRes
    );
    expect(updateRes.statusCode).toBe(200);
    expect(updateRes.body).toMatchObject({
      settings: { enabled: true, monthlyBudgetCents: 100 },
      status: { enabled: true },
    });

    vi.spyOn(AiService, 'listUsage').mockResolvedValueOnce({
      logs: [],
      total: 0,
      limit: 10,
      offset: 0,
    });
    const usageRes = makeRes();
    await run(
      listAiUsage,
      makeReq({
        params: { contractId: '1' },
        query: {
          limit: '10',
          offset: '0',
          status: 'SUCCESS',
          feature: 'teste',
          from: '2026-01-01T00:00:00.000Z',
          to: '2026-12-31T23:59:59.000Z',
        },
      }),
      usageRes
    );
    expect(usageRes.statusCode).toBe(200);
    expect(usageRes.body).toMatchObject({ total: 0, limit: 10 });
  });

  it('gera erro 500 quando o serviço falha inesperadamente', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(AiService, 'getStatus').mockRejectedValueOnce(new Error('falha inesperada'));
    const res = makeRes();
    await run(getAiStatus, makeReq({ params: { contractId: '1' } }), res);
    expect(res.statusCode).toBe(500);
  });
});

describe('OrganizationAiController (Fase 5.1)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('exige autenticação, organização válida e ORG_ADMIN na escrita', async () => {
    const noUserGet = makeRes();
    await run(getOrganizationAiSettings, makeReq({ userId: undefined }), noUserGet);
    expect(noUserGet.statusCode).toBe(401);

    const invalidGet = makeRes();
    await run(getOrganizationAiSettings, makeReq({ params: { organizationId: 'x' } }), invalidGet);
    expect(invalidGet.statusCode).toBe(400);

    const noUserPatch = makeRes();
    await run(
      updateOrganizationAiSettings,
      makeReq({ userId: undefined, params: { organizationId: '1' } }),
      noUserPatch
    );
    expect(noUserPatch.statusCode).toBe(401);

    const memberPatch = makeRes();
    await run(
      updateOrganizationAiSettings,
      makeReq({ organizationRole: 'ORG_MEMBER', params: { organizationId: '1' } }),
      memberPatch
    );
    expect(memberPatch.statusCode).toBe(403);
    expect(memberPatch.body).toMatchObject({ code: 'AI_ORG_ADMIN_REQUIRED' });

    const invalidPatch = makeRes();
    await run(
      updateOrganizationAiSettings,
      makeReq({ params: { organizationId: '0' } }),
      invalidPatch
    );
    expect(invalidPatch.statusCode).toBe(400);
  });

  it('lê e atualiza configuração da organização', async () => {
    vi.spyOn(prisma.organization, 'findUnique').mockResolvedValueOnce({
      id: 3,
      aiEnabled: true,
      aiMonthlyBudgetCents: 500,
    } as never);
    const getRes = makeRes();
    await run(getOrganizationAiSettings, makeReq({ params: { organizationId: '3' } }), getRes);
    expect(getRes.statusCode).toBe(200);
    expect(getRes.body).toEqual({ organizationId: 3, enabled: true, monthlyBudgetCents: 500 });

    vi.spyOn(prisma.organization, 'findUnique').mockResolvedValueOnce(null);
    const notFoundRes = makeRes();
    await run(getOrganizationAiSettings, makeReq({ params: { organizationId: '3' } }), notFoundRes);
    expect(notFoundRes.statusCode).toBe(404);

    const invalidBody = makeRes();
    await run(
      updateOrganizationAiSettings,
      makeReq({ params: { organizationId: '3' }, body: {} }),
      invalidBody
    );
    expect(invalidBody.statusCode).toBe(400);

    vi.spyOn(AiService, 'updateOrganizationSettings').mockResolvedValueOnce({
      organizationId: 3,
      enabled: true,
      monthlyBudgetCents: 700,
    });
    const patchRes = makeRes();
    await run(
      updateOrganizationAiSettings,
      makeReq({ params: { organizationId: '3' }, body: { enabled: true, monthlyBudgetCents: 700 } }),
      patchRes
    );
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.body).toEqual({
      settings: { organizationId: 3, enabled: true, monthlyBudgetCents: 700 },
    });
  });
});
