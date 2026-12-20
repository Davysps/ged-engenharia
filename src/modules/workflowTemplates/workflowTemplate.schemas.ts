import { z } from 'zod';
import {
  CANONICAL_STAGE_ORDER,
  STAGE_ROLE_CATALOG,
  validateStageSequence,
  type StageConfig,
} from './workflowTemplate.lib';

/**
 * Schemas Zod do módulo de Templates de Workflow (Fase 4.1).
 *
 * Um template pertence a um contrato, pode ser vinculado a um tipo de
 * documento e define a sequência configurável de estágios do fluxo
 * (papel exigido, SLA em horas, modo paralelo e estágio opcional).
 */

const STAGE_VALUES = CANONICAL_STAGE_ORDER as [string, ...string[]];
const CONTRACT_ROLE_VALUES = [
  'GESTOR',
  'COORDENADOR',
  'ENGENHEIRO',
  'PLANEJADOR',
  'DOC_CONTROL',
  'LEITOR',
] as const;

export const workflowStageModeSchema = z.enum(['SEQUENCIAL', 'PARALELO'], {
  error: 'Modo de estágio inválido. Valores aceitos: SEQUENCIAL, PARALELO.',
});

export const workflowTemplateStageSchema = z
  .object({
    stage: z.enum(STAGE_VALUES, {
      error: `Estágio inválido. Valores aceitos: ${CANONICAL_STAGE_ORDER.join(', ')}.`,
    }),
    mode: workflowStageModeSchema.optional().default('SEQUENCIAL'),
    isOptional: z.boolean().optional().default(false),
    slaHours: z
      .number()
      .int('O SLA deve ser um número inteiro de horas.')
      .min(1, 'O SLA deve ser de ao menos 1 hora.')
      .max(8760, 'O SLA deve ser de no máximo 8760 horas (1 ano).')
      .nullable()
      .optional(),
    requiredRole: z
      .enum(CONTRACT_ROLE_VALUES, {
        error: `Papel inválido. Valores aceitos: ${CONTRACT_ROLE_VALUES.join(', ')}.`,
      })
      .nullable()
      .optional(),
    checklist: z
      .array(
        z
          .string()
          .trim()
          .min(1, 'Cada item do checklist deve ser um texto não vazio.')
          .max(255, 'Cada item do checklist deve ter no máximo 255 caracteres.')
      )
      .max(20, 'O checklist deve ter no máximo 20 itens.')
      .refine((items) => new Set(items).size === items.length, {
        message: 'O checklist não pode conter itens duplicados.',
      })
      .nullable()
      .optional(),
  })
  .superRefine((stage, ctx) => {
    const role = stage.requiredRole ?? null;
    if (role && stage.stage === 'CLIENTE') {
      ctx.addIssue({
        code: 'custom',
        path: ['requiredRole'],
        message: 'O estágio CLIENTE não aceita papel interno obrigatório.',
      });
    } else if (role && !STAGE_ROLE_CATALOG[stage.stage as keyof typeof STAGE_ROLE_CATALOG].includes(role)) {
      ctx.addIssue({
        code: 'custom',
        path: ['requiredRole'],
        message: `Papel ${role} não é permitido no estágio ${stage.stage}.`,
      });
    }
  });

export const workflowTemplateStagesSchema = z
  .array(workflowTemplateStageSchema)
  .min(1, 'O template deve possuir ao menos um estágio.')
  .max(CANONICAL_STAGE_ORDER.length, 'Um template aceita no máximo 3 estágios.')
  .superRefine((stages, ctx) => {
    for (const message of validateStageSequence(stages as StageConfig[])) {
      ctx.addIssue({ code: 'custom', message });
    }
  });

export const createWorkflowTemplateSchema = z.object({
  nome: z
    .string()
    .trim()
    .min(1, 'O nome do template é obrigatório.')
    .max(255, 'O nome do template deve ter no máximo 255 caracteres.'),
  descricao: z
    .string()
    .trim()
    .max(1000, 'A descrição deve ter no máximo 1000 caracteres.')
    .nullable()
    .optional(),
  documentTypeId: z.number().int().positive().nullable().optional(),
  isDefault: z.boolean().optional(),
  isActive: z.boolean().optional(),
  stages: workflowTemplateStagesSchema,
});

export type CreateWorkflowTemplateInput = z.infer<typeof createWorkflowTemplateSchema>;

export const updateWorkflowTemplateSchema = z.object({
  nome: z
    .string()
    .trim()
    .min(1, 'O nome do template é obrigatório.')
    .max(255, 'O nome do template deve ter no máximo 255 caracteres.')
    .optional(),
  descricao: z
    .string()
    .trim()
    .max(1000, 'A descrição deve ter no máximo 1000 caracteres.')
    .nullable()
    .optional(),
  documentTypeId: z.number().int().positive().nullable().optional(),
  isDefault: z.boolean().optional(),
  isActive: z.boolean().optional(),
  stages: workflowTemplateStagesSchema.optional(),
});

export type UpdateWorkflowTemplateInput = z.infer<typeof updateWorkflowTemplateSchema>;
