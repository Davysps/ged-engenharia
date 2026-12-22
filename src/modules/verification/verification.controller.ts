import { Response } from 'express';
import { prisma } from '../../prisma';
import { adminPrisma } from '../../lib/db/adminPool';
import { runWithTenant } from '../../lib/tenantContext';
import { toPublicBranding } from '../../lib/branding';
import {
  VerificationTokenError,
  buildVerificationUrl,
  createVerificationToken,
  verifyVerificationToken,
} from '../../lib/verification';
import type { AuthRequest } from '../../middlewares/auth.middleware';

function parsePositiveInt(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function firstString(value: unknown): string {
  if (Array.isArray(value)) return typeof value[0] === 'string' ? value[0] : '';
  return typeof value === 'string' ? value : '';
}

/**
 * GET /contracts/:contractId/documents/:documentId/verification
 * Gera token/URL pública de verificação para a revisão vigente do documento
 * (ou `?revisionId=` para uma revisão específica). Requer membership no contrato.
 */
export const getDocumentVerification = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  if (!req.userId) {
    res.status(401).json({ error: 'Usuário não autenticado.' });
    return;
  }
  const contractId = parsePositiveInt(req.params.contractId);
  const documentId = parsePositiveInt(req.params.documentId);
  if (!contractId || !documentId) {
    res.status(400).json({
      error: 'contractId e documentId são obrigatórios e devem ser válidos.',
      code: 'VERIFICATION_INVALID',
    });
    return;
  }

  const rawRevisionId = req.query?.revisionId;
  let requestedRevisionId: number | null = null;
  if (rawRevisionId !== undefined && rawRevisionId !== null && rawRevisionId !== '') {
    requestedRevisionId = parsePositiveInt(rawRevisionId);
    if (!requestedRevisionId) {
      res.status(400).json({
        error: 'revisionId inválido.',
        code: 'VERIFICATION_INVALID',
      });
      return;
    }
  }

  try {
    const document = await prisma.document.findFirst({
      where: { id: documentId, contractId },
      select: {
        id: true,
        codigoDocumento: true,
        titulo: true,
        revisions: {
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          select: { id: true, versionLabel: true, status: true, createdAt: true },
        },
      },
    });

    if (!document) {
      res.status(404).json({
        error: 'Documento não encontrado neste contrato.',
        code: 'VERIFICATION_NOT_FOUND',
      });
      return;
    }
    if (document.revisions.length === 0) {
      res.status(404).json({
        error: 'Documento não possui revisões para verificação.',
        code: 'VERIFICATION_NOT_FOUND',
      });
      return;
    }

    const currentRevision = document.revisions[0]!;
    const targetRevision = requestedRevisionId
      ? document.revisions.find((revision) => revision.id === requestedRevisionId)
      : currentRevision;
    if (!targetRevision) {
      res.status(404).json({
        error: 'Revisão não encontrada neste documento.',
        code: 'VERIFICATION_NOT_FOUND',
      });
      return;
    }

    const { token, issuedAt, expiresAt } = createVerificationToken({
      contractId,
      documentId,
      revisionId: targetRevision.id,
    });

    res.status(200).json({
      token,
      url: buildVerificationUrl(token),
      issuedAt: issuedAt.toISOString(),
      expiresAt: expiresAt ? expiresAt.toISOString() : null,
      isCurrent: targetRevision.id === currentRevision.id,
      contractId,
      document: {
        id: document.id,
        codigoDocumento: document.codigoDocumento,
        titulo: document.titulo,
      },
      revision: {
        id: targetRevision.id,
        versionLabel: targetRevision.versionLabel,
        status: targetRevision.status,
        createdAt: targetRevision.createdAt,
      },
    });
  } catch (error) {
    console.error('[Verification] Erro ao gerar token de verificação:', error);
    res.status(500).json({ error: 'Erro ao gerar verificação do documento.' });
  }
};

/**
 * GET /public/verify/:token
 * Valida assinatura/expiração e devolve somente metadados públicos de
 * verificação (documento, revisão, status, se é vigente, contrato e branding
 * público). Nunca expõe OCR, comentários, carimbos internos ou filePath.
 */
export const getPublicVerification = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  const token = firstString(req.params.token).trim();
  if (!token) {
    res.status(400).json({
      error: 'Token de verificação inválido.',
      code: 'VERIFICATION_INVALID',
    });
    return;
  }

  try {
    let payload;
    try {
      payload = verifyVerificationToken(token);
    } catch (error) {
      if (error instanceof VerificationTokenError) {
        res.status(error.code === 'VERIFICATION_EXPIRED' ? 410 : 400).json({
          error: error.message,
          code: error.code,
        });
        return;
      }
      throw error;
    }

    // Resolução privilegiada e estreita apenas para descobrir o tenant (RLS).
    const scope = await adminPrisma.revision.findUnique({
      where: { id: payload.revisionId },
      select: {
        id: true,
        documentId: true,
        document: {
          select: {
            id: true,
            contractId: true,
            contract: {
              select: {
                client: { select: { organizationId: true } },
              },
            },
          },
        },
      },
    });
    if (
      !scope ||
      scope.documentId !== payload.documentId ||
      scope.document.contractId !== payload.contractId
    ) {
      res.status(404).json({
        error: 'Revisão não encontrada para este token de verificação.',
        code: 'VERIFICATION_NOT_FOUND',
      });
      return;
    }

    const contractId = scope.document.contractId;
    const organizationId = scope.document.contract.client.organizationId;

    const result = await runWithTenant({ contractId, organizationId }, async () => {
      return prisma.revision.findUnique({
        where: { id: payload.revisionId },
        select: {
          id: true,
          documentId: true,
          versionLabel: true,
          status: true,
          informationState: true,
          suitabilityCode: true,
          createdAt: true,
          document: {
            select: {
              id: true,
              contractId: true,
              codigoDocumento: true,
              titulo: true,
              contractDiscipline: { select: { nome: true } },
              revisions: {
                orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
                take: 1,
                select: { id: true },
              },
              contract: {
                select: {
                  codigo: true,
                  nome: true,
                  client: {
                    select: {
                      organization: {
                        select: { nome: true, slug: true, branding: true },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      });
    });

    if (
      !result ||
      result.documentId !== payload.documentId ||
      result.document.contractId !== payload.contractId
    ) {
      res.status(404).json({
        error: 'Revisão não encontrada para este token de verificação.',
        code: 'VERIFICATION_NOT_FOUND',
      });
      return;
    }

    const latestRevisionId = result.document.revisions[0]?.id ?? null;
    const organization = result.document.contract.client.organization;

    res.status(200).json({
      valid: true,
      verifiedAt: new Date().toISOString(),
      issuedAt: payload.issuedAt.toISOString(),
      expiresAt: payload.expiresAt ? payload.expiresAt.toISOString() : null,
      isCurrent: latestRevisionId === result.id,
      document: {
        codigoDocumento: result.document.codigoDocumento,
        titulo: result.document.titulo,
        disciplina: result.document.contractDiscipline?.nome ?? null,
      },
      revision: {
        versionLabel: result.versionLabel,
        status: result.status,
        informationState: result.informationState,
        suitabilityCode: result.suitabilityCode,
        createdAt: result.createdAt,
      },
      contract: {
        codigo: result.document.contract.codigo,
        nome: result.document.contract.nome,
      },
      organization: toPublicBranding({
        nome: organization.nome,
        slug: organization.slug,
        branding: organization.branding,
      }),
    });
  } catch (error) {
    console.error('[Verification] Erro ao validar token de verificação:', error);
    res.status(500).json({ error: 'Erro ao validar verificação do documento.' });
  }
};
