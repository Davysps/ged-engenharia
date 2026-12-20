import { z } from 'zod';
import { DOCUMENT_FORMATS } from '../documentTypes/documentType.schemas';

/**
 * Schemas Zod para validação de payloads e query params do módulo de
 * Documentos.
 *
 * Todos os schemas são estáticos e stateless, seguindo o princípio
 * de imutabilidade e reutilização. O controller os aplica via `.parse()`
 * antes de delegar para o service.
 */

/** Estados de informação ISO 19650 (Fase 3). */
export const INFORMATION_STATES = ['WIP', 'SHARED', 'PUBLISHED', 'ARCHIVED'] as const;
/** Códigos de adequação ISO 19650 (Fase 3). */
export const SUITABILITY_CODES = [
  'S0',
  'S1',
  'S2',
  'S3',
  'S4',
  'S5',
  'S6',
  'S7',
] as const;

// ─────────────────────────────────────────────────────────────────────
// Query Params de Listagem (Busca Avançada / Filtros Refinados)
// ─────────────────────────────────────────────────────────────────────
export const documentListQuerySchema = z.object({
  // Termo de busca livre (código ou título do documento)
  busca: z
    .string()
    .trim()
    .max(255, 'O termo de busca deve ter no máximo 255 caracteres.')
    .optional()
    .or(z.literal('')),
  // Filtro por Disciplina do Contrato (ContractDiscipline.id)
  disciplinaId: z.coerce
    .number()
    .int()
    .positive({ message: 'O parâmetro disciplinaId deve ser um número positivo.' })
    .optional(),
  // Filtro por Pacote de Trabalho (WorkPackage.id)
  pacoteId: z.coerce
    .number()
    .int()
    .positive({ message: 'O parâmetro pacoteId deve ser um número positivo.' })
    .optional(),
});

export type DocumentListQueryInput = z.infer<typeof documentListQuerySchema>;

// ─────────────────────────────────────────────────────────────────────
// Upload de Documento (R0) — campos do FormData (todos chegam como string)
// ─────────────────────────────────────────────────────────────────────
const optionalIntFromForm = z.preprocess(
  (value) => (value === undefined || value === null || value === '' ? undefined : Number(value)),
  z.number().int().positive().optional()
);

export const uploadDocumentSchema = z.object({
  contractId: z.coerce.number().int().positive({
    message: 'O parâmetro contractId é obrigatório e deve ser um número positivo.',
  }),
  codigoDocumento: z
    .string()
    .trim()
    .max(255, 'O código do documento deve ter no máximo 255 caracteres.')
    .optional(),
  titulo: z
    .string()
    .min(1, 'O título do documento é obrigatório.')
    .max(500, 'O título do documento deve ter no máximo 500 caracteres.'),
  // ÉPICO 7.5: Vínculos opcionais (string vazia ou ausente = sem vínculo)
  workPackageId: optionalIntFromForm,
  contractDisciplineId: optionalIntFromForm,
  // FASE 3.3: tipo de documento (numeração automática + metadados dinâmicos)
  documentTypeId: optionalIntFromForm,
  metadata: z.record(z.string(), z.unknown()).optional(),
  // FASE 3.3: campos ISO 19650 / formato físico da revisão R0
  format: z
    .enum(DOCUMENT_FORMATS, {
      error: `Formato inválido. Valores aceitos: ${DOCUMENT_FORMATS.join(', ')}.`,
    })
    .optional(),
  informationState: z
    .enum(INFORMATION_STATES, {
      error: `Estado de informação inválido. Valores aceitos: ${INFORMATION_STATES.join(', ')}.`,
    })
    .optional(),
  suitabilityCode: z
    .enum(SUITABILITY_CODES, {
      error: `Código de adequação inválido. Valores aceitos: ${SUITABILITY_CODES.join(', ')}.`,
    })
    .optional(),
  classification: z
    .string()
    .trim()
    .max(100, 'A classificação deve ter no máximo 100 caracteres.')
    .nullable()
    .optional(),
  pageCount: z.preprocess(
    (value) => (value === undefined || value === null || value === '' ? undefined : Number(value)),
    z.number().int().positive().max(100000).optional()
  ),
  thumbnailUrl: z
    .string()
    .trim()
    .max(2000, 'A URL da miniatura deve ter no máximo 2000 caracteres.')
    .optional(),
  originalFileName: z
    .string()
    .trim()
    .max(255, 'O nome original do arquivo deve ter no máximo 255 caracteres.')
    .optional(),
  convertedFrom: z
    .string()
    .trim()
    .max(50, 'A origem de conversão deve ter no máximo 50 caracteres.')
    .optional(),
  // FASE 2 (Nível Enterprise): S3 Pre-signed URLs.
  // O arquivo já está no bucket quando o Backend é notificado; a fileKey
  // (retornada por POST /documents/presigned-url) é a única referência física.
  //
  // DOCUMENTOS "CASCA" (Shell): o arquivo físico é OPCIONAL no cadastro.
  // Sem fileKey, o Backend cria apenas os metadados do Documento (placeholder
  // no MDR) e PULA o fluxo S3 + criação da revisão R0 — o físico chega depois,
  // numa subida de revisão (uploadRevision).
  fileKey: z
    .string()
    .trim()
    .min(1, 'A fileKey do arquivo enviado ao S3 é obrigatória.')
    .optional()
    .or(z.literal('')),
}).superRefine((data, ctx) => {
  const hasCodigo = !!data.codigoDocumento && data.codigoDocumento.length > 0;
  if (!hasCodigo && !data.documentTypeId) {
    ctx.addIssue({
      code: 'custom',
      path: ['codigoDocumento'],
      message:
        'Informe o código do documento (codigoDocumento) ou um tipo de documento (documentTypeId) para numeração automática.',
    });
  }
});

export type UploadDocumentInput = z.infer<typeof uploadDocumentSchema>;

/**
 * FASE 3.3: payload de submissão de revisão (R+1 ou R0 de documento casca) já
 * com a fileKey do S3 e os campos ISO 19650/formato físico opcionais.
 */
export const uploadRevisionSchema = z.object({
  fileKey: z
    .string()
    .trim()
    .min(1, 'Nenhum arquivo físico foi submetido.'),
  format: z
    .enum(DOCUMENT_FORMATS, {
      error: `Formato inválido. Valores aceitos: ${DOCUMENT_FORMATS.join(', ')}.`,
    })
    .optional(),
  informationState: z
    .enum(INFORMATION_STATES, {
      error: `Estado de informação inválido. Valores aceitos: ${INFORMATION_STATES.join(', ')}.`,
    })
    .optional(),
  suitabilityCode: z
    .enum(SUITABILITY_CODES, {
      error: `Código de adequação inválido. Valores aceitos: ${SUITABILITY_CODES.join(', ')}.`,
    })
    .optional(),
  classification: z
    .string()
    .trim()
    .max(100, 'A classificação deve ter no máximo 100 caracteres.')
    .nullable()
    .optional(),
  pageCount: z.preprocess(
    (value) => (value === undefined || value === null || value === '' ? undefined : Number(value)),
    z.number().int().positive().max(100000).optional()
  ),
  thumbnailUrl: z
    .string()
    .trim()
    .max(2000, 'A URL da miniatura deve ter no máximo 2000 caracteres.')
    .optional(),
  originalFileName: z
    .string()
    .trim()
    .max(255, 'O nome original do arquivo deve ter no máximo 255 caracteres.')
    .optional(),
  convertedFrom: z
    .string()
    .trim()
    .max(50, 'A origem de conversão deve ter no máximo 50 caracteres.')
    .optional(),
});

export type UploadRevisionInput = z.infer<typeof uploadRevisionSchema>;

// ─────────────────────────────────────────────────────────────────────
// Solicitação de Pre-signed URL (FASE 2 — Nível Enterprise)
// O Frontend informa apenas nome e tipo do arquivo; o Backend gera a URL
// PUT autenticada e a fileKey que será usada na etapa de confirmação.
// ─────────────────────────────────────────────────────────────────────
const presignedFileSchema = z.object({
  fileName: z
    .string()
    .trim()
    .min(1, 'O nome do arquivo é obrigatório.')
    .max(255, 'O nome do arquivo deve ter no máximo 255 caracteres.'),
  fileType: z
    .string()
    .trim()
    .min(1, 'O tipo do arquivo (MIME) é obrigatório.')
    .max(100, 'O tipo do arquivo (MIME) deve ter no máximo 100 caracteres.'),
});

export const presignedUrlSchema = z.union([
  presignedFileSchema.extend({
    contractId: z.coerce.number().int().positive(),
  }),
  presignedFileSchema.extend({
    documentId: z.coerce.number().int().positive(),
  }),
]);

export type PresignedUrlInput = z.infer<typeof presignedUrlSchema>;

// ─────────────────────────────────────────────────────────────────────
// Parâmetro de rota: documentId
// ─────────────────────────────────────────────────────────────────────
export const documentIdParamSchema = z.object({
  id: z.coerce.number().int().positive({
    message: 'O parâmetro id deve ser um número positivo.',
  }),
});

export type DocumentIdParamInput = z.infer<typeof documentIdParamSchema>;
