import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import { prisma } from '../../src/prisma';
import * as adminBootstrap from '../../src/lib/db/adminBootstrap';
import {
  getOrganizationBranding,
  getPublicOrganizationBranding,
  updateOrganizationBranding,
} from '../../src/modules/organizations/organizationBranding.controller';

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

describe('OrganizationBrandingController (Fase 6.1)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('GET exige autenticação, organizationId válido, existência e trata erro interno', async () => {
    const res401 = makeRes();
    await run(getOrganizationBranding, makeReq({ userId: undefined }), res401);
    expect(res401.statusCode).toBe(401);

    const res400 = makeRes();
    await run(getOrganizationBranding, makeReq({ params: { organizationId: 'abc' } }), res400);
    expect(res400.statusCode).toBe(400);
    expect((res400.body as any).code).toBe('BRANDING_INVALID');

    vi.spyOn(prisma.organization, 'findUnique').mockResolvedValueOnce(null);
    const res404 = makeRes();
    await run(getOrganizationBranding, makeReq(), res404);
    expect(res404.statusCode).toBe(404);
    expect((res404.body as any).code).toBe('BRANDING_NOT_FOUND');

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(prisma.organization, 'findUnique').mockRejectedValueOnce(new Error('db down'));
    const res500 = makeRes();
    await run(getOrganizationBranding, makeReq(), res500);
    expect(res500.statusCode).toBe(500);
    expect(errorSpy).toHaveBeenCalled();

    vi.spyOn(prisma.organization, 'findUnique').mockResolvedValueOnce({
      id: 10,
      nome: 'Org X',
      slug: 'org-x',
      branding: { primaryColor: '#123456' },
    } as never);
    const res200 = makeRes();
    await run(getOrganizationBranding, makeReq(), res200);
    expect(res200.statusCode).toBe(200);
    expect((res200.body as any).branding.primaryColor).toBe('#123456');
  });

  it('PUT exige autenticação, ORG_ADMIN, organização existente e valida branding', async () => {
    const res401 = makeRes();
    await run(updateOrganizationBranding, makeReq({ userId: undefined }), res401);
    expect(res401.statusCode).toBe(401);

    const res403 = makeRes();
    await run(updateOrganizationBranding, makeReq({ organizationRole: 'ORG_MEMBER' }), res403);
    expect(res403.statusCode).toBe(403);
    expect((res403.body as any).code).toBe('BRANDING_FORBIDDEN');

    const res400 = makeRes();
    await run(
      updateOrganizationBranding,
      makeReq({ params: { organizationId: '0' } }),
      res400
    );
    expect(res400.statusCode).toBe(400);

    vi.spyOn(prisma.organization, 'findUnique').mockResolvedValueOnce(null);
    const res404 = makeRes();
    await run(updateOrganizationBranding, makeReq(), res404);
    expect(res404.statusCode).toBe(404);

    vi.spyOn(prisma.organization, 'findUnique').mockResolvedValueOnce({
      id: 10,
      nome: 'Org X',
      slug: 'org-x',
      branding: null,
      settings: null,
    } as never);
    const resInvalid = makeRes();
    await run(
      updateOrganizationBranding,
      makeReq({ body: { primaryColor: 'invalida' } }),
      resInvalid
    );
    expect(resInvalid.statusCode).toBe(400);
    expect((resInvalid.body as any).code).toBe('BRANDING_INVALID');
    expect(Array.isArray((resInvalid.body as any).issues)).toBe(true);

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(prisma.organization, 'findUnique').mockRejectedValueOnce(new Error('db down'));
    const res500 = makeRes();
    await run(updateOrganizationBranding, makeReq(), res500);
    expect(res500.statusCode).toBe(500);
    expect(errorSpy).toHaveBeenCalled();

    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(prisma.organization, 'findUnique').mockResolvedValueOnce({
      id: 10,
      nome: 'Org X',
      slug: 'org-x',
      branding: { portalTitle: 'Atual' },
      settings: { existing: true, brandingAudit: [{ action: 'OLD' }] },
    } as never);
    const updateSpy = vi.spyOn(prisma.organization, 'update').mockResolvedValueOnce({
      id: 10,
      nome: 'Org X',
      slug: 'org-x',
      branding: { portalTitle: 'Atual', primaryColor: '#112233' },
    } as never);
    const res200 = makeRes();
    await run(
      updateOrganizationBranding,
      makeReq({ body: { primaryColor: '#112233' } }),
      res200
    );
    expect(res200.statusCode).toBe(200);
    expect(updateSpy).toHaveBeenCalled();
    const updateArgs = updateSpy.mock.calls[0]![0] as any;
    expect(updateArgs.data.settings.existing).toBe(true);
    expect(updateArgs.data.settings.brandingAudit).toHaveLength(2);
    expect(updateArgs.data.settings.brandingAudit[1].action).toBe(
      'ORGANIZATION_BRANDING_UPDATED'
    );
    expect(infoSpy).toHaveBeenCalled();
  });

  it('GET público trata slug inválido/inexistente e erro interno', async () => {
    const notFound = makeRes();
    await run(getPublicOrganizationBranding, makeReq({ params: { slug: 'x' } }), notFound);
    expect(notFound.statusCode).toBe(404);

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(adminBootstrap, 'resolveActiveOrganizationBrandingBySlug').mockRejectedValueOnce(
      new Error('db down')
    );
    const res500 = makeRes();
    await run(
      getPublicOrganizationBranding,
      makeReq({ params: { slug: 'org-x' } }),
      res500
    );
    expect(res500.statusCode).toBe(500);
    expect(errorSpy).toHaveBeenCalled();

    vi.spyOn(adminBootstrap, 'resolveActiveOrganizationBrandingBySlug').mockResolvedValueOnce({
      id: 1,
      nome: 'Org X',
      slug: 'org-x',
      branding: {
        primaryColor: '#101010',
        senderEmail: 'interno@org.com',
        replyTo: 'reply@org.com',
      },
    });
    const ok = makeRes();
    await run(getPublicOrganizationBranding, makeReq({ params: { slug: 'org-x' } }), ok);
    expect(ok.statusCode).toBe(200);
    expect((ok.body as any).branding.primaryColor).toBe('#101010');
    expect((ok.body as any).branding.senderEmail).toBeUndefined();
    expect((ok.body as any).branding.replyTo).toBeUndefined();
  });
});
