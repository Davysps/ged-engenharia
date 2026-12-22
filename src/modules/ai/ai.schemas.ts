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

export type UpdateAiSettingsInput = z.infer<typeof updateAiSettingsSchema>;
export type UpdateOrganizationAiSettingsInput = z.infer<typeof updateOrganizationAiSettingsSchema>;
