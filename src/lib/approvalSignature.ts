import { createHash } from 'crypto';

export interface ApprovalChecklistItem {
  label: string;
  checked: boolean;
}

export interface ApprovalSignatureInput {
  contractId: number;
  approvalId: number;
  revisionId: number;
  fileHash: string;
  stage: string;
  status: string;
  reviewerId: number;
  reviewedAt: Date | string;
  ip: string | null;
  comments: string | null;
  checklist: ApprovalChecklistItem[] | null;
}

/**
 * Payload canônico da assinatura eletrônica do parecer (FASE 4.2).
 *
 * A ordem das chaves é fixa para que qualquer auditor consiga recomputar o
 * SHA-256 a partir dos dados persistidos (ApprovalWorkflow + Revision +
 * AuditLog): contrato, carimbo, revisão, hash do arquivo avaliado, estágio,
 * decisão, revisor, timestamp, IP, comentário e checklist.
 */
export function buildApprovalSignaturePayload(input: ApprovalSignatureInput): string {
  const reviewedAt =
    input.reviewedAt instanceof Date ? input.reviewedAt.toISOString() : input.reviewedAt;
  return JSON.stringify({
    contractId: input.contractId,
    approvalId: input.approvalId,
    revisionId: input.revisionId,
    fileHash: input.fileHash,
    stage: input.stage,
    status: input.status,
    reviewerId: input.reviewerId,
    reviewedAt,
    ip: input.ip ?? null,
    comments: input.comments ?? null,
    checklist: input.checklist ?? null,
  });
}

/** SHA-256 hex do payload canônico do parecer. */
export function computeApprovalSignature(input: ApprovalSignatureInput): string {
  return createHash('sha256').update(buildApprovalSignaturePayload(input), 'utf8').digest('hex');
}
