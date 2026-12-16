import { z } from 'zod';

/**
 * Schemas Zod do módulo de Tipos de Documento (Fase 3.2 — Document Control 2.0).
 *
 * Um `DocumentType` pertence a um contrato (tenant) e define:
 * - código curto único por contrato (ex: "PLT", "ISO", "ESP");
 * - padrão de numeração configurável (`{DISC}`, `{PROJ}`, `{TIPO}` e um único
 *   token de sequência `{SEQ}` / `{SEQ:04d}`);
 * - formato físico padrão (A0–A4, A1 equivalente, OUTRO);
 * - campos de metadados dinâmicos (`DocumentTypeField`).
 */

export const DOCUMENT_FORMATS = [
  'A0',
  'A1',
  'A2',
  'A3',
  'A4',
  'A1_EQ',
  'OUTRO',
] as const;

export type DocumentFormatValue = (typeof DOCUMENT_FORMATS)[number];

export const DOCUMENT_TYPE_FIELD_TIPOS = [
  'string',
  'number',
  'boolean',
  'enum',
  'date',
] as const;

export type DocumentTypeFieldTipo = (typeof DOCUMENT_TYPE_FIELD_TIPOS)[number];

// ─────────────────────────────────────────────────────────────────────
// Query / params
// ─────────────────────────────────────────────────────────────────────

export const contractIdQuerySchema = z.object({
  contractId: z.coerce.number().int().positive({
    message: 'O parâmetro contractId é obrigatório e deve ser um número positivo.',
  }),
});

export const documentTypeIdParamSchema = z.object({
  documentTypeId: z.coerce.number().int().positive({
    message: 'O parâmetro documentTypeId deve ser um número positivo.',
  }),
});

// ─────────────────────────────────────────────────────────────────────
// Numeração configurável
// ─────────────────────────────────────────────────────────────────────

const ALLOWED_SIMPLE_TOKENS = new Set(['DISC', 'PROJ', 'TIPO']);
const SEQ_TOKEN_RE = /^SEQ(?::0?([1-9]|10)d)?$/;
const TOKEN_RE = /\{([^{}]*)\}/g;
const LITERAL_RE = /^[A-Za-z0-9._\/-]*$/;

/**
 * Valida o padrão de numeração e retorna a lista de problemas encontrados.
 * Exportada para testes unitários e reutilização no frontend/etapas futuras.
 *
 * Gramática aceita:
 *   pattern  := (literal | token)+
 *   literal  := [A-Za-z0-9._/-]
 *   token    := "{DISC}" | "{PROJ}" | "{TIPO}" | "{SEQ}" | "{SEQ:0Nd}" (N=1..10)
 * Regras: exatamente um token de sequência, sem chaves sobrando, sem espaços,
 * tamanho máximo 100 caracteres.
 */
export function getNumberingPatternIssues(pattern: string): string[] {
  const issues: string[] = [];

  if (pattern.length === 0) {
    issues.push('O padrão de numeração é obrigatório.');
    return issues;
  }
  if (pattern.length > 100) {
    issues.push('O padrão de numeração deve ter no máximo 100 caracteres.');
  }
  if (/\s/.test(pattern)) {
    issues.push('O padrão de numeração não pode conter espaços.');
  }

  let seqCount = 0;
  let unknownToken = false;
  let invalidSeqToken = false;

  const stripped = pattern.replace(TOKEN_RE, (_match, rawToken: string) => {
    const token = rawToken.trim();
    if (token === 'SEQ' || token.startsWith('SEQ:')) {
      if (!SEQ_TOKEN_RE.test(token)) {
        invalidSeqToken = true;
      } else {
        seqCount += 1;
      }
      return '';
    }
    if (ALLOWED_SIMPLE_TOKENS.has(token)) return '';
    unknownToken = true;
    return '';
  });

  if (unknownToken) {
    issues.push(
      'O padrão de numeração contém token desconhecido. Tokens permitidos: {DISC}, {PROJ}, {TIPO}, {SEQ} e {SEQ:0Nd}.'
    );
  }
  if (invalidSeqToken) {
    issues.push(
      'Token de sequência inválido. Use {SEQ} ou {SEQ:0Nd} com largura de 1 a 10 (ex: {SEQ:04d}).'
    );
  }
  if (/[{}]/.test(stripped)) {
    issues.push('O padrão de numeração contém chaves desbalanceadas.');
  }
  if (!LITERAL_RE.test(stripped)) {
    issues.push(
      'O padrão de numeração contém caracteres inválidos. Use letras, números, ponto, hífen, barra ou sublinhado como separadores.'
    );
  }
  if (seqCount !== 1) {
    issues.push('O padrão de numeração deve conter exatamente um token de sequência ({SEQ} ou {SEQ:0Nd}).');
  }

  return issues;
}

const numberingPatternSchema = z
  .string()
  .trim()
  .min(1, 'O padrão de numeração é obrigatório.')
  .max(100, 'O padrão de numeração deve ter no máximo 100 caracteres.')
  .superRefine((pattern, ctx) => {
    for (const message of getNumberingPatternIssues(pattern)) {
      ctx.addIssue({ code: 'custom', message });
    }
  });

// ─────────────────────────────────────────────────────────────────────
// Campos dinâmicos (DocumentTypeField)
// ─────────────────────────────────────────────────────────────────────

const fieldKeySchema = z
  .string()
  .trim()
  .min(1, 'A chave do campo é obrigatória.')
  .max(100, 'A chave do campo deve ter no máximo 100 caracteres.')
  .regex(
    /^[A-Za-z][A-Za-z0-9_]*$/,
    'A chave deve começar com letra e conter apenas letras, números e sublinhado.'
  );

export const documentTypeFieldSchema = z
  .object({
    nome: z
      .string()
      .trim()
      .min(1, 'O nome do campo é obrigatório.')
      .max(255, 'O nome do campo deve ter no máximo 255 caracteres.'),
    key: fieldKeySchema,
    tipo: z.enum(DOCUMENT_TYPE_FIELD_TIPOS, {
      error: `Tipo de campo inválido. Valores aceitos: ${DOCUMENT_TYPE_FIELD_TIPOS.join(', ')}.`,
    }),
    obrigatorio: z.boolean().optional().default(false),
    opcoes: z
      .array(z.string().trim().min(1).max(255))
      .max(100, 'O campo deve ter no máximo 100 opções.')
      .optional(),
    ordem: z.number().int().min(0).max(10000).optional().default(0),
  })
  .superRefine((field, ctx) => {
    if (field.tipo === 'enum') {
      if (!field.opcoes || field.opcoes.length === 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['opcoes'],
          message: 'Campos do tipo enum exigem ao menos uma opção.',
        });
      } else if (new Set(field.opcoes).size !== field.opcoes.length) {
        ctx.addIssue({
          code: 'custom',
          path: ['opcoes'],
          message: 'As opções do campo enum não podem ser duplicadas.',
        });
      }
    } else if (field.opcoes && field.opcoes.length > 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['opcoes'],
        message: 'Opções só são permitidas para campos do tipo enum.',
      });
    }
  });

export type DocumentTypeFieldInput = z.infer<typeof documentTypeFieldSchema>;

export const documentTypeFieldsSchema = z
  .array(documentTypeFieldSchema)
  .max(100, 'O tipo de documento deve ter no máximo 100 campos.')
  .superRefine((fields, ctx) => {
    const seen = new Map<string, number>();
    fields.forEach((field, index) => {
      const previous = seen.get(field.key);
      if (previous !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: [index, 'key'],
          message: `Chave de campo duplicada: "${field.key}" (já usada na posição ${previous}).`,
        });
      } else {
        seen.set(field.key, index);
      }
    });
  });

// ─────────────────────────────────────────────────────────────────────
// DocumentType
// ─────────────────────────────────────────────────────────────────────

const codigoSchema = z
  .string()
  .trim()
  .min(1, 'O código do tipo de documento é obrigatório.')
  .max(30, 'O código do tipo de documento deve ter no máximo 30 caracteres.')
  .regex(
    /^[A-Za-z0-9_-]+$/,
    'O código deve conter apenas letras, números, hífen ou sublinhado.'
  )
  .transform((value) => value.toUpperCase());

const metadataSchemaSchema = z
  .record(z.string(), z.unknown())
  .nullable()
  .optional();

export const createDocumentTypeSchema = z.object({
  nome: z
    .string()
    .trim()
    .min(1, 'O nome do tipo de documento é obrigatório.')
    .max(255, 'O nome do tipo de documento deve ter no máximo 255 caracteres.'),
  codigo: codigoSchema,
  descricao: z
    .string()
    .trim()
    .max(1000, 'A descrição deve ter no máximo 1000 caracteres.')
    .nullable()
    .optional(),
  numberingPattern: numberingPatternSchema,
  format: z
    .enum(DOCUMENT_FORMATS, {
      error: `Formato inválido. Valores aceitos: ${DOCUMENT_FORMATS.join(', ')}.`,
    })
    .optional(),
  metadataSchema: metadataSchemaSchema,
  isActive: z.boolean().optional(),
  fields: documentTypeFieldsSchema.optional(),
});

export type CreateDocumentTypeInput = z.infer<typeof createDocumentTypeSchema>;

export const updateDocumentTypeSchema = z.object({
  nome: z
    .string()
    .trim()
    .min(1, 'O nome do tipo de documento é obrigatório.')
    .max(255, 'O nome do tipo de documento deve ter no máximo 255 caracteres.')
    .optional(),
  codigo: codigoSchema.optional(),
  descricao: z
    .string()
    .trim()
    .max(1000, 'A descrição deve ter no máximo 1000 caracteres.')
    .nullable()
    .optional(),
  numberingPattern: numberingPatternSchema.optional(),
  format: z
    .enum(DOCUMENT_FORMATS, {
      error: `Formato inválido. Valores aceitos: ${DOCUMENT_FORMATS.join(', ')}.`,
    })
    .optional(),
  metadataSchema: metadataSchemaSchema,
  isActive: z.boolean().optional(),
  fields: documentTypeFieldsSchema.optional(),
});

export type UpdateDocumentTypeInput = z.infer<typeof updateDocumentTypeSchema>;
