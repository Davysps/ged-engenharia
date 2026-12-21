import { Prisma } from '@prisma/client';
import type { ApprovalStage, ContractRole } from '@prisma/client';
import { prisma } from '../../prisma';
import { checklistFromTemplate } from '../../lib/approvalChecklist';
import {
  computeDueAt,
  orderStages,
  resolveNextInternalStage,
  resolveInitialStage,
  shouldRunClientStage,
  type StageConfig,
} from './workflowTemplate.lib';
import type {
  CreateWorkflowTemplateInput,
  UpdateWorkflowTemplateInput,
} from './workflowTemplate.schemas';

/** Papéis do contrato autorizados a gerenciar templates de workflow. */
export const WORKFLOW_TEMPLATE_WRITER_ROLES: ContractRole[] = [
  'GESTOR',
  'COORDENADOR',
  'DOC_CONTROL',
];

export class WorkflowTemplateAccessDeniedError extends Error {
  constructor(message = 'Acesso negado: você não é membro deste contrato.') {
    super(message);
    this.name = 'WorkflowTemplateAccessDeniedError';
  }
}

export class WorkflowTemplateNotFoundError extends Error {
  constructor(message = 'Template de workflow não encontrado neste contrato.') {
    super(message);
    this.name = 'WorkflowTemplateNotFoundError';
  }
}

export class WorkflowTemplateNameConflictError extends Error {
  constructor() {
    super('Já existe um template de workflow com este nome neste contrato.');
    this.name = 'WorkflowTemplateNameConflictError';
  }
}

export const workflowTemplateInclude = {
  stages: { orderBy: { ordem: 'asc' as const } },
  documentType: { select: { id: true, nome: true, codigo: true } },
  createdBy: { select: { id: true, nome: true } },
} satisfies Prisma.WorkflowTemplateInclude;

function isUniqueConstraintError(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

function toStageCreate(stages: CreateWorkflowTemplateInput['stages']) {
  return orderStages(stages as StageConfig[]).map((stage) => ({
    stage: stage.stage,
    ordem: stage.ordem,
    mode: stage.mode ?? 'SEQUENCIAL',
    isOptional: stage.isOptional ?? false,
    slaHours: stage.slaHours ?? null,
    requiredRole: stage.requiredRole ?? null,
    checklist: (stage.checklist ?? []) as Prisma.InputJsonValue,
  }));
}

export class WorkflowTemplateService {
  private static async requireMembership(
    contractId: number,
    userId: number,
    requireWriter: boolean
  ): Promise<ContractRole> {
    const membership = await prisma.contractMembership.findUnique({
      where: { userId_contractId: { userId, contractId } },
      select: { role: true },
    });
    if (!membership) throw new WorkflowTemplateAccessDeniedError();
    if (requireWriter && !WORKFLOW_TEMPLATE_WRITER_ROLES.includes(membership.role)) {
      throw new WorkflowTemplateAccessDeniedError(
        'Permissão insuficiente: apenas Gestores, Coordenadores ou DOC_CONTROL podem gerenciar templates de workflow.'
      );
    }
    return membership.role;
  }

  private static async assertDocumentTypeInContract(contractId: number, documentTypeId: number) {
    const documentType = await prisma.documentType.findFirst({
      where: { id: documentTypeId, contractId },
      select: { id: true },
    });
    if (!documentType) {
      throw new WorkflowTemplateNotFoundError(
        'Tipo de documento não encontrado neste contrato.'
      );
    }
  }

  static async list(contractId: number, userId: number) {
    await this.requireMembership(contractId, userId, false);
    return prisma.workflowTemplate.findMany({
      where: { contractId },
      include: workflowTemplateInclude,
      orderBy: [{ isDefault: 'desc' }, { nome: 'asc' }, { id: 'asc' }],
    });
  }

  static async getById(contractId: number, userId: number, templateId: number) {
    await this.requireMembership(contractId, userId, false);
    const template = await prisma.workflowTemplate.findFirst({
      where: { id: templateId, contractId },
      include: workflowTemplateInclude,
    });
    if (!template) throw new WorkflowTemplateNotFoundError();
    return template;
  }

  static async create(contractId: number, userId: number, input: CreateWorkflowTemplateInput) {
    await this.requireMembership(contractId, userId, true);

    if (input.documentTypeId !== undefined && input.documentTypeId !== null) {
      await this.assertDocumentTypeInContract(contractId, input.documentTypeId);
    }

    const duplicated = await prisma.workflowTemplate.findFirst({
      where: { contractId, nome: input.nome },
      select: { id: true },
    });
    if (duplicated) throw new WorkflowTemplateNameConflictError();

    const isDefault = input.isDefault ?? false;

    try {
      return await prisma.$transaction(async (tx) => {
        if (isDefault) {
          await tx.workflowTemplate.updateMany({
            where: {
              contractId,
              isDefault: true,
              ...(input.documentTypeId
                ? { documentTypeId: input.documentTypeId }
                : { documentTypeId: null }),
            },
            data: { isDefault: false },
          });
        }

        return tx.workflowTemplate.create({
          data: {
            contractId,
            documentTypeId: input.documentTypeId ?? null,
            nome: input.nome,
            descricao: input.descricao ?? null,
            isDefault,
            isActive: input.isActive ?? true,
            createdById: userId,
            stages: { create: toStageCreate(input.stages) },
          },
          include: workflowTemplateInclude,
        });
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) throw new WorkflowTemplateNameConflictError();
      throw error;
    }
  }

  static async update(
    contractId: number,
    userId: number,
    templateId: number,
    input: UpdateWorkflowTemplateInput
  ) {
    await this.requireMembership(contractId, userId, true);

    const existing = await prisma.workflowTemplate.findFirst({
      where: { id: templateId, contractId },
      select: { id: true, nome: true, isDefault: true, documentTypeId: true },
    });
    if (!existing) throw new WorkflowTemplateNotFoundError();

    if (input.documentTypeId !== undefined && input.documentTypeId !== null) {
      await this.assertDocumentTypeInContract(contractId, input.documentTypeId);
    }

    if (input.nome !== undefined && input.nome !== existing.nome) {
      const duplicated = await prisma.workflowTemplate.findFirst({
        where: { contractId, nome: input.nome, id: { not: templateId } },
        select: { id: true },
      });
      if (duplicated) throw new WorkflowTemplateNameConflictError();
    }

    const targetDocumentTypeId =
      input.documentTypeId !== undefined ? input.documentTypeId : existing.documentTypeId;
    const targetIsDefault = input.isDefault !== undefined ? input.isDefault : existing.isDefault;

    try {
      return await prisma.$transaction(async (tx) => {
        if (targetIsDefault && (input.isDefault === true || input.documentTypeId !== undefined)) {
          await tx.workflowTemplate.updateMany({
            where: {
              contractId,
              isDefault: true,
              id: { not: templateId },
              ...(targetDocumentTypeId
                ? { documentTypeId: targetDocumentTypeId }
                : { documentTypeId: null }),
            },
            data: { isDefault: false },
          });
        }

        const data: Prisma.WorkflowTemplateUpdateInput = {};
        if (input.nome !== undefined) data.nome = input.nome;
        if (input.descricao !== undefined) data.descricao = input.descricao;
        if (input.documentTypeId !== undefined) {
          data.documentType = input.documentTypeId
            ? { connect: { id: input.documentTypeId } }
            : { disconnect: true };
        }
        if (input.isDefault !== undefined) data.isDefault = input.isDefault;
        if (input.isActive !== undefined) data.isActive = input.isActive;
        if (input.stages !== undefined) {
          data.stages = { deleteMany: {}, create: toStageCreate(input.stages) };
        }

        return tx.workflowTemplate.update({
          where: { id: templateId, contractId },
          data,
          include: workflowTemplateInclude,
        });
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) throw new WorkflowTemplateNameConflictError();
      throw error;
    }
  }

  static async remove(contractId: number, userId: number, templateId: number) {
    await this.requireMembership(contractId, userId, true);
    const existing = await prisma.workflowTemplate.findFirst({
      where: { id: templateId, contractId },
      include: workflowTemplateInclude,
    });
    if (!existing) throw new WorkflowTemplateNotFoundError();
    await prisma.workflowTemplate.deleteMany({ where: { id: templateId, contractId } });
    return existing;
  }

  /**
   * Resolve o template efetivo (default do tipo → default do contrato → null)
   * devolvendo os estágios configurados (com id e pai) ou `null` para o padrão
   * embutido de 3 estágios.
   */
  private static async resolveTemplate(
    contractId: number,
    documentTypeId?: number | null
  ): Promise<{ stages: (StageConfig & { id: number })[] } | null> {
    const baseWhere = { contractId, isActive: true, isDefault: true };
    const select = {
      id: true,
      stage: true,
      mode: true,
      isOptional: true,
      slaHours: true,
      requiredRole: true,
      checklist: true,
    } as const;
    type TemplateStageRow = Omit<StageConfig, 'checklist'> & { id: number; checklist: unknown };
    let template = null as { stages: (StageConfig & { id: number })[] } | null;
    const normalize = (rows: TemplateStageRow[]) =>
      orderStages(
        rows.map((row) => ({
          ...row,
          checklist: Array.isArray(row.checklist)
            ? row.checklist.filter((item): item is string => typeof item === 'string')
            : [],
        }))
      );
    if (documentTypeId) {
      const found = await prisma.workflowTemplate.findFirst({
        where: { ...baseWhere, documentTypeId },
        select: { stages: { select } },
      });
      if (found) template = { stages: normalize(found.stages) };
    }
    if (!template) {
      const found = await prisma.workflowTemplate.findFirst({
        where: { ...baseWhere, documentTypeId: null },
        select: { stages: { select } },
      });
      if (found) template = { stages: normalize(found.stages) };
    }
    if (!template) return null;
    return template;
  }

  static async resolveStages(
    contractId: number,
    documentTypeId?: number | null
  ): Promise<StageConfig[] | null> {
    const template = await this.resolveTemplate(contractId, documentTypeId);
    return template ? template.stages : null;
  }

  /**
   * Dados iniciais do primeiro carimbo de uma revisão, usando o template
   * resolvido para o tipo de documento (fallback para o padrão 3 estágios).
   */
  static async buildInitialStamp(
    contractId: number,
    documentTypeId: number | null | undefined,
    now: Date = new Date()
  ): Promise<{
    stage: ApprovalStage;
    templateStageId: number | null;
    requiredRole: ContractRole | null;
    dueAt: Date | null;
    checklist?: Prisma.InputJsonValue;
  }> {
    const template = await this.resolveTemplate(contractId, documentTypeId);
    if (!template) {
      return { stage: 'VERIFICACAO', templateStageId: null, requiredRole: null, dueAt: null };
    }
    const initialStage = resolveInitialStage(template.stages);
    const stageRow = template.stages.find((stage) => stage.stage === initialStage);
    const checklist = checklistFromTemplate(stageRow?.checklist);
    return {
      stage: initialStage,
      templateStageId: stageRow?.id ?? null,
      requiredRole: stageRow?.requiredRole ?? null,
      dueAt: computeDueAt(stageRow?.slaHours, now),
      ...(checklist.length > 0 ? { checklist: checklist as unknown as Prisma.InputJsonValue } : {}),
    };
  }

  /** Próximo carimbo interno após a decisão de um estágio (template-aware). */
  static buildNextInternalStamp(
    templateStages: (Omit<StageConfig, 'checklist'> & { id: number; checklist?: unknown })[],
    currentStage: ApprovalStage,
    now: Date = new Date()
  ): {
    stage: ApprovalStage;
    templateStageId: number | null;
    requiredRole: ContractRole | null;
    dueAt: Date | null;
    checklist?: Prisma.InputJsonValue;
  } | null {
    const next = resolveNextInternalStage(templateStages as StageConfig[], currentStage);
    if (!next) return null;
    const row = templateStages.find((stage) => stage.stage === next.stage);
    const checklist = checklistFromTemplate(row?.checklist ?? next.checklist);
    return {
      stage: next.stage,
      templateStageId: row?.id ?? null,
      requiredRole: row?.requiredRole ?? next.requiredRole ?? null,
      dueAt: computeDueAt(row?.slaHours ?? next.slaHours, now),
      ...(checklist.length > 0 ? { checklist: checklist as unknown as Prisma.InputJsonValue } : {}),
    };
  }

  static async shouldRunClientStageForDocument(
    contractId: number,
    documentTypeId?: number | null
  ): Promise<boolean> {
    const stages = await this.resolveStages(contractId, documentTypeId);
    return shouldRunClientStage(stages);
  }
}
