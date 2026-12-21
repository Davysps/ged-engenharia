import { z } from 'zod';

const eventSchema = z.enum(['*', 'grd.emitted', 'grd.acknowledged', 'approval.decided']);

export const createWebhookSchema = z.object({
  nome: z.string().trim().min(2, 'Informe um nome para o webhook.').max(150),
  url: z.string().trim().min(8, 'Informe a URL de destino.').max(1000),
  events: z.array(eventSchema).min(1).max(10).optional().default(['*']),
  description: z.string().trim().max(2000).nullable().optional(),
  isActive: z.boolean().optional(),
});

export const updateWebhookSchema = z
  .object({
    nome: z.string().trim().min(2).max(150).optional(),
    url: z.string().trim().min(8).max(1000).optional(),
    events: z.array(eventSchema).min(1).max(10).optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Informe ao menos um campo para atualização.',
  });

export type CreateWebhookInput = z.infer<typeof createWebhookSchema>;
export type UpdateWebhookInput = z.infer<typeof updateWebhookSchema>;
