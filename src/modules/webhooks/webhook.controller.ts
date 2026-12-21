import { Response } from 'express';
import type { AuthRequest } from '../../middlewares/auth.middleware';
import {
  WebhookDeliveryConflictError,
  WebhookDeliveryNotFoundError,
  WebhookNotFoundError,
  WebhookService,
  WebhookValidationError,
} from './webhook.service';
import { createWebhookSchema, updateWebhookSchema } from './webhook.schemas';

const MANAGE_ROLES = ['GESTOR', 'COORDENADOR'];

function requireManager(req: AuthRequest, res: Response): number | null {
  if (!req.userId) {
    res.status(401).json({ error: 'Usuário não autenticado.' });
    return null;
  }
  if (!req.contractRole || !MANAGE_ROLES.includes(req.contractRole)) {
    res.status(403).json({
      error: 'Acesso negado: apenas Gestores ou Coordenadores podem gerenciar webhooks.',
      code: 'WEBHOOK_MANAGE_FORBIDDEN',
    });
    return null;
  }
  return req.userId;
}

function parsePositiveInt(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function handleError(res: Response, error: unknown): void {
  if (error instanceof WebhookNotFoundError) {
    res.status(404).json({ error: error.message, code: error.code });
    return;
  }
  if (error instanceof WebhookDeliveryNotFoundError) {
    res.status(404).json({ error: error.message, code: error.code });
    return;
  }
  if (error instanceof WebhookValidationError) {
    res.status(400).json({ error: error.message, code: error.code });
    return;
  }
  if (error instanceof WebhookDeliveryConflictError) {
    res.status(409).json({ error: error.message, code: error.code });
    return;
  }
  const zodIssues = (error as { issues?: unknown })?.issues;
  if (zodIssues) {
    res.status(400).json({ error: 'Dados inválidos.', issues: zodIssues });
    return;
  }
  console.error('[WebhookController] Erro inesperado:', error);
  res.status(500).json({ error: 'Erro interno ao processar webhooks.' });
}

export const listWebhooks = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = requireManager(req, res);
  if (!userId) return;
  const contractId = parsePositiveInt(req.params.contractId);
  if (!contractId) {
    res.status(400).json({ error: 'contractId inválido.' });
    return;
  }
  try {
    const webhooks = await WebhookService.listWebhooks(contractId);
    res.status(200).json({ webhooks });
  } catch (error) {
    handleError(res, error);
  }
};

export const createWebhook = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = requireManager(req, res);
  if (!userId) return;
  const contractId = parsePositiveInt(req.params.contractId);
  if (!contractId) {
    res.status(400).json({ error: 'contractId inválido.' });
    return;
  }
  try {
    const input = createWebhookSchema.parse(req.body ?? {});
    const result = await WebhookService.createWebhook(contractId, userId, input);
    res.status(201).json(result);
  } catch (error) {
    handleError(res, error);
  }
};

export const updateWebhook = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = requireManager(req, res);
  if (!userId) return;
  const contractId = parsePositiveInt(req.params.contractId);
  const webhookId = parsePositiveInt(req.params.webhookId);
  if (!contractId || !webhookId) {
    res.status(400).json({ error: 'Parâmetros inválidos.' });
    return;
  }
  try {
    const input = updateWebhookSchema.parse(req.body ?? {});
    const webhook = await WebhookService.updateWebhook(contractId, webhookId, userId, input);
    res.status(200).json({ webhook });
  } catch (error) {
    handleError(res, error);
  }
};

export const deleteWebhook = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = requireManager(req, res);
  if (!userId) return;
  const contractId = parsePositiveInt(req.params.contractId);
  const webhookId = parsePositiveInt(req.params.webhookId);
  if (!contractId || !webhookId) {
    res.status(400).json({ error: 'Parâmetros inválidos.' });
    return;
  }
  try {
    await WebhookService.deleteWebhook(contractId, webhookId, userId);
    res.status(204).send();
  } catch (error) {
    handleError(res, error);
  }
};

export const rotateWebhookSecret = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = requireManager(req, res);
  if (!userId) return;
  const contractId = parsePositiveInt(req.params.contractId);
  const webhookId = parsePositiveInt(req.params.webhookId);
  if (!contractId || !webhookId) {
    res.status(400).json({ error: 'Parâmetros inválidos.' });
    return;
  }
  try {
    const result = await WebhookService.rotateSecret(contractId, webhookId, userId);
    res.status(200).json(result);
  } catch (error) {
    handleError(res, error);
  }
};

export const listWebhookDeliveries = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = requireManager(req, res);
  if (!userId) return;
  const contractId = parsePositiveInt(req.params.contractId);
  const webhookId = parsePositiveInt(req.params.webhookId);
  if (!contractId || !webhookId) {
    res.status(400).json({ error: 'Parâmetros inválidos.' });
    return;
  }
  const limitRaw = req.query.limit ? Number(req.query.limit) : 50;
  const limit = Number.isFinite(limitRaw) ? limitRaw : 50;
  try {
    const deliveries = await WebhookService.listDeliveries(contractId, webhookId, limit);
    res.status(200).json({ deliveries });
  } catch (error) {
    handleError(res, error);
  }
};

export const retryWebhookDelivery = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = requireManager(req, res);
  if (!userId) return;
  const contractId = parsePositiveInt(req.params.contractId);
  const deliveryId = typeof req.params.deliveryId === 'string' ? req.params.deliveryId : '';
  if (!contractId || !deliveryId) {
    res.status(400).json({ error: 'Parâmetros inválidos.' });
    return;
  }
  try {
    const delivery = await WebhookService.retryDelivery(contractId, deliveryId, userId);
    res.status(202).json({ delivery });
  } catch (error) {
    handleError(res, error);
  }
};
