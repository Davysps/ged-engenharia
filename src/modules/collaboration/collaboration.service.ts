import type { CollaborationCommentStatus, Prisma } from '@prisma/client';
import { prisma } from '../../prisma';
import { AuditService } from '../audit/audit.service';
import { collaborationHub } from './collaborationHub';

export class CollaborationError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'CollaborationError';
    this.status = status;
    this.code = code;
  }
}

const COMMENT_INCLUDE = {
  author: { select: { id: true, nome: true, email: true } },
  resolvedBy: { select: { id: true, nome: true } },
} satisfies Prisma.CollaborationCommentInclude;

export type CollaborationCommentDto = {
  id: number;
  contractId: number;
  documentId: number;
  revisionId: number | null;
  body: string;
  status: CollaborationCommentStatus;
  createdAt: Date;
  updatedAt: Date;
  resolvedAt: Date | null;
  author: { id: number; nome: string; email: string };
  resolvedBy: { id: number; nome: string } | null;
};

function toDto(comment: Prisma.CollaborationCommentGetPayload<{ include: typeof COMMENT_INCLUDE }>): CollaborationCommentDto {
  return {
    id: comment.id,
    contractId: comment.contractId,
    documentId: comment.documentId,
    revisionId: comment.revisionId,
    body: comment.body,
    status: comment.status,
    createdAt: comment.createdAt,
    updatedAt: comment.updatedAt,
    resolvedAt: comment.resolvedAt,
    author: comment.author,
    resolvedBy: comment.resolvedBy,
  };
}

async function assertDocumentInContract(contractId: number, documentId: number): Promise<{ id: number; contractId: number; organizationId: number | null }> {
  const document = await prisma.document.findFirst({
    where: { id: documentId, contractId },
    select: { id: true, contractId: true, contract: { select: { client: { select: { organizationId: true } } } } },
  });
  if (!document) {
    throw new CollaborationError(404, 'COLLAB_DOCUMENT_NOT_FOUND', 'Documento não encontrado neste contrato.');
  }
  return { id: document.id, contractId: document.contractId, organizationId: document.contract.client.organizationId ?? null };
}

async function assertRevision(documentId: number, revisionId: number | null | undefined): Promise<number | null> {
  if (revisionId === undefined || revisionId === null) return null;
  const revision = await prisma.revision.findFirst({
    where: { id: revisionId, documentId },
    select: { id: true },
  });
  if (!revision) {
    throw new CollaborationError(400, 'COLLAB_REVISION_INVALID', 'Revisão não pertence ao documento informado.');
  }
  return revision.id;
}

function canManageComment(params: { userId: number; contractRole: string | undefined; authorId: number }): boolean {
  if (params.userId === params.authorId) return true;
  return params.contractRole === 'GESTOR';
}

export class CollaborationService {
  static async list(params: { contractId: number; documentId: number; revisionId?: number | undefined }) {
    await assertDocumentInContract(params.contractId, params.documentId);
    if (params.revisionId !== undefined) await assertRevision(params.documentId, params.revisionId);
    const comments = await prisma.collaborationComment.findMany({
      where: {
        contractId: params.contractId,
        documentId: params.documentId,
        ...(params.revisionId !== undefined ? { revisionId: params.revisionId } : {}),
      },
      include: COMMENT_INCLUDE,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return comments.map(toDto);
  }

  static async create(params: {
    contractId: number;
    documentId: number;
    revisionId?: number | null;
    authorId: number;
    body: string;
    ipAddress?: string | null;
  }) {
    const doc = await assertDocumentInContract(params.contractId, params.documentId);
    const revisionId = await assertRevision(params.documentId, params.revisionId);
    if (doc.organizationId === null) {
      throw new CollaborationError(500, 'COLLAB_ORG_SCOPE_MISSING', 'Escopo de organização não encontrado para o documento.');
    }
    const comment = await prisma.collaborationComment.create({
      data: {
        organizationId: doc.organizationId,
        contractId: params.contractId,
        documentId: params.documentId,
        revisionId,
        authorId: params.authorId,
        body: params.body,
      },
      include: COMMENT_INCLUDE,
    });

    void AuditService.log({
      userId: params.authorId,
      contractId: params.contractId,
      action: 'COLLAB_COMMENT_CREATED',
      entity: 'CollaborationComment',
      entityId: comment.id,
      details: { documentId: params.documentId, revisionId },
      ipAddress: params.ipAddress ?? null,
    });

    const dto = toDto(comment);
    collaborationHub.publish({ contractId: params.contractId, documentId: params.documentId, event: 'comment.created', data: { comment: dto } });
    return dto;
  }

  static async update(params: {
    contractId: number;
    commentId: number;
    actorId: number;
    contractRole: string | undefined;
    body?: string | undefined;
    resolved?: boolean | undefined;
    ipAddress?: string | null;
  }) {
    const existing = await prisma.collaborationComment.findFirst({
      where: { id: params.commentId, contractId: params.contractId },
      include: COMMENT_INCLUDE,
    });
    if (!existing) {
      throw new CollaborationError(404, 'COLLAB_COMMENT_NOT_FOUND', 'Comentário não encontrado.');
    }
    if (!canManageComment({ userId: params.actorId, contractRole: params.contractRole, authorId: existing.authorId })) {
      throw new CollaborationError(403, 'COLLAB_FORBIDDEN', 'Você não pode alterar este comentário.');
    }
    if (params.body === undefined && params.resolved === undefined) {
      throw new CollaborationError(400, 'COLLAB_INVALID', 'Nenhuma alteração informada.');
    }

    const data: Prisma.CollaborationCommentUpdateInput = {};
    if (params.body !== undefined) data.body = params.body;
    if (params.resolved !== undefined) {
      if (params.resolved) {
        data.status = 'RESOLVED';
        data.resolvedAt = new Date();
        data.resolvedBy = { connect: { id: params.actorId } };
      } else {
        data.status = 'OPEN';
        data.resolvedAt = null;
        data.resolvedBy = { disconnect: true };
      }
    }

    const comment = await prisma.collaborationComment.update({
      where: { id: existing.id },
      data,
      include: COMMENT_INCLUDE,
    });

    void AuditService.log({
      userId: params.actorId,
      contractId: params.contractId,
      action: params.resolved !== undefined
        ? (params.resolved ? 'COLLAB_COMMENT_RESOLVED' : 'COLLAB_COMMENT_REOPENED')
        : 'COLLAB_COMMENT_UPDATED',
      entity: 'CollaborationComment',
      entityId: comment.id,
      details: { documentId: comment.documentId, revisionId: comment.revisionId },
      ipAddress: params.ipAddress ?? null,
    });

    const dto = toDto(comment);
    collaborationHub.publish({ contractId: params.contractId, documentId: comment.documentId, event: 'comment.updated', data: { comment: dto } });
    return dto;
  }

  static async remove(params: {
    contractId: number;
    commentId: number;
    actorId: number;
    contractRole: string | undefined;
    ipAddress?: string | null;
  }) {
    const existing = await prisma.collaborationComment.findFirst({
      where: { id: params.commentId, contractId: params.contractId },
      select: { id: true, contractId: true, documentId: true, revisionId: true, authorId: true },
    });
    if (!existing) {
      throw new CollaborationError(404, 'COLLAB_COMMENT_NOT_FOUND', 'Comentário não encontrado.');
    }
    if (!canManageComment({ userId: params.actorId, contractRole: params.contractRole, authorId: existing.authorId })) {
      throw new CollaborationError(403, 'COLLAB_FORBIDDEN', 'Você não pode excluir este comentário.');
    }

    await prisma.collaborationComment.delete({ where: { id: existing.id } });

    void AuditService.log({
      userId: params.actorId,
      contractId: params.contractId,
      action: 'COLLAB_COMMENT_DELETED',
      entity: 'CollaborationComment',
      entityId: existing.id,
      details: { documentId: existing.documentId, revisionId: existing.revisionId },
      ipAddress: params.ipAddress ?? null,
    });

    collaborationHub.publish({ contractId: params.contractId, documentId: existing.documentId, event: 'comment.deleted', data: { commentId: existing.id, documentId: existing.documentId, revisionId: existing.revisionId } });
    return { id: existing.id };
  }
}

