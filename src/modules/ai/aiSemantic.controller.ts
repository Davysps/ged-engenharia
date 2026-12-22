import { Response } from 'express';
import type { AuthRequest } from '../../middlewares/auth.middleware';
import { handleAiError } from './ai.controller';
import { AiSemanticService } from './aiSemantic.service';
import { askAiSchema, indexAiRevisionSchema, semanticSearchSchema } from './ai.schemas';

const SEMANTIC_INDEXER_ROLES = ['GESTOR', 'COORDENADOR', 'ENGENHEIRO', 'DOC_CONTROL'];

function requireSemanticIndexer(req: AuthRequest, res: Response): number | null {
  if (!req.userId) {
    res.status(401).json({ error: 'Usuário não autenticado.' });
    return null;
  }
  if (!req.contractRole || !SEMANTIC_INDEXER_ROLES.includes(req.contractRole)) {
    res.status(403).json({
      error: 'Acesso negado: apenas papéis internos autorizados podem indexar documentos.',
      code: 'AI_SEMANTIC_FORBIDDEN',
    });
    return null;
  }
  return req.userId;
}

function parsePositiveInt(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export const indexAiRevision = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = requireSemanticIndexer(req, res);
  if (!userId) return;
  const contractId = parsePositiveInt(req.params.contractId);
  if (!contractId) {
    res.status(400).json({ error: 'contractId inválido.' });
    return;
  }
  try {
    const input = indexAiRevisionSchema.parse(req.body ?? {});
    const result = await AiSemanticService.indexRevision(contractId, input.revisionId, userId);
    res.status(201).json(result);
  } catch (error) {
    handleAiError(res, error);
  }
};

export const searchAiSemantic = async (req: AuthRequest, res: Response): Promise<void> => {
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
    const input = semanticSearchSchema.parse(req.body ?? {});
    const result = await AiSemanticService.search(contractId, req.userId, {
      query: input.query,
      ...(input.limit !== undefined ? { limit: input.limit } : {}),
      ...(input.documentId !== undefined ? { documentId: input.documentId } : {}),
      ...(input.revisionId !== undefined ? { revisionId: input.revisionId } : {}),
      ...(input.minSimilarity !== undefined ? { minSimilarity: input.minSimilarity } : {}),
    });
    res.status(200).json(result);
  } catch (error) {
    handleAiError(res, error);
  }
};

export const askAiSemantic = async (req: AuthRequest, res: Response): Promise<void> => {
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
    const input = askAiSchema.parse(req.body ?? {});
    const result = await AiSemanticService.ask(contractId, req.userId, {
      question: input.question,
      ...(input.limit !== undefined ? { limit: input.limit } : {}),
      ...(input.documentId !== undefined ? { documentId: input.documentId } : {}),
      ...(input.revisionId !== undefined ? { revisionId: input.revisionId } : {}),
      ...(input.minSimilarity !== undefined ? { minSimilarity: input.minSimilarity } : {}),
    });
    res.status(200).json(result);
  } catch (error) {
    handleAiError(res, error);
  }
};
