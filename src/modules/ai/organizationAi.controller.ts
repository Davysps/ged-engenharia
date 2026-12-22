import { Response } from 'express';
import { prisma } from '../../prisma';
import type { AuthRequest } from '../../middlewares/auth.middleware';
import { handleAiError } from './ai.controller';
import { AiService } from './ai.service';
import { updateOrganizationAiSettingsSchema } from './ai.schemas';

function parsePositiveInt(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export const getOrganizationAiSettings = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  if (!req.userId) {
    res.status(401).json({ error: 'Usuário não autenticado.' });
    return;
  }
  const organizationId = parsePositiveInt(req.params.organizationId);
  if (!organizationId) {
    res.status(400).json({ error: 'organizationId inválido.' });
    return;
  }
  try {
    const organization = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, aiEnabled: true, aiMonthlyBudgetCents: true },
    });
    if (!organization) {
      res.status(404).json({ error: 'Organização não encontrada.', code: 'AI_ORG_NOT_FOUND' });
      return;
    }
    res.status(200).json({
      organizationId: organization.id,
      enabled: organization.aiEnabled,
      monthlyBudgetCents: organization.aiMonthlyBudgetCents,
    });
  } catch (error) {
    handleAiError(res, error);
  }
};

export const updateOrganizationAiSettings = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  if (!req.userId) {
    res.status(401).json({ error: 'Usuário não autenticado.' });
    return;
  }
  if (req.organizationRole !== 'ORG_ADMIN') {
    res.status(403).json({
      error: 'Acesso negado: apenas administradores da organização podem configurar a inteligência.',
      code: 'AI_ORG_ADMIN_REQUIRED',
    });
    return;
  }
  const organizationId = parsePositiveInt(req.params.organizationId);
  if (!organizationId) {
    res.status(400).json({ error: 'organizationId inválido.' });
    return;
  }
  try {
    const input = updateOrganizationAiSettingsSchema.parse(req.body ?? {});
    const settings = await AiService.updateOrganizationSettings(organizationId, input);
    res.status(200).json({ settings });
  } catch (error) {
    handleAiError(res, error);
  }
};
