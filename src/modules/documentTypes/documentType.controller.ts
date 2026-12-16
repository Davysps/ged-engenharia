import { Response } from 'express';
import type { AuthRequest } from '../../middlewares/auth.middleware';
import {
  DocumentTypeService,
  DocumentTypeAccessDeniedError,
  DocumentTypeNotFoundError,
  DocumentTypeCodigoConflictError,
  DocumentTypeInUseError,
} from './documentType.service';
import {
  contractIdQuerySchema,
  createDocumentTypeSchema,
  documentTypeIdParamSchema,
  updateDocumentTypeSchema,
} from './documentType.schemas';

/**
 * Controller de Tipos de Documento (Fase 3.2 — Document Control 2.0).
 * Mantém-se fino: valida autenticação, valida payloads com Zod e delega ao service.
 */

function sendZodError(res: Response, error: unknown): boolean {
  const issues = (error as { issues?: unknown })?.issues;
  if (issues) {
    res.status(400).json({ error: 'Dados inválidos.', issues });
    return true;
  }
  return false;
}

function requireUserId(req: AuthRequest, res: Response): number | null {
  if (!req.userId) {
    res.status(401).json({ error: 'Usuário não autenticado.' });
    return null;
  }
  return req.userId;
}

export const listDocumentTypes = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = requireUserId(req, res);
  if (userId === null) return;

  try {
    const { contractId } = contractIdQuerySchema.parse(req.query);
    const documentTypes = await DocumentTypeService.list(contractId, userId);
    res.status(200).json({ documentTypes });
  } catch (error) {
    if (sendZodError(res, error)) return;
    if (error instanceof DocumentTypeAccessDeniedError) {
      res.status(403).json({ error: error.message });
      return;
    }
    console.error('[DocumentTypeController] Erro em list:', error);
    res.status(500).json({ error: 'Erro interno ao listar tipos de documento.' });
  }
};

export const getDocumentType = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = requireUserId(req, res);
  if (userId === null) return;

  try {
    const { contractId } = contractIdQuerySchema.parse(req.query);
    const { documentTypeId } = documentTypeIdParamSchema.parse(req.params);
    const documentType = await DocumentTypeService.getById(
      contractId,
      userId,
      documentTypeId
    );
    res.status(200).json(documentType);
  } catch (error) {
    if (sendZodError(res, error)) return;
    if (error instanceof DocumentTypeAccessDeniedError) {
      res.status(403).json({ error: error.message });
      return;
    }
    if (error instanceof DocumentTypeNotFoundError) {
      res.status(404).json({ error: error.message });
      return;
    }
    console.error('[DocumentTypeController] Erro em getById:', error);
    res.status(500).json({ error: 'Erro interno ao buscar tipo de documento.' });
  }
};

export const createDocumentType = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = requireUserId(req, res);
  if (userId === null) return;

  try {
    const { contractId } = contractIdQuerySchema.parse(req.query);
    const input = createDocumentTypeSchema.parse(req.body);
    const documentType = await DocumentTypeService.create(contractId, userId, input);
    res.status(201).json(documentType);
  } catch (error) {
    if (sendZodError(res, error)) return;
    if (error instanceof DocumentTypeAccessDeniedError) {
      res.status(403).json({ error: error.message });
      return;
    }
    if (error instanceof DocumentTypeCodigoConflictError) {
      res.status(409).json({
        error: error.message,
        code: 'DOCUMENT_TYPE_CODE_ALREADY_EXISTS',
      });
      return;
    }
    console.error('[DocumentTypeController] Erro em create:', error);
    res.status(500).json({ error: 'Erro interno ao criar tipo de documento.' });
  }
};

export const updateDocumentType = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = requireUserId(req, res);
  if (userId === null) return;

  try {
    const { contractId } = contractIdQuerySchema.parse(req.query);
    const { documentTypeId } = documentTypeIdParamSchema.parse(req.params);
    const input = updateDocumentTypeSchema.parse(req.body);
    const documentType = await DocumentTypeService.update(
      contractId,
      userId,
      documentTypeId,
      input
    );
    res.status(200).json(documentType);
  } catch (error) {
    if (sendZodError(res, error)) return;
    if (error instanceof DocumentTypeAccessDeniedError) {
      res.status(403).json({ error: error.message });
      return;
    }
    if (error instanceof DocumentTypeNotFoundError) {
      res.status(404).json({ error: error.message });
      return;
    }
    if (error instanceof DocumentTypeCodigoConflictError) {
      res.status(409).json({
        error: error.message,
        code: 'DOCUMENT_TYPE_CODE_ALREADY_EXISTS',
      });
      return;
    }
    console.error('[DocumentTypeController] Erro em update:', error);
    res.status(500).json({ error: 'Erro interno ao atualizar tipo de documento.' });
  }
};

export const deleteDocumentType = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = requireUserId(req, res);
  if (userId === null) return;

  try {
    const { contractId } = contractIdQuerySchema.parse(req.query);
    const { documentTypeId } = documentTypeIdParamSchema.parse(req.params);
    const documentType = await DocumentTypeService.remove(
      contractId,
      userId,
      documentTypeId
    );
    res.status(200).json(documentType);
  } catch (error) {
    if (sendZodError(res, error)) return;
    if (error instanceof DocumentTypeAccessDeniedError) {
      res.status(403).json({ error: error.message });
      return;
    }
    if (error instanceof DocumentTypeNotFoundError) {
      res.status(404).json({ error: error.message });
      return;
    }
    if (error instanceof DocumentTypeInUseError) {
      res.status(409).json({
        error: error.message,
        code: 'DOCUMENT_TYPE_IN_USE',
      });
      return;
    }
    console.error('[DocumentTypeController] Erro em remove:', error);
    res.status(500).json({ error: 'Erro interno ao remover tipo de documento.' });
  }
};
