import { Response } from 'express';
import { prisma } from '../../prisma';
import type { AuthRequest } from '../../middlewares/auth.middleware';
import { resolveActiveOrganizationBrandingBySlug } from '../../lib/db/adminBootstrap';
import {
  BrandingValidationError,
  applyBrandingInput,
  resolveBranding,
  toPublicBranding,
} from '../../lib/branding';

function parsePositiveInt(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function mergeSettings(existing: unknown, auditEntry: Record<string, unknown>): Record<string, unknown> {
  const base =
    existing && typeof existing === 'object' && !Array.isArray(existing)
      ? { ...(existing as Record<string, unknown>) }
      : {};
  const previousAudit = Array.isArray(base.brandingAudit)
    ? (base.brandingAudit as unknown[])
    : [];
  base.brandingAudit = [...previousAudit, auditEntry].slice(-20);
  return base;
}

/**
 * GET /organizations/:organizationId/branding
 * Membros da organização leem a configuração completa de branding.
 */
export const getOrganizationBranding = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  if (!req.userId) {
    res.status(401).json({ error: 'Usuário não autenticado.' });
    return;
  }
  const organizationId = parsePositiveInt(req.params.organizationId);
  if (!organizationId) {
    res.status(400).json({ error: 'organizationId inválido.', code: 'BRANDING_INVALID' });
    return;
  }

  try {
    const organization = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, nome: true, slug: true, branding: true },
    });
    if (!organization) {
      res.status(404).json({ error: 'Organização não encontrada.', code: 'BRANDING_NOT_FOUND' });
      return;
    }
    res.status(200).json({
      organizationId: organization.id,
      organizationName: organization.nome,
      slug: organization.slug,
      branding: resolveBranding(organization.branding),
    });
  } catch (error) {
    console.error('[Branding] Erro ao buscar branding:', error);
    res.status(500).json({ error: 'Erro ao buscar configuração de marca.' });
  }
};

/**
 * PUT /organizations/:organizationId/branding
 * Apenas ORG_ADMIN. Valida estritamente, faz merge sobre o branding atual e
 * registra trilha em Organization.settings.brandingAudit (AuditLog é
 * contract-scoped e Organization não pertence a um contrato).
 */
export const updateOrganizationBranding = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  if (!req.userId) {
    res.status(401).json({ error: 'Usuário não autenticado.' });
    return;
  }
  if (req.organizationRole !== 'ORG_ADMIN') {
    res.status(403).json({
      error: 'Acesso negado: apenas administradores da organização podem alterar o branding.',
      code: 'BRANDING_FORBIDDEN',
    });
    return;
  }
  const organizationId = parsePositiveInt(req.params.organizationId);
  if (!organizationId) {
    res.status(400).json({ error: 'organizationId inválido.', code: 'BRANDING_INVALID' });
    return;
  }

  try {
    const organization = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, nome: true, slug: true, branding: true, settings: true },
    });
    if (!organization) {
      res.status(404).json({ error: 'Organização não encontrada.', code: 'BRANDING_NOT_FOUND' });
      return;
    }

    const nextBranding = applyBrandingInput(organization.branding, req.body ?? {});
    const changedFields =
      req.body && typeof req.body === 'object' && !Array.isArray(req.body)
        ? Object.keys(req.body as Record<string, unknown>)
        : [];
    const auditEntry = {
      action: 'ORGANIZATION_BRANDING_UPDATED',
      at: new Date().toISOString(),
      by: req.userId,
      fields: changedFields,
    };
    const nextSettings = mergeSettings(organization.settings, auditEntry);

    const updated = await prisma.organization.update({
      where: { id: organizationId },
      data: {
        branding: nextBranding as unknown as object,
        settings: nextSettings as unknown as object,
      },
      select: { id: true, nome: true, slug: true, branding: true },
    });

    console.info(
      `[Audit] ORGANIZATION_BRANDING_UPDATED organizationId=${organizationId} userId=${req.userId}`
    );
    res.status(200).json({
      organizationId: updated.id,
      organizationName: updated.nome,
      slug: updated.slug,
      branding: resolveBranding(updated.branding),
    });
  } catch (error) {
    if (error instanceof BrandingValidationError) {
      res.status(400).json({
        error: error.message,
        code: error.code,
        issues: error.issues,
      });
      return;
    }
    console.error('[Branding] Erro ao atualizar branding:', error);
    res.status(500).json({ error: 'Erro ao atualizar configuração de marca.' });
  }
};

/**
 * GET /public/branding/:slug
 * Rota pública de white-label: devolve apenas campos públicos da organização
 * ativa (nunca remetente, reply-to ou dados internos).
 */
export const getPublicOrganizationBranding = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  const slug = typeof req.params.slug === 'string' ? req.params.slug : '';
  try {
    const organization = await resolveActiveOrganizationBrandingBySlug(slug);
    if (!organization) {
      res.status(404).json({ error: 'Organização não encontrada.', code: 'BRANDING_NOT_FOUND' });
      return;
    }
    res.status(200).json({ branding: toPublicBranding(organization) });
  } catch (error) {
    console.error('[Branding] Erro ao buscar branding público:', error);
    res.status(500).json({ error: 'Erro ao buscar configuração de marca.' });
  }
};
