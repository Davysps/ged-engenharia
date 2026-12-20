import type { ApprovalChecklistItem } from './approvalSignature';

/**
 * Helpers puros de checklist de revisão (FASE 4.2).
 *
 * O template do estágio define os itens padrão (lista de rótulos). Ao criar o
 * carimbo, os itens são copiados para `ApprovalWorkflow.checklist` como
 * `{ label, checked: false }`; o revisor submete o estado final na decisão.
 */

export const MAX_CHECKLIST_ITEMS = 20;
export const MAX_CHECKLIST_LABEL_LENGTH = 255;

/** Converte o JSON do template (lista de strings) em itens de checklist. */
export function checklistFromTemplate(value: unknown): ApprovalChecklistItem[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((label) => label.trim())
    .filter((label) => label.length > 0)
    .map((label) => ({ label, checked: false }));
}

/** Lê o checklist persistido em ApprovalWorkflow (tolerante a formatos antigos). */
export function parseStoredChecklist(value: unknown): ApprovalChecklistItem[] {
  if (!Array.isArray(value)) return [];
  const items: ApprovalChecklistItem[] = [];
  for (const entry of value) {
    if (typeof entry === 'string') {
      const label = entry.trim();
      if (label) items.push({ label, checked: false });
      continue;
    }
    if (entry && typeof entry === 'object') {
      const label = (entry as { label?: unknown }).label;
      const checked = (entry as { checked?: unknown }).checked;
      if (typeof label === 'string' && label.trim()) {
        items.push({ label: label.trim(), checked: checked === true });
      }
    }
  }
  return items;
}

/**
 * Mescla a submissão do revisor com o checklist canônico do carimbo.
 * Itens desconhecidos são ignorados; itens omitidos mantêm o estado atual.
 */
export function mergeChecklist(
  stored: ApprovalChecklistItem[],
  submitted: ApprovalChecklistItem[] | null | undefined
): ApprovalChecklistItem[] {
  if (stored.length === 0) {
    return (submitted ?? []).map((item) => ({
      label: item.label.trim(),
      checked: item.checked === true,
    }));
  }
  const byLabel = new Map((submitted ?? []).map((item) => [item.label.trim(), item.checked === true]));
  return stored.map((item) => ({
    label: item.label,
    checked: byLabel.has(item.label) ? byLabel.get(item.label) === true : item.checked,
  }));
}

/** Rótulos submetidos que não pertencem ao checklist canônico. */
export function findUnknownChecklistLabels(
  stored: ApprovalChecklistItem[],
  submitted: ApprovalChecklistItem[] | null | undefined
): string[] {
  if (stored.length === 0 || !submitted) return [];
  const known = new Set(stored.map((item) => item.label));
  return submitted.map((item) => item.label.trim()).filter((label) => !known.has(label));
}

/** Itens canônicos ainda não marcados (bloqueiam aprovação limpa). */
export function pendingChecklistLabels(items: ApprovalChecklistItem[]): string[] {
  return items.filter((item) => !item.checked).map((item) => item.label);
}

/** Valida uma lista de rótulos configurada no template. */
export function getChecklistLabelIssues(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) return ['O checklist deve ser uma lista de itens.'];
  const errors: string[] = [];
  if (value.length > MAX_CHECKLIST_ITEMS) {
    errors.push(`O checklist deve ter no máximo ${MAX_CHECKLIST_ITEMS} itens.`);
  }
  const seen = new Set<string>();
  for (const raw of value) {
    if (typeof raw !== 'string') {
      errors.push('Cada item do checklist deve ser um texto.');
      continue;
    }
    const label = raw.trim();
    if (!label) {
      errors.push('O checklist não pode conter itens vazios.');
      continue;
    }
    if (label.length > MAX_CHECKLIST_LABEL_LENGTH) {
      errors.push(`Cada item do checklist deve ter no máximo ${MAX_CHECKLIST_LABEL_LENGTH} caracteres.`);
    }
    if (seen.has(label)) {
      errors.push(`Item de checklist duplicado: "${label}".`);
    }
    seen.add(label);
  }
  return errors;
}
