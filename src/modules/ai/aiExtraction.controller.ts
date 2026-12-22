import { Response } from 'express';
import type { AuthRequest } from '../../middlewares/auth.middleware';
import { handleAiError } from './ai.controller';
import { AiExtractionService } from './aiExtraction.service';
import {
  acceptAiExtractionSchema,
  createAiExtractionSchema,
  listAiExtractionsQuerySchema,
  rejectAiExtractionSchema,
} from './ai.schemas';

const EXTRACTION_EDITOR_ROLES = ['GESTOR', 'COORDENADOR', 'ENGENHEIRO', 'DOC_CONTROL'];

function requireExtractionEditor(req: AuthRequest, res: Response): number | null {
  if (!req.userId) {
    res.status(401).json({ error: 'Usuário não autenticado.' });
    return null;
  }
  if (!req.contractRole || !EXTRACTION_EDITOR_ROLES.includes(req.contractRole)) {
    res.status(403).json({
      error: 'Acesso negado: apenas papéis internos autorizados podem gerar ou revisar extrações.',
      code: 'AI_EXTRACTION_FORBIDDEN',
    });
    return null;
  }
  return req.userId;
}

function parsePositiveInt(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export const createAiExtraction = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = requireExtractionEditor(req, res);
  if (!userId) return;
  const contractId = parsePositiveInt(req.params.contractId);
  if (!contractId) {
    res.status(400).json({ error: 'contractId inválido.' });
    return;
  }
  try {
    const input = createAiExtractionSchema.parse(req.body ?? {});
    const result = await AiExtractionService.createExtraction(contractId, userId, input.revisionId);
    res.status(201).json(result);
  } catch (error) {
    handleAiError(res, error);
  }
};

export const listAiExtractions = async (req: AuthRequest, res: Response): Promise<void> => {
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
    const query = listAiExtractionsQuerySchema.parse(req.query ?? {});
    const result = await AiExtractionService.listExtractions(contractId, {
      ...(query.limit !== undefined ? { limit: query.limit } : {}),
      ...(query.offset !== undefined ? { offset: query.offset } : {}),
      ...(query.status !== undefined ? { status: query.status } : {}),
      ...(query.documentId !== undefined ? { documentId: query.documentId } : {}),
      ...(query.revisionId !== undefined ? { revisionId: query.revisionId } : {}),
    });
    res.status(200).json(result);
  } catch (error) {
    handleAiError(res, error);
  }
};

export const getAiExtraction = async (req: AuthRequest, res: Response): Promise<void> => {
  if (!req.userId) {
    res.status(401).json({ error: 'Usuário não autenticado.' });
    return;
  }
  const contractId = parsePositiveInt(req.params.contractId);
  const extractionId = parsePositiveInt(req.params.extractionId);
  if (!contractId || !extractionId) {
    res.status(400).json({ error: 'Parâmetros inválidos.' });
    return;
  }
  try {
    const suggestion = await AiExtractionService.getExtraction(contractId, extractionId);
    res.status(200).json({ suggestion });
  } catch (error) {
    handleAiError(res, error);
  }
};

export const acceptAiExtraction = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = requireExtractionEditor(req, res);
  if (!userId) return;
  const contractId = parsePositiveInt(req.params.contractId);
  const extractionId = parsePositiveInt(req.params.extractionId);
  if (!contractId || !extractionId) {
    res.status(400).json({ error: 'Parâmetros inválidos.' });
    return;
  }
  try {
    const input = acceptAiExtractionSchema.parse(req.body ?? {});
    const result = await AiExtractionService.acceptExtraction(
      contractId,
      extractionId,
      userId,
      input
    );
    res.status(200).json(result);
  } catch (error) {
    handleAiError(res, error);
  }
};

export const rejectAiExtraction = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = requireExtractionEditor(req, res);
  if (!userId) return;
  const contractId = parsePositiveInt(req.params.contractId);
  const extractionId = parsePositiveInt(req.params.extractionId);
  if (!contractId || !extractionId) {
    res.status(400).json({ error: 'Parâmetros inválidos.' });
    return;
  }
  try {
    const input = rejectAiExtractionSchema.parse(req.body ?? {});
    const suggestion = await AiExtractionService.rejectExtraction(
      contractId,
      extractionId,
      userId,
      input
    );
    res.status(200).json({ suggestion });
  } catch (error) {
    handleAiError(res, error);
  }
};
