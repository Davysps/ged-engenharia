import { Response } from 'express';
import { z } from 'zod';
import type { AuthRequest } from '../../middlewares/auth.middleware';
import {
  WorkflowTemplateService,
  WorkflowTemplateAccessDeniedError,
  WorkflowTemplateNotFoundError,
  WorkflowTemplateNameConflictError,
} from './workflowTemplate.service';
import {
  createWorkflowTemplateSchema,
  updateWorkflowTemplateSchema,
} from './workflowTemplate.schemas';

const contractIdQuerySchema = z.object({
  contractId: z.coerce.number().int().positive({
    message: 'O parâmetro contractId é obrigatório e deve ser um número positivo.',
  }),
});

const templateIdParamSchema = z.object({
  templateId: z.coerce.number().int().positive({
    message: 'O parâmetro templateId deve ser um número positivo.',
  }),
});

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

function handleError(res: Response, error: unknown, context: string): void {
  if (sendZodError(res, error)) return;
  if (error instanceof WorkflowTemplateAccessDeniedError) {
    res.status(403).json({ error: error.message });
    return;
  }
  if (error instanceof WorkflowTemplateNotFoundError) {
    res.status(404).json({ error: error.message });
    return;
  }
  if (error instanceof WorkflowTemplateNameConflictError) {
    res.status(409).json({
      error: error.message,
      code: 'WORKFLOW_TEMPLATE_NAME_ALREADY_EXISTS',
    });
    return;
  }
  console.error(`[WorkflowTemplateController] Erro em ${context}:`, error);
  res.status(500).json({ error: 'Erro interno ao processar template de workflow.' });
}

export const listWorkflowTemplates = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = requireUserId(req, res);
  if (userId === null) return;
  try {
    const { contractId } = contractIdQuerySchema.parse(req.query);
    const templates = await WorkflowTemplateService.list(contractId, userId);
    res.status(200).json({ templates });
  } catch (error) {
    handleError(res, error, 'list');
  }
};

export const getWorkflowTemplate = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = requireUserId(req, res);
  if (userId === null) return;
  try {
    const { contractId } = contractIdQuerySchema.parse(req.query);
    const { templateId } = templateIdParamSchema.parse(req.params);
    const template = await WorkflowTemplateService.getById(contractId, userId, templateId);
    res.status(200).json(template);
  } catch (error) {
    handleError(res, error, 'get');
  }
};

export const createWorkflowTemplate = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = requireUserId(req, res);
  if (userId === null) return;
  try {
    const { contractId } = contractIdQuerySchema.parse(req.query);
    const input = createWorkflowTemplateSchema.parse(req.body);
    const template = await WorkflowTemplateService.create(contractId, userId, input);
    res.status(201).json(template);
  } catch (error) {
    handleError(res, error, 'create');
  }
};

export const updateWorkflowTemplate = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = requireUserId(req, res);
  if (userId === null) return;
  try {
    const { contractId } = contractIdQuerySchema.parse(req.query);
    const { templateId } = templateIdParamSchema.parse(req.params);
    const input = updateWorkflowTemplateSchema.parse(req.body);
    const template = await WorkflowTemplateService.update(contractId, userId, templateId, input);
    res.status(200).json(template);
  } catch (error) {
    handleError(res, error, 'update');
  }
};

export const deleteWorkflowTemplate = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = requireUserId(req, res);
  if (userId === null) return;
  try {
    const { contractId } = contractIdQuerySchema.parse(req.query);
    const { templateId } = templateIdParamSchema.parse(req.params);
    const template = await WorkflowTemplateService.remove(contractId, userId, templateId);
    res.status(200).json(template);
  } catch (error) {
    handleError(res, error, 'delete');
  }
};
