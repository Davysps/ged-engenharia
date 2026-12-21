import type { ApprovalStage, ContractRole, WorkflowStageMode } from '@prisma/client';
import { getChecklistLabelIssues } from '../../lib/approvalChecklist';

/** Ordem canônica dos estágios do fluxo de engenharia (DEC-008/010). */
export const CANONICAL_STAGE_ORDER: ApprovalStage[] = ['VERIFICACAO', 'APROVACAO', 'CLIENTE'];

/** Papéis internos aceitos como `requiredRole` por estágio. `CLIENTE` é externo. */
export const STAGE_ROLE_CATALOG: Record<ApprovalStage, ContractRole[]> = {
  VERIFICACAO: ['GESTOR', 'COORDENADOR', 'ENGENHEIRO', 'DOC_CONTROL'],
  APROVACAO: ['GESTOR', 'COORDENADOR'],
  CLIENTE: [],
};

/** Papéis internos que podem decidir cada estágio quando não há `requiredRole`. */
export const DEFAULT_STAGE_ROLES: Record<Exclude<ApprovalStage, 'CLIENTE'>, ContractRole[]> = {
  VERIFICACAO: ['GESTOR', 'COORDENADOR', 'ENGENHEIRO'],
  APROVACAO: ['GESTOR', 'COORDENADOR'],
};

export interface StageConfig {
  stage: ApprovalStage;
  mode: WorkflowStageMode;
  isOptional: boolean;
  slaHours?: number | null;
  requiredRole?: ContractRole | null;
  checklist?: string[] | null;
}

/** Fallback embutido: padrão 3 estágios sequenciais sem SLA/papel fixo. */
export const STANDARD_WORKFLOW_STAGES: StageConfig[] = [
  { stage: 'VERIFICACAO', mode: 'SEQUENCIAL', isOptional: false, slaHours: null, requiredRole: null },
  { stage: 'APROVACAO', mode: 'SEQUENCIAL', isOptional: false, slaHours: null, requiredRole: null },
  { stage: 'CLIENTE', mode: 'SEQUENCIAL', isOptional: false, slaHours: null, requiredRole: null },
];

/**
 * Valida a sequência de estágios de um template.
 * Retorna a lista de problemas (vazia quando válido).
 */
export function validateStageSequence(stages: StageConfig[]): string[] {
  const errors: string[] = [];
  if (stages.length === 0) {
    errors.push('O template deve possuir ao menos um estágio.');
    return errors;
  }

  const seen = new Set<ApprovalStage>();
  let lastIndex = -1;
  for (const stage of stages) {
    if (seen.has(stage.stage)) {
      errors.push(`O estágio ${stage.stage} está duplicado.`);
      continue;
    }
    seen.add(stage.stage);
    const canonicalIndex = CANONICAL_STAGE_ORDER.indexOf(stage.stage);
    if (canonicalIndex === -1) {
      errors.push(`Estágio desconhecido: ${String(stage.stage)}.`);
      continue;
    }
    if (canonicalIndex <= lastIndex) {
      errors.push('Os estágios devem seguir a ordem VERIFICACAO → APROVACAO → CLIENTE.');
    }
    lastIndex = Math.max(lastIndex, canonicalIndex);
  }

  if (!seen.has('VERIFICACAO')) {
    errors.push('O template deve incluir o estágio VERIFICACAO.');
  }

  for (const stage of stages) {
    if (stage.slaHours !== undefined && stage.slaHours !== null) {
      if (!Number.isInteger(stage.slaHours) || stage.slaHours < 1 || stage.slaHours > 8760) {
        errors.push(`SLA inválido para ${stage.stage}: use horas inteiras entre 1 e 8760.`);
      }
    }
    const role = stage.requiredRole ?? null;
    if (role !== null) {
      if (stage.stage === 'CLIENTE') {
        errors.push('O estágio CLIENTE não aceita papel interno obrigatório.');
      } else if (!STAGE_ROLE_CATALOG[stage.stage].includes(role)) {
        errors.push(
          `Papel ${role} não é permitido no estágio ${stage.stage}. Permitidos: ${STAGE_ROLE_CATALOG[stage.stage].join(', ')}.`
        );
      }
    }
    for (const message of getChecklistLabelIssues(stage.checklist)) {
      errors.push(`${stage.stage}: ${message}`);
    }
  }

  return errors;
}

/** Ordena estágios pela ordem canônica e atribui `ordem` 1..N. */
export function orderStages<T extends { stage: ApprovalStage }>(stages: T[]): (T & { ordem: number })[] {
  return [...stages]
    .sort((a, b) => CANONICAL_STAGE_ORDER.indexOf(a.stage) - CANONICAL_STAGE_ORDER.indexOf(b.stage))
    .map((stage, index) => ({ ...stage, ordem: index + 1 }));
}

/**
 * Primeiro estágio interno efetivo (não opcional) do template. Se o template
 * não tiver estágios (null/undefined), retorna `VERIFICACAO`.
 */
export function resolveInitialStage(stages?: StageConfig[] | null): ApprovalStage {
  if (!stages || stages.length === 0) return 'VERIFICACAO';
  const ordered = orderStages(stages);
  const firstAvailable = ordered.find((stage) => !stage.isOptional && stage.stage !== 'CLIENTE');
  return firstAvailable?.stage ?? 'VERIFICACAO';
}

/**
 * Próximo estágio INTERNO após o atual, respeitando o template. Estágios
 * opcionais são pulados. `CLIENTE` nunca é criado por transição interna —
 * é disparado pela emissão da GRD. Retorna null quando o ciclo interno termina.
 */
export function resolveNextInternalStage(
  stages: StageConfig[] | null | undefined,
  currentStage: ApprovalStage
): StageConfig | null {
  if (!stages || stages.length === 0) {
    return currentStage === 'VERIFICACAO'
      ? { stage: 'APROVACAO', mode: 'SEQUENCIAL', isOptional: false, slaHours: null, requiredRole: null }
      : null;
  }
  const ordered = orderStages(stages);
  const currentIndex = ordered.findIndex((stage) => stage.stage === currentStage);
  const after = currentIndex === -1 ? ordered : ordered.slice(currentIndex + 1);
  return (
    after.find(
      (stage) => !stage.isOptional && stage.stage !== 'CLIENTE' && stage.stage !== currentStage
    ) ?? null
  );
}

/** O estágio CLIENTE deve rodar após a emissão da GRD? */
export function shouldRunClientStage(stages?: StageConfig[] | null): boolean {
  if (!stages || stages.length === 0) return true;
  const clientStage = stages.find((stage) => stage.stage === 'CLIENTE');
  return !!clientStage && !clientStage.isOptional;
}

/** Papéis autorizados a decidir um estágio interno considerando `requiredRole`. */
export function resolveAllowedRoles(
  stage: Exclude<ApprovalStage, 'CLIENTE'>,
  requiredRole?: ContractRole | null
): ContractRole[] {
  if (requiredRole) return [requiredRole];
  return DEFAULT_STAGE_ROLES[stage];
}

/** Calcula o prazo (dueAt) a partir do SLA em horas do estágio. */
export function computeDueAt(slaHours: number | null | undefined, from: Date = new Date()): Date | null {
  if (!slaHours || !Number.isInteger(slaHours) || slaHours < 1) return null;
  return new Date(from.getTime() + slaHours * 60 * 60 * 1000);
}
