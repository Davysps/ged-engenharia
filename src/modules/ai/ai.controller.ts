import { Response } from 'express';
import type { AuthRequest } from '../../middlewares/auth.middleware';
import {
  AiBudgetExceededError,
  AiContractNotFoundError,
  AiFeatureDisabledError,
  AiService,
} from './ai.service';
import {
  AiExtractionAlreadyReviewedError,
  AiExtractionCodeConflictError,
  AiExtractionNoTextError,
  AiExtractionNotFoundError,
  AiExtractionRevisionNotFoundError,
} from './aiExtraction.service';
import { AiExtractionError } from '../../lib/ai/extraction';
import { AiSemanticError } from '../../lib/ai/semantic';
import { AiInsightsError } from '../../lib/ai/insights';
import { AiProviderNotConfiguredError, AiProviderRequestError } from '../../lib/ai/types';
import { listAiUsageQuerySchema, updateAiSettingsSchema } from './ai.schemas';

const MANAGE_ROLES = ['GESTOR', 'COORDENADOR'];

function requireManager(req: AuthRequest, res: Response): number | null {
  if (!req.userId) {
    res.status(401).json({ error: 'Usuário não autenticado.' });
    return null;
  }
  if (!req.contractRole || !MANAGE_ROLES.includes(req.contractRole)) {
    res.status(403).json({
      error: 'Acesso negado: apenas Gestores ou Coordenadores podem gerenciar a inteligência.',
      code: 'AI_MANAGE_FORBIDDEN',
    });
    return null;
  }
  return req.userId;
}

function parsePositiveInt(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export function handleAiError(res: Response, error: unknown): void {
  if (error instanceof AiContractNotFoundError) {
    res.status(404).json({ error: error.message, code: error.code });
    return;
  }
  if (error instanceof AiFeatureDisabledError) {
    res.status(403).json({ error: error.message, code: error.code });
    return;
  }
  if (error instanceof AiBudgetExceededError) {
    res.status(429).json({ error: error.message, code: error.code, details: error.details });
    return;
  }
  if (error instanceof AiProviderNotConfiguredError) {
    res.status(503).json({ error: error.message, code: error.code });
    return;
  }
  if (error instanceof AiProviderRequestError) {
    res.status(502).json({
      error: 'Falha ao consultar o provedor de IA.',
      code: error.code,
      provider: error.provider,
      status: error.status ?? null,
    });
    return;
  }
  if (error instanceof AiExtractionNotFoundError) {
    res.status(404).json({ error: error.message, code: error.code });
    return;
  }
  if (error instanceof AiExtractionRevisionNotFoundError) {
    res.status(404).json({ error: error.message, code: error.code });
    return;
  }
  if (error instanceof AiExtractionNoTextError) {
    res.status(422).json({ error: error.message, code: error.code });
    return;
  }
  if (error instanceof AiExtractionAlreadyReviewedError) {
    res.status(409).json({ error: error.message, code: error.code });
    return;
  }
  if (error instanceof AiExtractionCodeConflictError) {
    res.status(409).json({ error: error.message, code: error.code });
    return;
  }
  if (error instanceof AiExtractionError) {
    res.status(error.status).json({ error: error.message, code: error.code });
    return;
  }
  if (error instanceof AiSemanticError) {
    res.status(error.status).json({ error: error.message, code: error.code });
    return;
  }
  if (error instanceof AiInsightsError) {
    res.status(error.status).json({ error: error.message, code: error.code });
    return;
  }
  const zodIssues = (error as { issues?: unknown })?.issues;
  if (zodIssues) {
    res.status(400).json({ error: 'Dados inválidos.', issues: zodIssues });
    return;
  }
  console.error('[AiController] Erro inesperado:', error);
  res.status(500).json({ error: 'Erro interno ao processar inteligência.' });
}

export const getAiStatus = async (req: AuthRequest, res: Response): Promise<void> => {
  if (!req.userId) {
    res.status(401).json({ error: 'Usuário não autenticado.' });
    return;
  }
  const contractId = parsePositiveInt(req.params.contractId);
  if (!contractId) {
    res.status(400).json({ error: 'contractId inválido.' });
    return;
  }
  try {
    const status = await AiService.getStatus(contractId);
    res.status(200).json(status);
  } catch (error) {
    handleAiError(res, error);
  }
};

export const updateAiSettings = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = requireManager(req, res);
  if (!userId) return;
  const contractId = parsePositiveInt(req.params.contractId);
  if (!contractId) {
    res.status(400).json({ error: 'contractId inválido.' });
    return;
  }
  try {
    const input = updateAiSettingsSchema.parse(req.body ?? {});
    const settings = await AiService.updateContractSettings(contractId, userId, input);
    const status = await AiService.getStatus(contractId);
    res.status(200).json({ settings, status });
  } catch (error) {
    handleAiError(res, error);
  }
};

export const listAiUsage = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = requireManager(req, res);
  if (!userId) return;
  const contractId = parsePositiveInt(req.params.contractId);
  if (!contractId) {
    res.status(400).json({ error: 'contractId inválido.' });
    return;
  }
  try {
    const query = listAiUsageQuerySchema.parse(req.query ?? {});
    const result = await AiService.listUsage(contractId, {
      ...(query.limit !== undefined ? { limit: query.limit } : {}),
      ...(query.offset !== undefined ? { offset: query.offset } : {}),
      ...(query.status !== undefined ? { status: query.status } : {}),
      ...(query.feature !== undefined ? { feature: query.feature } : {}),
      ...(query.from !== undefined ? { from: new Date(query.from) } : {}),
      ...(query.to !== undefined ? { to: new Date(query.to) } : {}),
    });
    res.status(200).json(result);
  } catch (error) {
    handleAiError(res, error);
  }
};
