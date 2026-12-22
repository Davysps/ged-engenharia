import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import { prisma } from '../../src/prisma';
import { adminPrisma } from '../../src/lib/db/adminPool';
import { createVerificationToken } from '../../src/lib/verification';
import {
  getDocumentVerification,
  getPublicVerification,
} from '../../src/modules/verification/verification.controller';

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
    params: { contractId: '5', documentId: '10' },
    query: {},
    userId: 7,
    ...overrides,
  } as unknown as Request;
}

const run = (handler: (req: any, res: any) => Promise<void>, req: Request, res: FakeResponse) =>
  handler(req, res as unknown as Response);

const documentRow = {
  id: 10,
  codigoDocumento: 'DOC-001',
  titulo: 'Diagrama Unifilar',
  revisions: [
    {
      id: 22,
      versionLabel: 'R1',
      status: 'APROVADO',
      createdAt: new Date('2026-12-20T10:00:00.000Z'),
    },
    {
      id: 21,
      versionLabel: 'R0',
      status: 'OBSOLETO',
      createdAt: new Date('2026-12-10T10:00:00.000Z'),
    },
  ],
};

const publicRevisionRow = {
  id: 22,
  documentId: 10,
  versionLabel: 'R1',
  status: 'APROVADO',
  informationState: 'PUBLISHED',
  suitabilityCode: 'S2',
  createdAt: new Date('2026-12-20T10:00:00.000Z'),
  document: {
    id: 10,
    contractId: 5,
    codigoDocumento: 'DOC-001',
    titulo: 'Diagrama Unifilar',
    contractDiscipline: { nome: 'Elétrica' },
    revisions: [{ id: 22 }],
    contract: {
      codigo: 'CTR-001',
      nome: 'Contrato Alfa',
      client: {
        organization: {
          nome: 'Alfa Engenharia',
          slug: 'alfa',
          branding: {
            primaryColor: '#112233',
            portalTitle: 'Portal Alfa',
            senderEmail: 'interno@alfa.com.br',
            senderName: 'Remetente Interno',
            replyTo: 'reply@alfa.com.br',
          },
        },
      },
    },
  },
};

describe('VerificationController (Fase 6.2)', () => {
  beforeAll(() => {
    process.env.VERIFICATION_SECRET = 'segredo-controller-teste';
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('getDocumentVerification valida autenticação e parâmetros', async () => {
    const res401 = makeRes();
    await run(getDocumentVerification, makeReq({ userId: undefined }), res401);
    expect(res401.statusCode).toBe(401);

    const res400 = makeRes();
    await run(getDocumentVerification, makeReq({ params: { contractId: 'x', documentId: '10' } }), res400);
    expect(res400.statusCode).toBe(400);
    expect((res400.body as any).code).toBe('VERIFICATION_INVALID');

    const resRevision = makeRes();
    await run(
      getDocumentVerification,
      makeReq({ query: { revisionId: 'abc' } }),
      resRevision
    );
    expect(resRevision.statusCode).toBe(400);
    expect((resRevision.body as any).code).toBe('VERIFICATION_INVALID');
  });

  it('getDocumentVerification retorna 404 para documento, revisões ou revisão específica ausente', async () => {
    vi.spyOn(prisma.document, 'findFirst').mockResolvedValueOnce(null);
    const resDoc = makeRes();
    await run(getDocumentVerification, makeReq(), resDoc);
    expect(resDoc.statusCode).toBe(404);
    expect((resDoc.body as any).code).toBe('VERIFICATION_NOT_FOUND');

    vi.spyOn(prisma.document, 'findFirst').mockResolvedValueOnce({
      ...documentRow,
      revisions: [],
    } as never);
    const resNoRevisions = makeRes();
    await run(getDocumentVerification, makeReq(), resNoRevisions);
    expect(resNoRevisions.statusCode).toBe(404);

    vi.spyOn(prisma.document, 'findFirst').mockResolvedValueOnce(documentRow as never);
    const resMissingRevision = makeRes();
    await run(getDocumentVerification, makeReq({ query: { revisionId: '999' } }), resMissingRevision);
    expect(resMissingRevision.statusCode).toBe(404);
    expect((resMissingRevision.body as any).code).toBe('VERIFICATION_NOT_FOUND');
  });

  it('getDocumentVerification gera token da revisão vigente e de revisão específica', async () => {
    const spy = vi.spyOn(prisma.document, 'findFirst').mockResolvedValue(documentRow as never);
    const res = makeRes();
    await run(getDocumentVerification, makeReq(), res);
    expect(res.statusCode).toBe(200);
    const body = res.body as any;
    expect(body.isCurrent).toBe(true);
    expect(body.revision.id).toBe(22);
    expect(body.revision.versionLabel).toBe('R1');
    expect(body.document).toEqual({ id: 10, codigoDocumento: 'DOC-001', titulo: 'Diagrama Unifilar' });
    expect(body.url).toContain('/verificar/');
    expect(body.token).toBeTruthy();
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 10, contractId: 5 } })
    );

    const resSpecific = makeRes();
    await run(getDocumentVerification, makeReq({ query: { revisionId: '21' } }), resSpecific);
    expect(resSpecific.statusCode).toBe(200);
    expect((resSpecific.body as any).revision.id).toBe(21);
    expect((resSpecific.body as any).isCurrent).toBe(false);
  });

  it('getDocumentVerification trata erro interno', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(prisma.document, 'findFirst').mockRejectedValueOnce(new Error('db down'));
    const res = makeRes();
    await run(getDocumentVerification, makeReq(), res);
    expect(res.statusCode).toBe(500);
    expect(errorSpy).toHaveBeenCalled();
  });

  it('getPublicVerification rejeita token vazio, inválido e expirado', async () => {
    const empty = makeRes();
    await run(getPublicVerification, makeReq({ params: { token: '  ' } }), empty);
    expect(empty.statusCode).toBe(400);
    expect((empty.body as any).code).toBe('VERIFICATION_INVALID');

    const invalid = makeRes();
    await run(getPublicVerification, makeReq({ params: { token: 'a.b' } }), invalid);
    expect(invalid.statusCode).toBe(400);
    expect((invalid.body as any).code).toBe('VERIFICATION_INVALID');

    const expiredToken = createVerificationToken({
      contractId: 5,
      documentId: 10,
      revisionId: 22,
      now: new Date('2020-01-01T00:00:00.000Z'),
      ttlDays: 1,
    }).token;
    const expired = makeRes();
    await run(
      getPublicVerification,
      makeReq({ params: { token: expiredToken } }),
      expired
    );
    expect(expired.statusCode).toBe(410);
    expect((expired.body as any).code).toBe('VERIFICATION_EXPIRED');
  });

  it('getPublicVerification retorna 404 quando escopo ou revisão não correspondem ao token', async () => {
    const { token } = createVerificationToken({ contractId: 5, documentId: 10, revisionId: 22 });
    vi.spyOn(adminPrisma.revision, 'findUnique').mockResolvedValueOnce(null);
    const resNotFound = makeRes();
    await run(getPublicVerification, makeReq({ params: { token } }), resNotFound);
    expect(resNotFound.statusCode).toBe(404);
    expect((resNotFound.body as any).code).toBe('VERIFICATION_NOT_FOUND');

    vi.spyOn(adminPrisma.revision, 'findUnique').mockResolvedValueOnce({
      id: 22,
      documentId: 99,
      document: { id: 99, contractId: 5, contract: { client: { organizationId: 1 } } },
    } as never);
    const resMismatch = makeRes();
    await run(getPublicVerification, makeReq({ params: { token } }), resMismatch);
    expect(resMismatch.statusCode).toBe(404);

    vi.spyOn(adminPrisma.revision, 'findUnique').mockResolvedValueOnce({
      id: 22,
      documentId: 10,
      document: { id: 10, contractId: 5, contract: { client: { organizationId: 1 } } },
    } as never);
    vi.spyOn(prisma.revision, 'findUnique').mockResolvedValueOnce({
      ...publicRevisionRow,
      documentId: 10,
      document: { ...publicRevisionRow.document, contractId: 999 },
    } as never);
    const resResultMismatch = makeRes();
    await run(getPublicVerification, makeReq({ params: { token } }), resResultMismatch);
    expect(resResultMismatch.statusCode).toBe(404);
  });

  it('getPublicVerification devolve apenas dados públicos de verificação', async () => {
    const { token } = createVerificationToken({ contractId: 5, documentId: 10, revisionId: 22 });
    vi.spyOn(adminPrisma.revision, 'findUnique').mockResolvedValueOnce({
      id: 22,
      documentId: 10,
      document: { id: 10, contractId: 5, contract: { client: { organizationId: 1 } } },
    } as never);
    vi.spyOn(prisma.revision, 'findUnique').mockResolvedValueOnce(publicRevisionRow as never);

    const res = makeRes();
    await run(getPublicVerification, makeReq({ params: { token } }), res);
    expect(res.statusCode).toBe(200);
    const body = res.body as any;
    expect(body.valid).toBe(true);
    expect(body.isCurrent).toBe(true);
    expect(body.document).toEqual({
      codigoDocumento: 'DOC-001',
      titulo: 'Diagrama Unifilar',
      disciplina: 'Elétrica',
    });
    expect(body.revision).toMatchObject({
      versionLabel: 'R1',
      status: 'APROVADO',
      informationState: 'PUBLISHED',
      suitabilityCode: 'S2',
    });
    expect(body.contract).toEqual({ codigo: 'CTR-001', nome: 'Contrato Alfa' });
    expect(body.organization).toMatchObject({
      organizationName: 'Alfa Engenharia',
      slug: 'alfa',
      primaryColor: '#112233',
      portalTitle: 'Portal Alfa',
    });
    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain('interno@alfa.com.br');
    expect(serialized).not.toContain('reply@alfa.com.br');
    expect(serialized).not.toContain('Remetente Interno');
    expect(serialized).not.toContain('filePath');
    expect(serialized).not.toContain('extractedText');
  });

  it('getPublicVerification marca revisão superada quando não é a mais recente', async () => {
    const { token } = createVerificationToken({ contractId: 5, documentId: 10, revisionId: 21 });
    vi.spyOn(adminPrisma.revision, 'findUnique').mockResolvedValueOnce({
      id: 21,
      documentId: 10,
      document: { id: 10, contractId: 5, contract: { client: { organizationId: 1 } } },
    } as never);
    vi.spyOn(prisma.revision, 'findUnique').mockResolvedValueOnce({
      ...publicRevisionRow,
      id: 21,
      versionLabel: 'R0',
      document: { ...publicRevisionRow.document, revisions: [{ id: 22 }] },
    } as never);
    const res = makeRes();
    await run(getPublicVerification, makeReq({ params: { token } }), res);
    expect(res.statusCode).toBe(200);
    expect((res.body as any).isCurrent).toBe(false);
  });

  it('getPublicVerification trata erro interno', async () => {
    const { token } = createVerificationToken({ contractId: 5, documentId: 10, revisionId: 22 });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(adminPrisma.revision, 'findUnique').mockRejectedValueOnce(new Error('db down'));
    const res = makeRes();
    await run(getPublicVerification, makeReq({ params: { token } }), res);
    expect(res.statusCode).toBe(500);
    expect(errorSpy).toHaveBeenCalled();
  });
});
