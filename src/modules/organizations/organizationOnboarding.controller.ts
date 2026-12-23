import { Response } from 'express';
import { prisma } from '../../prisma';
import type { AuthRequest } from '../../middlewares/auth.middleware';
import {
  applyOnboardingDismissal,
  buildOnboardingSteps,
  computeOnboardingProgress,
  isBrandingConfigured,
  resolveOnboardingDismissal,
} from '../../lib/onboarding';

function parsePositiveInt(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

/**
 * GET /organizations/:organizationId/onboarding
 * Membros da organização consultam o progresso do onboarding derivado de
 * dados reais (branding, cliente, contrato, equipe, documento, workflow).
 */
export const getOrganizationOnboarding = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  if (!req.userId) {
    res.status(401).json({ error: 'Usuário não autenticado.' });
    return;
  }
  const organizationId = parsePositiveInt(req.params.organizationId);
  if (!organizationId) {
    res.status(400).json({ error: 'organizationId inválido.', code: 'ONBOARDING_INVALID' });
    return;
  }

  try {
    const organization = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, nome: true, branding: true, settings: true },
    });
    if (!organization) {
      res.status(404).json({ error: 'Organização não encontrada.', code: 'ONBOARDING_NOT_FOUND' });
      return;
    }

    const [clients, contracts, members, documents, approvals, transmittals] = await Promise.all([
      prisma.client.count({ where: { organizationId } }),
      prisma.contract.count({ where: { client: { organizationId } } }),
      prisma.organizationMembership.count({ where: { organizationId } }),
      prisma.document.count({ where: { contract: { client: { organizationId } } } }),
      prisma.approvalWorkflow.count({
        where: { revision: { document: { contract: { client: { organizationId } } } } },
      }),
      prisma.transmittal.count({ where: { contract: { client: { organizationId } } } }),
    ]);

    const steps = buildOnboardingSteps({
      brandingConfigured: isBrandingConfigured(organization.branding),
      hasClient: clients > 0,
      hasContract: contracts > 0,
      hasTeam: members > 1,
      hasDocument: documents > 0,
      hasWorkflow: approvals > 0 || transmittals > 0,
    });
    const progress = computeOnboardingProgress(steps);
    const dismissal = resolveOnboardingDismissal(organization.settings);

    res.status(200).json({
      organizationId: organization.id,
      organizationName: organization.nome,
      steps,
      progress,
      dismissed: dismissal.dismissed,
      dismissedAt: dismissal.dismissedAt,
    });
  } catch (error) {
    console.error('[Onboarding] Erro ao calcular progresso:', error);
    res.status(500).json({ error: 'Erro ao carregar o onboarding da organização.' });
  }
};

/**
 * POST /organizations/:organizationId/onboarding/dismiss
 * Apenas ORG_ADMIN. Persiste a dispensa em Organization.settings.onboarding e
 * registra auditoria em settings.onboardingAudit + log estruturado.
 */
export const dismissOrganizationOnboarding = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  if (!req.userId) {
    res.status(401).json({ error: 'Usuário não autenticado.' });
    return;
  }
  if (req.organizationRole !== 'ORG_ADMIN') {
    res.status(403).json({
      error: 'Acesso negado: apenas administradores da organização podem dispensar o onboarding.',
      code: 'ONBOARDING_FORBIDDEN',
    });
    return;
  }
  const organizationId = parsePositiveInt(req.params.organizationId);
  if (!organizationId) {
    res.status(400).json({ error: 'organizationId inválido.', code: 'ONBOARDING_INVALID' });
    return;
  }

  try {
    const organization = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, settings: true },
    });
    if (!organization) {
      res.status(404).json({ error: 'Organização não encontrada.', code: 'ONBOARDING_NOT_FOUND' });
      return;
    }

    const now = new Date();
    const nextSettings = applyOnboardingDismissal(organization.settings, req.userId, now);
    await prisma.organization.update({
      where: { id: organizationId },
      data: { settings: nextSettings as unknown as object },
      select: { id: true },
    });

    console.info(
      `[Audit] ONBOARDING_DISMISSED organizationId=${organizationId} userId=${req.userId}`
    );
    res.status(200).json({
      organizationId,
      dismissed: true,
      dismissedAt: now.toISOString(),
    });
  } catch (error) {
    console.error('[Onboarding] Erro ao dispensar onboarding:', error);
    res.status(500).json({ error: 'Erro ao dispensar o onboarding da organização.' });
  }
};
