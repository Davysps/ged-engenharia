/**
 * FASE 5.2 — Extração de carimbo/legenda com revisão humana (DEC-031).
 *
 * A IA propõe campos estruturados a partir do texto extraído da revisão
 * (`Revision.extractedText`). Nenhum campo é aplicado ao documento sem o
 * aceite explícito de um usuário interno autorizado. Este módulo concentra o
 * catálogo de campos, o prompt, o parser tolerante e a normalização/merge dos
 * valores propostos e revisados.
 */

export const EXTRACTION_FIELD_DEFS = [
  { key: 'codigoDocumento', label: 'Código do documento', maxLength: 255 },
  { key: 'titulo', label: 'Título', maxLength: 500 },
  { key: 'disciplina', label: 'Disciplina', maxLength: 120 },
  { key: 'projectNumber', label: 'Número do projeto', maxLength: 120 },
  { key: 'revisao', label: 'Revisão', maxLength: 40 },
  { key: 'emissor', label: 'Emissor/Elaborador', maxLength: 200 },
  { key: 'dataEmissao', label: 'Data de emissão', maxLength: 10 },
  { key: 'escala', label: 'Escala', maxLength: 60 },
  { key: 'folha', label: 'Folha', maxLength: 60 },
] as const;

export type ExtractionFieldKey = (typeof EXTRACTION_FIELD_DEFS)[number]['key'];

export const EXTRACTION_FIELD_KEYS: ExtractionFieldKey[] = EXTRACTION_FIELD_DEFS.map(
  (def) => def.key
);

const FIELD_DEF_BY_KEY = new Map<string, (typeof EXTRACTION_FIELD_DEFS)[number]>(
  EXTRACTION_FIELD_DEFS.map((def) => [def.key, def])
);

export interface ExtractedField {
  key: ExtractionFieldKey;
  label: string;
  value: string;
  confidence: number;
}

/** Campos que mapeiam direto para colunas do `Document`. */
export const DOCUMENT_DIRECT_FIELDS: Record<string, 'codigoDocumento' | 'titulo' | 'projectNumber' | 'extractedRevision'> = {
  codigoDocumento: 'codigoDocumento',
  titulo: 'titulo',
  projectNumber: 'projectNumber',
  revisao: 'extractedRevision',
};

/** Campos que são preservados em `Document.metadata.carimbo`. */
export const DOCUMENT_METADATA_FIELDS = ['disciplina', 'emissor', 'dataEmissao', 'escala', 'folha'] as const;

export class AiExtractionError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = 'AiExtractionError';
    this.code = code;
    this.status = status;
  }
}

export class AiExtractionInvalidResponseError extends AiExtractionError {
  constructor(message = 'A IA retornou uma resposta de extração inválida.') {
    super('AI_EXTRACTION_INVALID_RESPONSE', message, 502);
    this.name = 'AiExtractionInvalidResponseError';
  }
}

export class AiExtractionInvalidFieldsError extends AiExtractionError {
  constructor(message = 'Campos de extração inválidos.') {
    super('AI_EXTRACTION_INVALID_FIELDS', message, 400);
    this.name = 'AiExtractionInvalidFieldsError';
  }
}

export function getExtractionMaxChars(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.AI_EXTRACTION_MAX_CHARS ?? '12000');
  if (!Number.isFinite(raw)) return 12_000;
  return Math.min(Math.max(Math.floor(raw), 500), 60_000);
}

export function buildExtractionSystemPrompt(): string {
  return [
    'Você é um assistente especializado em engenharia de documentos técnicos.',
    'Sua tarefa é extrair campos do carimbo/legenda (title block) a partir do texto OCR de um PDF.',
    'Responda SOMENTE com JSON válido no formato:',
    '{"fields":[{"key":"<chave>","value":"<valor>","confidence":0.0}]}',
    `Chaves permitidas: ${EXTRACTION_FIELD_KEYS.join(', ')}.`,
    'Use confidence entre 0 e 1. Omita campos não encontrados ou com valor vazio.',
    'Para dataEmissao use o formato YYYY-MM-DD. Para revisao use o rótulo exatamente como no carimbo (ex.: R0, R1, B).',
    'Não invente valores: se não estiver legível no texto, não inclua o campo.',
  ].join('\n');
}

export function buildExtractionUserPrompt(text: string, maxChars = getExtractionMaxChars()): string {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  const truncated = normalized.length > maxChars ? normalized.slice(0, maxChars) : normalized;
  return `Texto extraído da revisão:\n"""\n${truncated}\n"""\n\nExtraia os campos do carimbo/legenda e responda apenas com o JSON.`;
}

/** JSON Schema (subset Gemini) para forçar resposta estruturada. */
export function getExtractionResponseSchema(): Record<string, unknown> {
  return {
    type: 'object',
    properties: {
      fields: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            key: { type: 'string', enum: [...EXTRACTION_FIELD_KEYS] },
            value: { type: 'string' },
            confidence: { type: 'number' },
          },
          required: ['key', 'value', 'confidence'],
        },
      },
    },
    required: ['fields'],
  };
}

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function pad2(value: string): string {
  return value.padStart(2, '0');
}

/** Aceita `YYYY-MM-DD`, `DD/MM/YYYY` ou `DD-MM-YYYY` e devolve ISO ou null. */
export function normalizeExtractionDate(value: string): string | null {
  const trimmed = value.trim();
  let year: number;
  let month: number;
  let day: number;

  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed);
  if (iso) {
    year = Number(iso[1]);
    month = Number(iso[2]);
    day = Number(iso[3]);
  } else {
    const br = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(trimmed);
    if (!br) return null;
    day = Number(br[1]);
    month = Number(br[2]);
    year = Number(br[3]);
  }

  if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${pad2(String(month))}-${pad2(String(day))}`;
}

/** Normaliza um valor bruto para a chave informada; devolve null se inválido/vazio. */
export function normalizeExtractionValue(key: ExtractionFieldKey, raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const def = FIELD_DEF_BY_KEY.get(key);
  if (!def) return null;
  const text = collapseWhitespace(String(raw));
  if (!text) return null;

  if (key === 'dataEmissao') {
    return normalizeExtractionDate(text);
  }

  const clipped = text.length > def.maxLength ? text.slice(0, def.maxLength).trim() : text;
  return clipped || null;
}

function normalizeConfidence(raw: unknown): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return 0;
  const clamped = Math.min(Math.max(parsed, 0), 1);
  return Math.round(clamped * 1000) / 1000;
}

function stripJsonFence(rawText: string): string {
  const trimmed = rawText.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenced ? fenced[1]?.trim() ?? trimmed : trimmed;
}

function toExtractedField(key: ExtractionFieldKey, rawValue: unknown, rawConfidence: unknown): ExtractedField | null {
  const value = normalizeExtractionValue(key, rawValue);
  if (value === null) return null;
  const def = FIELD_DEF_BY_KEY.get(key)!;
  return {
    key,
    label: def.label,
    value,
    confidence: normalizeConfidence(rawConfidence),
  };
}

/**
 * Interpreta a resposta textual do provedor. Aceita `{ fields: [...] }`, um
 * array direto ou um objeto mapa `{ chave: valor }`. Ignora chaves
 * desconhecidas e valores vazios; lança erro tipado se não for JSON.
 */
export function parseExtractionResponse(rawText: string): ExtractedField[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripJsonFence(rawText));
  } catch {
    throw new AiExtractionInvalidResponseError('A resposta da IA não é um JSON válido.');
  }

  const found = new Map<ExtractionFieldKey, ExtractedField>();

  const add = (keyRaw: unknown, valueRaw: unknown, confidenceRaw: unknown) => {
    if (typeof keyRaw !== 'string') return;
    if (!FIELD_DEF_BY_KEY.has(keyRaw)) return;
    const key = keyRaw as ExtractionFieldKey;
    if (found.has(key)) return;
    const field = toExtractedField(key, valueRaw, confidenceRaw);
    if (field) found.set(key, field);
  };

  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      if (item && typeof item === 'object') {
        const entry = item as Record<string, unknown>;
        add(entry.key, entry.value, entry.confidence);
      }
    }
  } else if (parsed && typeof parsed === 'object') {
    const root = parsed as Record<string, unknown>;
    if (Array.isArray(root.fields)) {
      for (const item of root.fields) {
        if (item && typeof item === 'object') {
          const entry = item as Record<string, unknown>;
          add(entry.key, entry.value, entry.confidence);
        }
      }
    } else if ('fields' in root && root.fields !== undefined && !Array.isArray(root.fields)) {
      throw new AiExtractionInvalidResponseError('O campo "fields" da resposta deve ser uma lista.');
    } else {
      for (const [key, value] of Object.entries(root)) {
        if (value && typeof value === 'object' && !Array.isArray(value)) {
          const entry = value as Record<string, unknown>;
          add(key, entry.value, entry.confidence);
        } else {
          add(key, value, 1);
        }
      }
    }
  } else {
    throw new AiExtractionInvalidResponseError();
  }

  return EXTRACTION_FIELD_DEFS.map((def) => found.get(def.key)).filter(
    (field): field is ExtractedField => Boolean(field)
  );
}

export function fieldsToRecord(fields: ExtractedField[]): Partial<Record<ExtractionFieldKey, string>> {
  const record: Partial<Record<ExtractionFieldKey, string>> = {};
  for (const field of fields) {
    record[field.key] = field.value;
  }
  return record;
}

/**
 * Aplica overrides humanos sobre os campos propostos. `null`/string vazia
 * removem o campo (não será aplicado). Chave desconhecida ou data inválida
 * lança `AiExtractionInvalidFieldsError`.
 */
export function mergeReviewedFields(
  proposed: ExtractedField[],
  overrides?: Record<string, unknown>
): Partial<Record<ExtractionFieldKey, string>> {
  const result = fieldsToRecord(proposed);

  if (overrides !== undefined) {
    for (const [key, raw] of Object.entries(overrides)) {
      if (!FIELD_DEF_BY_KEY.has(key)) {
        throw new AiExtractionInvalidFieldsError(`Campo desconhecido na revisão: ${key}.`);
      }
      const typedKey = key as ExtractionFieldKey;
      if (raw === null || raw === undefined || (typeof raw === 'string' && raw.trim() === '')) {
        delete result[typedKey];
        continue;
      }
      if (typeof raw !== 'string' && typeof raw !== 'number') {
        throw new AiExtractionInvalidFieldsError(`Valor inválido para o campo ${key}.`);
      }
      const text = String(raw).trim();
      const normalized = normalizeExtractionValue(typedKey, text);
      if (normalized === null) {
        throw new AiExtractionInvalidFieldsError(
          typedKey === 'dataEmissao'
            ? 'Data de emissão inválida (use YYYY-MM-DD ou DD/MM/YYYY).'
            : `Valor inválido para o campo ${key}.`
        );
      }
      result[typedKey] = normalized;
    }
  }

  return result;
}

export interface AppliedExtractionMapping {
  documentData: {
    codigoDocumento?: string;
    titulo?: string;
    projectNumber?: string | null;
    extractedRevision?: string | null;
  };
  metadataEntries: Partial<Record<(typeof DOCUMENT_METADATA_FIELDS)[number], string>>;
  appliedFields: Partial<Record<ExtractionFieldKey, string>>;
}

/** Separa os campos revisados entre colunas do Document e metadados do carimbo. */
export function mapReviewedFieldsToDocument(
  fields: Partial<Record<ExtractionFieldKey, string>>
): AppliedExtractionMapping {
  const documentData: AppliedExtractionMapping['documentData'] = {};
  const metadataEntries: AppliedExtractionMapping['metadataEntries'] = {};
  const appliedFields: AppliedExtractionMapping['appliedFields'] = {};

  for (const [key, value] of Object.entries(fields)) {
    if (typeof value !== 'string' || !value.trim()) continue;
    const typedKey = key as ExtractionFieldKey;
    appliedFields[typedKey] = value;
    const direct = DOCUMENT_DIRECT_FIELDS[typedKey];
    if (direct) {
      documentData[direct] = value;
      continue;
    }
    if ((DOCUMENT_METADATA_FIELDS as readonly string[]).includes(typedKey)) {
      metadataEntries[typedKey as (typeof DOCUMENT_METADATA_FIELDS)[number]] = value;
    }
  }

  return { documentData, metadataEntries, appliedFields };
}

/** Faz merge dos campos do carimbo em `Document.metadata` preservando o restante. */
export function mergeDocumentCarimboMetadata(
  existing: unknown,
  entries: Partial<Record<string, string>>
): Record<string, unknown> | null {
  if (Object.keys(entries).length === 0) return null;
  const base =
    existing && typeof existing === 'object' && !Array.isArray(existing)
      ? { ...(existing as Record<string, unknown>) }
      : {};
  const currentCarimbo =
    base.carimbo && typeof base.carimbo === 'object' && !Array.isArray(base.carimbo)
      ? { ...(base.carimbo as Record<string, unknown>) }
      : {};
  Object.assign(currentCarimbo, entries);
  base.carimbo = currentCarimbo;
  return base;
}
