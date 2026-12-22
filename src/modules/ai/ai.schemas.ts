import { z } from 'zod';

export const updateAiSettingsSchema = z
  .object({
    enabled: z.boolean().nullable().optional(),
    monthlyBudgetCents: z.number().int().min(0).max(100_000_000).nullable().optional(),
  })
  .refine(
    (data) => data.enabled !== undefined || data.monthlyBudgetCents !== undefined,
    { message: 'Informe ao menos um campo (enabled ou monthlyBudgetCents).' }
  );

export const updateOrganizationAiSettingsSchema = z
  .object({
    enabled: z.boolean().optional(),
    monthlyBudgetCents: z.number().int().min(0).max(100_000_000).nullable().optional(),
  })
  .refine(
    (data) => data.enabled !== undefined || data.monthlyBudgetCents !== undefined,
    { message: 'Informe ao menos um campo (enabled ou monthlyBudgetCents).' }
  );

const dateStringSchema = z
  .string()
  .trim()
  .refine((value) => !Number.isNaN(Date.parse(value)), { message: 'Data inválida (use ISO 8601).' });

export const listAiUsageQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).optional(),
  status: z.enum(['SUCCESS', 'ERROR', 'BLOCKED']).optional(),
  feature: z.string().trim().min(1).max(80).optional(),
  from: dateStringSchema.optional(),
  to: dateStringSchema.optional(),
});

export const createAiExtractionSchema = z.object({
  revisionId: z.coerce.number().int().positive(),
});

export const listAiExtractionsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).optional(),
  status: z.enum(['PENDING', 'ACCEPTED', 'REJECTED']).optional(),
  documentId: z.coerce.number().int().positive().optional(),
  revisionId: z.coerce.number().int().positive().optional(),
});

export const acceptAiExtractionSchema = z.object({
  fields: z.record(z.string(), z.union([z.string(), z.number(), z.null()])).optional(),
  note: z.string().trim().max(1000).optional(),
});

export const rejectAiExtractionSchema = z.object({
  note: z.string().trim().max(1000).optional(),
});

export const indexAiRevisionSchema = z.object({
  revisionId: z.coerce.number().int().positive(),
});

export const semanticSearchSchema = z.object({
  query: z.string().trim().min(2).max(2000),
  limit: z.coerce.number().int().min(1).max(20).optional(),
  documentId: z.coerce.number().int().positive().optional(),
  revisionId: z.coerce.number().int().positive().optional(),
  minSimilarity: z.coerce.number().min(0).max(1).optional(),
});

export const askAiSchema = z.object({
  question: z.string().trim().min(2).max(2000),
  limit: z.coerce.number().int().min(1).max(10).optional(),
  documentId: z.coerce.number().int().positive().optional(),
  revisionId: z.coerce.number().int().positive().optional(),
  minSimilarity: z.coerce.number().min(0).max(1).optional(),
});

// FASE 5.4 — Inteligência documental (DEC-033)

export const diffSummarySchema = z
  .object({
    baseRevisionId: z.coerce.number().int().positive(),
    targetRevisionId: z.coerce.number().int().positive(),
  })
  .refine((data) => data.baseRevisionId !== data.targetRevisionId, {
    message: 'Informe duas revisões distintas para comparar.',
  });

const preflightRevisionId = z.coerce.number().int().positive();

export const grdPreflightSchema = z.object({
  revisionIds: z
    .array(preflightRevisionId, { message: 'O lote de documentos é obrigatório.' })
    .min(1, 'Pelo menos um documento válido deve ser selecionado para o pré-flight.')
    .max(100, 'O lote não pode exceder 100 documentos.'),
  supersededRevisions: z
    .array(
      z.object({
        revisionId: preflightRevisionId,
        supersededRevisionId: preflightRevisionId,
      }),
      { message: 'A lista de revisões substituídas é inválida.' }
    )
    .max(100, 'A GRD não pode declarar mais de 100 revisões substituídas.')
    .optional(),
  supersedesTransmittalId: z.coerce.number().int().positive().optional().nullable(),
  acknowledgmentDueAt: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
    z
      .string()
      .datetime({
        offset: true,
        message: 'O prazo de acknowledgment deve ser uma data/hora ISO 8601 válida.',
      })
      .optional()
      .nullable()
  ),
  destinatario: z
    .string()
    .trim()
    .max(100, 'O destinatário deve ter no máximo 100 caracteres.')
    .optional()
    .nullable(),
  destinatarios: z
    .array(
      z.object({
        nome: z
          .string()
          .trim()
          .min(1, 'O nome do destinatário é obrigatório.')
          .max(150, 'O nome do destinatário deve ter no máximo 150 caracteres.'),
      }),
      { message: 'A lista de destinatários é inválida.' }
    )
    .max(20, 'A GRD pode ter no máximo 20 destinatários.')
    .optional(),
});

export const consolidateCommentsSchema = z.object({
  revisionId: z.coerce.number().int().positive(),
});

export const copilotQuerySchema = z.object({
  question: z.string().trim().min(2).max(2000),
});

export type UpdateAiSettingsInput = z.infer<typeof updateAiSettingsSchema>;
export type UpdateOrganizationAiSettingsInput = z.infer<typeof updateOrganizationAiSettingsSchema>;
