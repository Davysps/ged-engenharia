import { z } from 'zod';

/**
 * Schemas Zod para validação dos payloads do módulo de Aprovações.
 *
 * ÉPICO 10 — Motor de Aprovação Estrito:
 * O corpo da requisição deve exigir um dos status exatos do fluxo
 * (APROVADO, APROVADO_COM_COMENTARIOS, REPROVADO) e opcionalmente um
 * comentário/justificativa técnica.
 *
 * FASE 4.2: o revisor pode enviar o estado final do checklist como array
 * JSON (em multipart/form-data chega como string JSON) ou campo estruturado.
 */

export const approvalChecklistSubmissionItemSchema = z.object({
  label: z
    .string({ message: 'Cada item do checklist deve informar um rótulo.' })
    .trim()
    .min(1, 'Cada item do checklist deve informar um rótulo.')
    .max(255, 'Cada item do checklist deve ter no máximo 255 caracteres.'),
  checked: z.boolean({
    message: 'O campo "checked" de cada item do checklist deve ser booleano.',
  }),
});

const checklistSubmissionSchema = z
  .preprocess((value) => {
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (!trimmed) return undefined;
      try {
        return JSON.parse(trimmed);
      } catch {
        return trimmed;
      }
    }
    return value;
  }, z.array(approvalChecklistSubmissionItemSchema).max(20, 'O checklist deve ter no máximo 20 itens.'))
  .optional();

export const approvalActionSchema = z.object({
  // Status exatos exigidos pelo fluxo de aprovação estrito
  status: z.enum(['APROVADO', 'APROVADO_COM_COMENTARIOS', 'REPROVADO'], {
    error:
      'O status deve ser um dos valores exatos: APROVADO, APROVADO_COM_COMENTARIOS ou REPROVADO.',
  }),
  // Comentário/justificativa técnica (obrigatório em APROVADO_COM_COMENTARIOS e REPROVADO)
  comments: z
    .string()
    .trim()
    .max(2000, 'O comentário deve ter no máximo 2000 caracteres.')
    .optional(),
  // FASE 4.2: estado final do checklist de revisão
  checklist: checklistSubmissionSchema,
});

export type ApprovalActionInput = z.infer<typeof approvalActionSchema>;
