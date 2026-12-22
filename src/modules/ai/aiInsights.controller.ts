import { Response } from 'express';
import type { AuthRequest } from '../../middlewares/auth.middleware';
import { handleAiError } from './ai.controller';
import { AiInsightsService } from './aiInsights.service';
import {
  consolidateCommentsSchema,
  copilotQuerySchema,
  diffSummarySchema,
  grdPreflightSchema,
} from './ai.schemas';

const INSIGHTS_ROLES = ['GESTOR', 'COORDENADOR', 'ENGENHEIRO', 'DOC_CONTROL'];

function requireInsightsRole(req: AuthRequest, res: Response): number | null {
  if (!req.userId) {
    res.status(401).json({ error: 'Usuário não autenticado.' });
    return null;
  }
  if (!req.contractRole || !INSIGHTS_ROLES.includes(req.contractRole)) {
    res.status(403).json({
      error: 'Acesso negado: apenas papéis internos autorizados podem usar a inteligência documental.',
      code: 'AI_INSIGHTS_FORBIDDEN',
    });
    return null;
  }
  return req.userId;
}

function parsePositiveInt(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export const analyzeAiMdr = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = requireInsightsRole(req, res);
  if (!userId) return;
  const contractId = parsePositiveInt(req.params.contractId);
  if (!contractId) {
    res.status(400).json({ error: 'contractId inválido.' });
    return;
  }
  try {
    const result = await AiInsightsService.analyzeMdr(contractId, userId);
    res.status(200).json(result);
  } catch (error) {
    handleAiError(res, error);
  }
};

export const summarizeAiDiff = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = requireInsightsRole(req, res);
  if (!userId) return;
  const contractId = parsePositiveInt(req.params.contractId);
  if (!contractId) {
    res.status(400).json({ error: 'contractId inválido.' });
    return;
  }
  try {
    const input = diffSummarySchema.parse(req.body ?? {});
    const result = await AiInsightsService.summarizeRevisionDiff(contractId, userId, {
      baseRevisionId: input.baseRevisionId,
      targetRevisionId: input.targetRevisionId,
    });
    res.status(200).json(result);
  } catch (error) {
    handleAiError(res, error);
  }
};

export const preflightAiGrd = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = requireInsightsRole(req, res);
  if (!userId) return;
  const contractId = parsePositiveInt(req.params.contractId);
  if (!contractId) {
    res.status(400).json({ error: 'contractId inválido.' });
    return;
  }
  try {
    const input = grdPreflightSchema.parse(req.body ?? {});
    const result = await AiInsightsService.preflightGrd(contractId, userId, {
      revisionIds: input.revisionIds,
      ...(input.supersededRevisions !== undefined
        ? { supersededRevisions: input.supersededRevisions }
        : {}),
      ...(input.supersedesTransmittalId !== undefined
        ? { supersedesTransmittalId: input.supersedesTransmittalId }
        : {}),
      ...(input.acknowledgmentDueAt !== undefined
        ? { acknowledgmentDueAt: input.acknowledgmentDueAt }
        : {}),
      ...(input.destinatario !== undefined ? { destinatario: input.destinatario } : {}),
      ...(input.destinatarios !== undefined
        ? { destinatarios: input.destinatarios.map((item) => ({ nome: item.nome })) }
        : {}),
    });
    res.status(200).json(result);
  } catch (error) {
    handleAiError(res, error);
  }
};

export const consolidateAiComments = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = requireInsightsRole(req, res);
  if (!userId) return;
  const contractId = parsePositiveInt(req.params.contractId);
  if (!contractId) {
    res.status(400).json({ error: 'contractId inválido.' });
    return;
  }
  try {
    const input = consolidateCommentsSchema.parse(req.body ?? {});
    const result = await AiInsightsService.consolidateComments(
      contractId,
      userId,
      input.revisionId
    );
    res.status(200).json(result);
  } catch (error) {
    handleAiError(res, error);
  }
};

export const queryAiCopilot = async (req: AuthRequest, res: Response): Promise<void> => {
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
    const input = copilotQuerySchema.parse(req.body ?? {});
    const result = await AiInsightsService.copilot(contractId, req.userId, {
      question: input.question,
    });
    res.status(200).json(result);
  } catch (error) {
    handleAiError(res, error);
  }
};
