import { Response } from 'express';
import type { AuthRequest } from '../../middlewares/auth.middleware';
import { prisma } from '../../prisma';
import { collaborationHub, createCollaborationClientId } from './collaborationHub';
import { CollaborationError, CollaborationService } from './collaboration.service';
import { collaborationCommentBodySchema, collaborationCommentPatchSchema, collaborationListQuerySchema } from './collaboration.schemas';

const WRITE_ROLES = ['GESTOR', 'COORDENADOR', 'ENGENHEIRO', 'PLANEJADOR', 'DOC_CONTROL'];

function requireAuth(req: AuthRequest, res: Response): number | null {
  if (!req.userId) {
    res.status(401).json({ error: 'Usuário não autenticado.' });
    return null;
  }
  return req.userId;
}

function parseContractId(req: AuthRequest, res: Response): number | null {
  const contractId = Number(req.params.contractId ?? req.contractId);
  if (!Number.isInteger(contractId) || contractId <= 0) {
    res.status(400).json({ error: 'contractId inválido.', code: 'COLLAB_INVALID' });
    return null;
  }
  return contractId;
}

function canWrite(role: string | undefined): boolean {
  return !!role && WRITE_ROLES.includes(role);
}

function handleError(res: Response, error: unknown): void {
  if (error instanceof CollaborationError) {
    res.status(error.status).json({ error: error.message, code: error.code });
    return;
  }
  const zodIssues = (error as { issues?: unknown })?.issues;
  if (zodIssues) {
    res.status(400).json({ error: 'Dados inválidos.', code: 'COLLAB_INVALID', issues: zodIssues });
    return;
  }
  console.error('[Collaboration] Erro inesperado:', error);
  res.status(500).json({ error: 'Erro interno na colaboração.', code: 'COLLAB_INTERNAL_ERROR' });
}

export const listCollaborationComments = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = requireAuth(req, res);
  if (!userId) return;
  const contractId = parseContractId(req, res);
  if (!contractId) return;
  try {
    const query = collaborationListQuerySchema.parse(req.query);
    const comments = await CollaborationService.list({
      contractId,
      documentId: query.documentId,
      ...(query.revisionId !== undefined ? { revisionId: query.revisionId } : {}),
    });
    res.status(200).json({ comments });
  } catch (error) {
    handleError(res, error);
  }
};

export const createCollaborationComment = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = requireAuth(req, res);
  if (!userId) return;
  const contractId = parseContractId(req, res);
  if (!contractId) return;
  if (!canWrite(req.contractRole)) {
    res.status(403).json({ error: 'Apenas membros internos do contrato podem comentar.', code: 'COLLAB_FORBIDDEN' });
    return;
  }
  try {
    const query = collaborationListQuerySchema.pick({ documentId: true }).parse(req.query);
    const body = collaborationCommentBodySchema.parse(req.body ?? {});
    const comment = await CollaborationService.create({
      contractId,
      documentId: query.documentId,
      revisionId: body.revisionId ?? null,
      authorId: userId,
      body: body.body,
      ipAddress: req.ip ?? null,
    });
    res.status(201).json({ comment });
  } catch (error) {
    handleError(res, error);
  }
};

export const updateCollaborationComment = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = requireAuth(req, res);
  if (!userId) return;
  const contractId = parseContractId(req, res);
  if (!contractId) return;
  const commentId = Number(req.params.commentId);
  if (!Number.isInteger(commentId) || commentId <= 0) {
    res.status(400).json({ error: 'commentId inválido.', code: 'COLLAB_INVALID' });
    return;
  }
  try {
    const body = collaborationCommentPatchSchema.parse(req.body ?? {});
    const comment = await CollaborationService.update({
      contractId,
      commentId,
      actorId: userId,
      contractRole: req.contractRole,
      ...(body.body !== undefined ? { body: body.body } : {}),
      ...(body.resolved !== undefined ? { resolved: body.resolved } : {}),
      ipAddress: req.ip ?? null,
    });
    res.status(200).json({ comment });
  } catch (error) {
    handleError(res, error);
  }
};

export const deleteCollaborationComment = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = requireAuth(req, res);
  if (!userId) return;
  const contractId = parseContractId(req, res);
  if (!contractId) return;
  const commentId = Number(req.params.commentId);
  if (!Number.isInteger(commentId) || commentId <= 0) {
    res.status(400).json({ error: 'commentId inválido.', code: 'COLLAB_INVALID' });
    return;
  }
  try {
    const deleted = await CollaborationService.remove({
      contractId,
      commentId,
      actorId: userId,
      contractRole: req.contractRole,
      ipAddress: req.ip ?? null,
    });
    res.status(200).json({ deleted: true, commentId: deleted.id });
  } catch (error) {
    handleError(res, error);
  }
};

export const streamCollaborationEvents = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = requireAuth(req, res);
  if (!userId) return;
  const contractId = parseContractId(req, res);
  if (!contractId) return;

  let query: { documentId: number };
  try {
    query = collaborationListQuerySchema.pick({ documentId: true }).parse(req.query);
  } catch (error) {
    handleError(res, error);
    return;
  }

  // garante que documento pertence ao contrato antes de abrir stream
  const document = await prisma.document.findFirst({
    where: { id: query.documentId, contractId },
    select: { id: true },
  });
  if (!document) {
    res.status(404).json({ error: 'Documento não encontrado neste contrato.', code: 'COLLAB_DOCUMENT_NOT_FOUND' });
    return;
  }

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { nome: true, email: true } });
  const userName = user?.nome || user?.email || `Usuário ${userId}`;

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  const heartbeatRaw = Number(process.env.SSE_HEARTBEAT_MS ?? '25000');
  const heartbeatMs = Number.isFinite(heartbeatRaw) && heartbeatRaw >= 100 ? heartbeatRaw : 25_000;
  const clientId = createCollaborationClientId();
  const connectedAt = new Date().toISOString();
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

  unsubscribe = collaborationHub.subscribe({
    id: clientId,
    userId,
    userName,
    contractId,
    documentId: query.documentId,
    connectedAt,
    send,
    heartbeat,
    close: cleanup,
  });

  send('ready', {
    connectionId: clientId,
    contractId,
    documentId: query.documentId,
    connectedAt,
  });
  // presence.updated is emitted by hub on subscribe; also send current snapshot for this client
  send('presence.updated', {
    contractId,
    documentId: query.documentId,
    users: collaborationHub.presence(contractId, query.documentId),
  });

  req.on('close', cleanup);
  res.on('close', cleanup);
};

