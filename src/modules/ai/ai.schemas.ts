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

export type UpdateAiSettingsInput = z.infer<typeof updateAiSettingsSchema>;
export type UpdateOrganizationAiSettingsInput = z.infer<typeof updateOrganizationAiSettingsSchema>;
