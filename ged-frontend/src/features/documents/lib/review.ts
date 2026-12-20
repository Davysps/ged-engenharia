import type { ApprovalChecklistItem, ApprovalWorkflowDetail } from '../types/document.types';

/**
 * Helpers puros da tela de revisão (FASE 4.2): checklist, SLA/prazo,
 * assinatura eletrônica e comentários consolidados dos carimbos.
 */

export function isChecklistComplete(items?: ApprovalChecklistItem[] | null): boolean {
  return (items ?? []).every((item) => item.checked);
}

export function countPendingChecklistItems(items?: ApprovalChecklistItem[] | null): number {
  return (items ?? []).filter((item) => !item.checked).length;
}

/** Alterna um item pelo rótulo (sem mutar a lista original). */
export function toggleChecklistItem(
  items: ApprovalChecklistItem[] | null | undefined,
  label: string,
  checked: boolean
): ApprovalChecklistItem[] {
  return (items ?? []).map((item) => (item.label === label ? { ...item, checked } : item));
}

/**
 * Payload enviado ao backend. Retorna undefined quando não há checklist para
 * não poluir carimbos legados.
 */
export function buildChecklistPayload(
  items?: ApprovalChecklistItem[] | null
): ApprovalChecklistItem[] | undefined {
  if (!items || items.length === 0) return undefined;
  return items.map((item) => ({ label: item.label, checked: item.checked === true }));
}

export function formatDueAt(dueAt?: string | null): string | null {
  if (!dueAt) return null;
  const date = new Date(dueAt);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString('pt-BR');
}

export function isApprovalOverdue(dueAt?: string | null, now: Date = new Date()): boolean {
  if (!dueAt) return false;
  const date = new Date(dueAt);
  if (Number.isNaN(date.getTime())) return false;
  return date.getTime() < now.getTime();
}

/** Versão curta e legível do SHA-256 para exibição (hash completo em title). */
export function shortSignatureHash(signatureHash?: string | null): string | null {
  if (!signatureHash) return null;
  if (signatureHash.length <= 20) return signatureHash;
  return `${signatureHash.slice(0, 10)}…${signatureHash.slice(-8)}`;
}

export interface ConsolidatedComment {
  id: number;
  stage: ApprovalWorkflowDetail['stage'];
  status: ApprovalWorkflowDetail['status'];
  reviewerName: string;
  isClient: boolean;
  reviewedAt: string | null;
  comments: string;
  commentedFileUrl: string | null;
}

/**
 * Consolida, em ordem cronológica, todos os comentários e anexos de revisão
 * registrados nos carimbos de uma revisão (incluindo histórico de retornos).
 */
export function consolidateRevisionComments(
  workflows?: ApprovalWorkflowDetail[] | null
): ConsolidatedComment[] {
  return [...(workflows ?? [])]
    .filter((workflow) => Boolean(workflow.comments?.trim()) || Boolean(workflow.commentedFileUrl))
    .sort((a, b) => new Date(a.requestedAt).getTime() - new Date(b.requestedAt).getTime())
    .map((workflow) => ({
      id: workflow.id,
      stage: workflow.stage,
      status: workflow.status,
      reviewerName: workflow.reviewer?.nome || 'Sistema',
      isClient: workflow.isClient,
      reviewedAt: workflow.reviewedAt,
      comments: workflow.comments?.trim() ?? '',
      commentedFileUrl: workflow.commentedFileUrl,
    }));
}
