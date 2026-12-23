import { z } from 'zod';

export const collaborationCommentBodySchema = z.object({
  body: z.string().trim().min(1, 'Comentário não pode ser vazio.').max(4000, 'Comentário deve ter no máximo 4000 caracteres.'),
  revisionId: z.number().int().positive().optional().nullable(),
});

export const collaborationCommentPatchSchema = z.object({
  body: z.string().trim().min(1, 'Comentário não pode ser vazio.').max(4000, 'Comentário deve ter no máximo 4000 caracteres.').optional(),
  resolved: z.boolean().optional(),
}).refine((value) => value.body !== undefined || value.resolved !== undefined, {
  message: 'Informe body e/ou resolved.',
});

export const collaborationListQuerySchema = z.object({
  documentId: z.coerce.number().int().positive(),
  revisionId: z.coerce.number().int().positive().optional(),
});

export type CollaborationCommentBodyInput = z.infer<typeof collaborationCommentBodySchema>;
export type CollaborationCommentPatchInput = z.infer<typeof collaborationCommentPatchSchema>;
