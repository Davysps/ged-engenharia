import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import { prisma } from '../../src/prisma';
import {
  dismissOrganizationOnboarding,
  getOrganizationOnboarding,
} from '../../src/modules/organizations/organizationOnboarding.controller';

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
    params: { organizationId: '10' },
    body: {},
    userId: 7,
    organizationRole: 'ORG_ADMIN',
    ...overrides,
  } as unknown as Request;
}

const run = (handler: (req: any, res: any) => Promise<void>, req: Request, res: FakeResponse) =>
  handler(req, res as unknown as Response);

function mockCounts(values: {
  clients?: number;
  contracts?: number;
  members?: number;
  documents?: number;
  approvals?: number;
  transmittals?: number;
}) {
  vi.spyOn(prisma.client, 'count').mockResolvedValueOnce(values.clients ?? 0);
  vi.spyOn(prisma.contract, 'count').mockResolvedValueOnce(values.contracts ?? 0);
  vi.spyOn(prisma.organizationMembership, 'count').mockResolvedValueOnce(values.members ?? 0);
  vi.spyOn(prisma.document, 'count').mockResolvedValueOnce(values.documents ?? 0);
  vi.spyOn(prisma.approvalWorkflow, 'count').mockResolvedValueOnce(values.approvals ?? 0);
  vi.spyOn(prisma.transmittal, 'count').mockResolvedValueOnce(values.transmittals ?? 0);
}

describe('OrganizationOnboardingController (Fase 6.3)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('GET exige autenticação, organizationId válido, existência e trata erro interno', async () => {
    const res401 = makeRes();
    await run(getOrganizationOnboarding, makeReq({ userId: undefined }), res401);
    expect(res401.statusCode).toBe(401);

    const res400 = makeRes();
    await run(getOrganizationOnboarding, makeReq({ params: { organizationId: 'abc' } }), res400);
    expect(res400.statusCode).toBe(400);
    expect((res400.body as any).code).toBe('ONBOARDING_INVALID');

    vi.spyOn(prisma.organization, 'findUnique').mockResolvedValueOnce(null);
    const res404 = makeRes();
    await run(getOrganizationOnboarding, makeReq(), res404);
    expect(res404.statusCode).toBe(404);
    expect((res404.body as any).code).toBe('ONBOARDING_NOT_FOUND');

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(prisma.organization, 'findUnique').mockRejectedValueOnce(new Error('db down'));
    const res500 = makeRes();
    await run(getOrganizationOnboarding, makeReq(), res500);
    expect(res500.statusCode).toBe(500);
    expect(errorSpy).toHaveBeenCalled();
  });

  it('GET deriva passos de dados reais e retorna progresso/dispensa', async () => {
    vi.spyOn(prisma.organization, 'findUnique').mockResolvedValueOnce({
      id: 10,
      nome: 'Alfa Engenharia',
      branding: { portalTitle: 'Portal Alfa' },
      settings: { onboarding: { dismissedAt: '2026-12-22T10:00:00.000Z', dismissedBy: 7 } },
    } as never);
    mockCounts({ clients: 1, contracts: 1, members: 2, documents: 0, approvals: 0, transmittals: 0 });

    const res = makeRes();
    await run(getOrganizationOnboarding, makeReq(), res);
    expect(res.statusCode).toBe(200);
    const body = res.body as any;
    expect(body.organizationId).toBe(10);
    expect(body.organizationName).toBe('Alfa Engenharia');
    expect(body.progress).toEqual({ completed: 4, total: 6, percent: 67, isComplete: false });
    expect(body.steps.find((step: any) => step.id === 'branding').completed).toBe(true);
    expect(body.steps.find((step: any) => step.id === 'document').completed).toBe(false);
    expect(body.dismissed).toBe(true);
    expect(body.dismissedAt).toBe('2026-12-22T10:00:00.000Z');
  });

  it('GET conclui passo de workflow com aprovação ou GRD', async () => {
    vi.spyOn(prisma.organization, 'findUnique').mockResolvedValueOnce({
      id: 10,
      nome: 'Alfa Engenharia',
      branding: null,
      settings: null,
    } as never);
    mockCounts({ clients: 0, contracts: 0, members: 1, documents: 0, approvals: 0, transmittals: 1 });

    const res = makeRes();
    await run(getOrganizationOnboarding, makeReq(), res);
    expect(res.statusCode).toBe(200);
    const body = res.body as any;
    expect(body.progress).toEqual({ completed: 1, total: 6, percent: 17, isComplete: false });
    expect(body.steps.find((step: any) => step.id === 'workflow').completed).toBe(true);
    expect(body.dismissed).toBe(false);
  });

  it('POST dismiss exige autenticação, ORG_ADMIN, organizationId e organização existente', async () => {
    const res401 = makeRes();
    await run(dismissOrganizationOnboarding, makeReq({ userId: undefined }), res401);
    expect(res401.statusCode).toBe(401);

    const res403 = makeRes();
    await run(
      dismissOrganizationOnboarding,
      makeReq({ organizationRole: 'ORG_MEMBER' }),
      res403
    );
    expect(res403.statusCode).toBe(403);
    expect((res403.body as any).code).toBe('ONBOARDING_FORBIDDEN');

    const res400 = makeRes();
    await run(
      dismissOrganizationOnboarding,
      makeReq({ params: { organizationId: '0' } }),
      res400
    );
    expect(res400.statusCode).toBe(400);

    vi.spyOn(prisma.organization, 'findUnique').mockResolvedValueOnce(null);
    const res404 = makeRes();
    await run(dismissOrganizationOnboarding, makeReq(), res404);
    expect(res404.statusCode).toBe(404);
    expect((res404.body as any).code).toBe('ONBOARDING_NOT_FOUND');

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(prisma.organization, 'findUnique').mockRejectedValueOnce(new Error('db down'));
    const res500 = makeRes();
    await run(dismissOrganizationOnboarding, makeReq(), res500);
    expect(res500.statusCode).toBe(500);
    expect(errorSpy).toHaveBeenCalled();
  });

  it('POST dismiss persiste settings, registra auditoria e responde 200', async () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(prisma.organization, 'findUnique').mockResolvedValueOnce({
      id: 10,
      settings: { existing: true, onboardingAudit: [{ action: 'OLD' }] },
    } as never);
    const updateSpy = vi.spyOn(prisma.organization, 'update').mockResolvedValueOnce({
      id: 10,
    } as never);

    const res = makeRes();
    await run(dismissOrganizationOnboarding, makeReq(), res);
    expect(res.statusCode).toBe(200);
    const body = res.body as any;
    expect(body.organizationId).toBe(10);
    expect(body.dismissed).toBe(true);
    expect(typeof body.dismissedAt).toBe('string');
    expect(updateSpy).toHaveBeenCalledTimes(1);
    const args = updateSpy.mock.calls[0]![0] as any;
    expect(args.where).toEqual({ id: 10 });
    expect(args.data.settings.existing).toBe(true);
    expect(args.data.settings.onboarding).toMatchObject({ dismissedBy: 7 });
    expect(args.data.settings.onboardingAudit).toHaveLength(2);
    expect(args.data.settings.onboardingAudit[1].action).toBe('ONBOARDING_DISMISSED');
    expect(infoSpy).toHaveBeenCalledWith(
      expect.stringContaining('ONBOARDING_DISMISSED organizationId=10 userId=7')
    );
  });
});
