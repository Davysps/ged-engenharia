import { z } from 'zod';

/**
 * Schemas Zod para validação de payloads do módulo de Transmittals (GRD).
 *
 * Segue o mesmo padrão dos demais módulos: schemas estáticos e stateless,
 * aplicados via `.parse()` antes de qualquer delegação para o banco.
 */

// ─────────────────────────────────────────────────────────────────────
// Criação de GRD (ÉPICO 10.1) — GATEKEEPER DE EMISSÃO
// ─────────────────────────────────────────────────────────────────────
// Coerce cada id do lote para número (aceita strings numéricas), rejeitando
// valores nulos, vazios ou não-numéricos.
const revisionId = z.preprocess(
  (value) => {
    if (value === null || value === undefined || value === '') return undefined;
    return Number(value);
  },
  z.number({ message: 'Cada documento do lote deve ser um número válido.' }).int().positive({
    message: 'Cada documento do lote deve ser um número inteiro positivo.',
  })
);

const optionalPositiveInt = z.preprocess(
  (value) => {
    if (value === null || value === undefined || value === '') return undefined;
    return Number(value);
  },
  z
    .number({ message: 'O identificador informado deve ser um número válido.' })
    .int()
    .positive({ message: 'O identificador informado deve ser um número inteiro positivo.' })
    .optional()
);

const optionalTrimmed = (max: number, message: string) =>
  z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
    z.string().trim().max(max, message).optional().nullable()
  );

const optionalEmail = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
  z
    .string()
    .trim()
    .max(200, 'O e-mail do destinatário deve ter no máximo 200 caracteres.')
    .email('E-mail do destinatário inválido.')
    .optional()
    .nullable()
);

export const transmittalRecipientSchema = z.object({
  nome: z
    .string({ message: 'O nome do destinatário é obrigatório.' })
    .trim()
    .min(1, 'O nome do destinatário é obrigatório.')
    .max(150, 'O nome do destinatário deve ter no máximo 150 caracteres.'),
  email: optionalEmail,
  organizacao: optionalTrimmed(
    150,
    'A organização do destinatário deve ter no máximo 150 caracteres.'
  ),
  tipo: z
    .enum(['INTERNO', 'EXTERNO'], { message: 'O tipo do destinatário deve ser INTERNO ou EXTERNO.' })
    .optional(),
});

export const supersededRevisionSchema = z.object({
  revisionId,
  supersededRevisionId: revisionId,
});

export const createTransmittalSchema = z.object({
  assunto: z
    .string({ message: 'O assunto é obrigatório.' })
    .trim()
    .min(1, 'O assunto é obrigatório.')
    .max(500, 'O assunto deve ter no máximo 500 caracteres.'),
  mensagem: z
    .string()
    .trim()
    .max(5000, 'A mensagem deve ter no máximo 5000 caracteres.')
    .optional()
    .nullable(),
  destinatario: z
    .string()
    .trim()
    .max(100, 'O destinatário deve ter no máximo 100 caracteres.')
    .optional()
    .nullable(),
  destinatarios: z
    .array(transmittalRecipientSchema, { message: 'A lista de destinatários é inválida.' })
    .max(20, 'A GRD pode ter no máximo 20 destinatários.')
    .optional(),
  proposito: z
    .string({ message: 'O propósito é obrigatório.' })
    .trim()
    .min(1, 'O propósito é obrigatório.')
    .max(100, 'O propósito deve ter no máximo 100 caracteres.'),
  revisionIds: z
    .array(revisionId, { message: 'O lote de documentos é obrigatório.' })
    .min(1, 'Pelo menos um documento válido deve ser selecionado para gerar a GRD.')
    .max(100, 'O lote não pode exceder 100 documentos.'),
  supersededRevisions: z
    .array(supersededRevisionSchema, { message: 'A lista de revisões substituídas é inválida.' })
    .max(100, 'A GRD não pode declarar mais de 100 revisões substituídas.')
    .optional(),
  supersedesTransmittalId: optionalPositiveInt,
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
});

export type CreateTransmittalInput = z.infer<typeof createTransmittalSchema>;
export type TransmittalRecipientInput = z.infer<typeof transmittalRecipientSchema>;
export type SupersededRevisionInput = z.infer<typeof supersededRevisionSchema>;

export const acknowledgeTransmittalSchema = z.object({
  nome: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z
      .string()
      .trim()
      .min(2, 'O nome deve ter pelo menos 2 caracteres.')
      .max(150, 'O nome deve ter no máximo 150 caracteres.')
      .optional()
  ),
  note: optionalTrimmed(2000, 'A observação deve ter no máximo 2000 caracteres.'),
});

export type AcknowledgeTransmittalInput = z.infer<typeof acknowledgeTransmittalSchema>;
