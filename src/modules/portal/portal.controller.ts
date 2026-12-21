import { Response } from 'express';
import type { AuthRequest } from '../../middlewares/auth.middleware';
import { prisma } from '../../prisma';
import { runWithTenant } from '../../lib/tenantContext';
import { resolveApprovalClientScope } from '../../lib/db/adminBootstrap';
import { PortalError, PortalService } from './portal.service';
import { handleApprovalAction } from '../approvals/approval.controller';
import { acknowledgeTransmittalSchema } from '../transmittals/transmittal.schemas';
import { createSseClientId, sseHub } from './sseHub';

function respondPortalError(res: Response, error: unknown): boolean {
  if (error instanceof PortalError) {
    res.status(error.status).json({ error: error.message, code: error.code });
    return true;
  }
  return false;
}

/**
 * GET /portal/contracts
 * Exclusivo do ator externo (`User.isClient = true`). Lista os clientes e
 * contratos aos quais ele tem `ClientMembership`, sem expor dados internos.
 */
export const listPortalContracts = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = req.userId;
  if (!userId) {
    res.status(401).json({ error: 'Usuário não autenticado.' });
    return;
  }

  try {
    const isClient = await PortalService.isClientUser(userId);
    if (!isClient) {
      res.status(403).json({
        error: 'Este recurso é exclusivo do portal do cliente.',
        code: 'PORTAL_ONLY_FOR_CLIENTS',
      });
      return;
    }

    const clients = await PortalService.listClientContracts(userId);
    res.status(200).json({ clients });
  } catch (error) {
    console.error('[Portal] Erro ao listar contratos do cliente:', error);
    res.status(500).json({ error: 'Erro ao carregar o portal do cliente.' });
  }
};

/**
 * GET /portal/inbox
 * Caixa de entrada do cliente: pendências de análise (estágio CLIENTE) e
 * GRDs aguardando acknowledgment pelo e-mail do usuário. Nunca expõe
 * carimbos internos (VERIFICACAO/APROVACAO).
 */
export const listPortalInbox = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = req.userId;
  if (!userId) {
    res.status(401).json({ error: 'Usuário não autenticado.' });
    return;
  }
  try {
    const inbox = await PortalService.listInbox(userId);
    res.status(200).json(inbox);
  } catch (error) {
    if (respondPortalError(res, error)) return;
    console.error('[Portal] Erro ao carregar caixa de entrada:', error);
    res.status(500).json({ error: 'Erro ao carregar a caixa de entrada.' });
  }
};

/**
 * GET /portal/documents/:documentId
 * Revisão de documento pelo portal. Retorna apenas documentos com carimbo
 * CLIENTE e já sanitizados pelo DocumentService (sem carimbos internos).
 */
export const getPortalDocument = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = req.userId;
  if (!userId) {
    res.status(401).json({ error: 'Usuário não autenticado.' });
    return;
  }
  const documentId = Number(req.params.documentId);
  if (!Number.isInteger(documentId) || documentId <= 0) {
    res.status(400).json({ error: 'Identificador de documento inválido.' });
    return;
  }
  try {
    const document = await PortalService.getPortalDocument(userId, documentId);
    if (!document) {
      res.status(404).json({
        error: 'Documento não encontrado ou não disponível para análise no portal.',
        code: 'PORTAL_DOCUMENT_NOT_FOUND',
      });
      return;
    }
    res.status(200).json(document);
  } catch (error) {
    if (respondPortalError(res, error)) return;
    console.error('[Portal] Erro ao carregar documento:', error);
    res.status(500).json({ error: 'Erro ao carregar o documento.' });
  }
};

/**
 * POST /portal/approvals/:id/action
 * Ciência do cliente (aprovação/reprovação) no carimbo de estágio CLIENTE.
 * Exige ClientMembership com papel CLIENT_ADMIN ou CLIENT_REVIEWER no cliente
 * dono do contrato; CLIENT_VIEWER é somente leitura. Delega a máquina de
 * estados canônica de aprovações após a checagem de escopo/papel.
 */
export const decidePortalApproval = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = req.userId;
  if (!userId) {
    res.status(401).json({ error: 'Usuário não autenticado.' });
    return;
  }
  const approvalId = Number(req.params.id);
  if (!Number.isInteger(approvalId) || approvalId <= 0) {
    res.status(400).json({ error: 'ID de aprovação inválido.' });
    return;
  }

  try {
    const scope = await resolveApprovalClientScope(approvalId);
    if (!scope) {
      res.status(404).json({ error: 'Fluxo de aprovação não encontrado.' });
      return;
    }

    await runWithTenant(
      { userId, contractId: scope.contractId, organizationId: scope.organizationId },
      async () => {
        const actor = await PortalService.getActor(userId);
        if (!actor || !actor.isClient) {
          throw new PortalError(
            403,
            'PORTAL_ONLY_FOR_CLIENTS',
            'Este recurso é exclusivo do portal do cliente.'
          );
        }
        const membership = await prisma.clientMembership.findFirst({
          where: { userId, clientId: scope.clientId },
          select: { role: true },
        });
        if (!membership) {
          throw new PortalError(
            403,
            'CLIENT_MEMBERSHIP_REQUIRED',
            'Acesso negado: você não é membro deste cliente.'
          );
        }
        if (!['CLIENT_ADMIN', 'CLIENT_REVIEWER'].includes(membership.role)) {
          throw new PortalError(
            403,
            'CLIENT_VIEWER_READ_ONLY',
            'Seu perfil no portal é somente leitura; não é permitido registrar decisões.'
          );
        }
        const workflow = await prisma.approvalWorkflow.findUnique({
          where: { id: approvalId },
          select: { stage: true, status: true },
        });
        if (!workflow) {
          throw new PortalError(404, 'APPROVAL_NOT_FOUND', 'Fluxo de aprovação não encontrado.');
        }
        if (workflow.stage !== 'CLIENTE') {
          throw new PortalError(
            403,
            'PORTAL_ONLY_CLIENT_STAGE',
            'Somente carimbos de Análise do Cliente podem ser decididos pelo portal.'
          );
        }
        if (workflow.status !== 'PENDENTE') {
          throw new PortalError(
            409,
            'APPROVAL_ALREADY_PROCESSED',
            'Este carimbo já foi processado anteriormente.'
          );
        }
      }
    );

    req.params.id = String(approvalId);
    await handleApprovalAction(req, res);
  } catch (error) {
    if (respondPortalError(res, error)) return;
    console.error('[Portal] Erro ao registrar decisão do cliente:', error);
    res.status(500).json({ error: 'Erro ao registrar a decisão do cliente.' });
  }
};

/**
 * POST /portal/inbox/grd/:recipientId/acknowledge
 * Ciência de recebimento de GRD no portal (destinatário com e-mail igual ao
 * do usuário autenticado e papel de decisão no cliente).
 */
export const acknowledgePortalGrd = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = req.userId;
  if (!userId) {
    res.status(401).json({ error: 'Usuário não autenticado.' });
    return;
  }
  const recipientId = Number(req.params.recipientId);
  if (!Number.isInteger(recipientId) || recipientId <= 0) {
    res.status(400).json({ error: 'Identificador de destinatário inválido.' });
    return;
  }
  const parsed = acknowledgeTransmittalSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues.map((issue) => issue.message).join('; ') || 'Payload inválido.',
    });
    return;
  }

  try {
    const result = await PortalService.acknowledgeGrdRecipient(
      userId,
      recipientId,
      parsed.data,
      req.ip ?? null
    );
    res.status(200).json({
      message: 'Recebimento confirmado com sucesso.',
      ...result,
    });
  } catch (error) {
    if (respondPortalError(res, error)) return;
    console.error('[Portal] Erro ao confirmar recebimento de GRD:', error);
    res.status(500).json({ error: 'Erro ao confirmar recebimento da GRD.' });
  }
};

/**
 * GET /portal/events
 * Stream SSE autenticado (Authorization: Bearer) para atualizações de
 * pendências/GRD. Cada conexão só recebe eventos dos contratos que o ator
 * externo pode acessar (ClientMembership).
 */
export const streamPortalEvents = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = req.userId;
  if (!userId) {
    res.status(401).json({ error: 'Usuário não autenticado.' });
    return;
  }

  try {
    const actor = await PortalService.getActor(userId);
    if (!actor || !actor.isClient) {
      res.status(403).json({
        error: 'Este recurso é exclusivo do portal do cliente.',
        code: 'PORTAL_ONLY_FOR_CLIENTS',
      });
      return;
    }

    const contractIds = await PortalService.listClientContractIds(userId);

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    const heartbeatRaw = Number(process.env.SSE_HEARTBEAT_MS ?? '25000');
    const heartbeatMs = Number.isFinite(heartbeatRaw) && heartbeatRaw >= 100 ? heartbeatRaw : 25_000;
    const clientId = createSseClientId();
    let closed = false;
    let interval: ReturnType<typeof setInterval> | null = null;
    let unsubscribe: () => void = () => {};

    const write = (chunk: string) => {
      if (closed || res.writableEnded) return;
      try {
        res.write(chunk);
      } catch {
        // conexão encerrada pelo cliente
      }
    };
    const send = (event: string, data: unknown) => {
      write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    const heartbeat = () => write(`: heartbeat ${Date.now()}\n\n`);

    const cleanup = () => {
      if (closed) return;
      closed = true;
      if (interval) clearInterval(interval);
      unsubscribe();
      if (!res.writableEnded) {
        try {
          res.end();
        } catch {
          // ignore
        }
      }
    };

    interval = setInterval(heartbeat, heartbeatMs);
    if (typeof interval.unref === 'function') interval.unref();

    unsubscribe = sseHub.subscribe({
      id: clientId,
      userId,
      organizationId: 0,
      contractIds: new Set(contractIds),
      send,
      heartbeat,
      close: cleanup,
    });

    send('ready', {
      connectionId: clientId,
      contractIds,
      connectedAt: new Date().toISOString(),
    });

    req.on('close', cleanup);
    res.on('close', cleanup);
  } catch (error) {
    if (respondPortalError(res, error)) return;
    console.error('[Portal] Erro ao abrir stream SSE:', error);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Erro ao abrir stream de eventos.' });
    } else {
      res.end();
    }
  }
};
