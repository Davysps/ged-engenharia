/**
 * FASE 5.3 — Busca semântica com pgvector e assistente RAG com citações (DEC-032).
 *
 * Este módulo concentra o chunking determinístico do texto OCR, a
 * serialização segura de vetores para SQL parametrizado e o prompt/parser da
 * resposta RAG. Nenhum texto de um contrato sai do tenant: a filtragem por
 * contrato acontece no SQL e é reforçada pela RLS.
 */

import { AI_EMBEDDING_DIMENSIONS } from './types';

export interface SemanticChunk {
  chunkIndex: number;
  content: string;
  charStart: number;
  charEnd: number;
}

export interface ChunkingConfig {
  maxChars: number;
  overlapChars: number;
  maxChunks: number;
}

const DEFAULT_CHUNK_MAX_CHARS = 1200;
const DEFAULT_CHUNK_OVERLAP_CHARS = 150;
const DEFAULT_MAX_CHUNKS = 200;
const DEFAULT_EMBEDDING_BATCH_SIZE = 16;

function parseClampedInt(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(Math.floor(parsed), min), max);
}

export function getChunkingConfig(env: NodeJS.ProcessEnv = process.env): ChunkingConfig {
  const maxChars = parseClampedInt(
    env.AI_CHUNK_MAX_CHARS,
    DEFAULT_CHUNK_MAX_CHARS,
    200,
    8000
  );
  const maxOverlap = Math.floor(maxChars / 2);
  const overlapChars = parseClampedInt(
    env.AI_CHUNK_OVERLAP_CHARS,
    Math.min(DEFAULT_CHUNK_OVERLAP_CHARS, maxOverlap),
    0,
    maxOverlap
  );
  const maxChunks = parseClampedInt(
    env.AI_MAX_CHUNKS_PER_REVISION,
    DEFAULT_MAX_CHUNKS,
    1,
    500
  );
  return { maxChars, overlapChars, maxChunks };
}

export function getEmbeddingBatchSize(env: NodeJS.ProcessEnv = process.env): number {
  return parseClampedInt(env.AI_EMBEDDING_BATCH_SIZE, DEFAULT_EMBEDDING_BATCH_SIZE, 1, 64);
}

/**
 * Divide o texto OCR em chunks com sobreposição, preferindo quebras em
 * parágrafos/frases/espaços. `charStart`/`charEnd` referem-se ao texto
 * normalizado (quebras de linha unificadas e NUL removido).
 */
export function splitTextIntoChunks(
  text: string,
  options: Partial<ChunkingConfig> = {}
): SemanticChunk[] {
  if (typeof text !== 'string') return [];
  const cleaned = text.replace(/\u0000/g, '').replace(/\r\n?/g, '\n');
  if (!cleaned.trim()) return [];

  const defaults = getChunkingConfig();
  const maxChars = parseClampedInt(
    options.maxChars !== undefined ? String(options.maxChars) : undefined,
    defaults.maxChars,
    200,
    8000
  );
  const maxOverlap = Math.floor(maxChars / 2);
  const overlapChars = parseClampedInt(
    options.overlapChars !== undefined ? String(options.overlapChars) : undefined,
    Math.min(defaults.overlapChars, maxOverlap),
    0,
    maxOverlap
  );
  const maxChunks = parseClampedInt(
    options.maxChunks !== undefined ? String(options.maxChunks) : undefined,
    defaults.maxChunks,
    1,
    500
  );

  const chunks: SemanticChunk[] = [];
  const length = cleaned.length;
  let start = 0;

  while (start < length && chunks.length < maxChunks) {
    let end = Math.min(start + maxChars, length);

    if (end < length) {
      const window = cleaned.slice(start, end);
      const minBreak = start + Math.ceil(maxChars * 0.6);
      let breakAt = -1;

      const newline = window.lastIndexOf('\n');
      if (newline >= 0 && start + newline >= minBreak) {
        breakAt = start + newline + 1;
      } else {
        const sentence = Math.max(
          window.lastIndexOf('. '),
          window.lastIndexOf('; '),
          window.lastIndexOf('? '),
          window.lastIndexOf('! ')
        );
        if (sentence >= 0 && start + sentence + 2 >= minBreak) {
          breakAt = start + sentence + 2;
        } else {
          const space = window.lastIndexOf(' ');
          if (space >= 0 && start + space >= minBreak) {
            breakAt = start + space + 1;
          }
        }
      }
      if (breakAt > start) end = breakAt;
    }

    const raw = cleaned.slice(start, end);
    const trimmed = raw.trim();
    if (trimmed) {
      const leading = raw.indexOf(trimmed);
      chunks.push({
        chunkIndex: chunks.length,
        content: trimmed,
        charStart: start + (leading >= 0 ? leading : 0),
        charEnd: start + (leading >= 0 ? leading : 0) + trimmed.length,
      });
    }

    if (end >= length) break;
    let nextStart = end - overlapChars;
    if (nextStart <= start) nextStart = end;
    start = nextStart;
  }

  return chunks;
}

/** Valida o vetor e devolve o literal pgvector `[x,y,...]` para SQL parametrizado. */
export function toVectorLiteral(
  vector: unknown,
  expectedDimensions: number = AI_EMBEDDING_DIMENSIONS
): string {
  if (!Array.isArray(vector) || vector.length !== expectedDimensions) {
    throw new Error(`Vetor inválido: esperado array com ${expectedDimensions} dimensões.`);
  }
  const values = vector.map((value) => Number(value));
  if (values.some((value) => !Number.isFinite(value))) {
    throw new Error('Vetor inválido: contém valores não numéricos.');
  }
  return `[${values.join(',')}]`;
}

export function makeSnippet(content: string, maxLength = 320): string {
  const normalized = content.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, Math.max(maxLength - 1, 1)).trimEnd()}…`;
}

export class AiSemanticError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = 'AiSemanticError';
    this.code = code;
    this.status = status;
  }
}

export class AiRagInvalidResponseError extends AiSemanticError {
  constructor(message = 'A IA retornou uma resposta RAG inválida.') {
    super('AI_RAG_INVALID_RESPONSE', message, 502);
    this.name = 'AiRagInvalidResponseError';
  }
}

export interface RagSourcePrompt {
  index: number;
  codigoDocumento: string;
  titulo: string;
  versionLabel: string;
  content: string;
}

export function buildRagSystemPrompt(): string {
  return [
    'Você é o assistente técnico do Bramen Docs para documentos de engenharia.',
    'Responda à pergunta usando SOMENTE as fontes numeradas fornecidas no contexto.',
    'Cada afirmação relevante deve citar a fonte usada no formato [n].',
    'Responda SOMENTE com JSON válido no formato:',
    '{"answer":"<resposta em português>","citations":[<índices numéricos das fontes usadas>]}',
    'Use apenas índices existentes entre as fontes fornecidas, sem repetição.',
    'Se as fontes não contiverem a resposta, diga que não encontrou a informação nos documentos disponíveis e devolva citations como [].',
    'Nunca invente dados, códigos, revisões ou valores que não estejam nas fontes.',
  ].join('\n');
}

export function buildRagUserPrompt(question: string, sources: RagSourcePrompt[]): string {
  const blocks = sources
    .map(
      (source) =>
        `[${source.index}] Documento: ${source.codigoDocumento} — ${source.titulo} (Revisão ${source.versionLabel})\n${source.content}`
    )
    .join('\n\n');
  return `Pergunta: ${question.trim()}\n\nFontes:\n${blocks}\n\nResponda apenas com o JSON conforme instruído.`;
}

/** JSON Schema (subset Gemini) para forçar resposta estruturada com citações. */
export function getRagResponseSchema(): Record<string, unknown> {
  return {
    type: 'object',
    properties: {
      answer: { type: 'string' },
      citations: {
        type: 'array',
        items: { type: 'integer' },
      },
    },
    required: ['answer', 'citations'],
  };
}

function stripJsonFence(rawText: string): string {
  const trimmed = rawText.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenced ? fenced[1]?.trim() ?? trimmed : trimmed;
}

function extractCitationIndex(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isInteger(raw) ? raw : null;
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const entry = raw as Record<string, unknown>;
    const candidate = entry.index ?? entry.source ?? entry.id;
    return typeof candidate === 'number' && Number.isInteger(candidate) ? candidate : null;
  }
  return null;
}

/**
 * Interpreta a resposta JSON do assistente RAG. Aceita cercas markdown e
 * citações como números ou objetos `{ index }`; descarta índices fora do
 * intervalo de fontes e duplicados. Formato inválido lança erro tipado.
 */
export function parseRagResponse(
  rawText: string,
  sourceCount: number
): { answer: string; citationIndices: number[] } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripJsonFence(rawText));
  } catch {
    throw new AiRagInvalidResponseError('A resposta da IA não é um JSON válido.');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new AiRagInvalidResponseError();
  }
  const root = parsed as Record<string, unknown>;
  const answer = typeof root.answer === 'string' ? root.answer.trim() : '';
  if (!answer) {
    throw new AiRagInvalidResponseError('A resposta da IA não contém texto.');
  }

  const rawCitations = root.citations ?? [];
  if (!Array.isArray(rawCitations)) {
    throw new AiRagInvalidResponseError('O campo "citations" da resposta deve ser uma lista.');
  }

  const citationIndices: number[] = [];
  for (const item of rawCitations) {
    const index = extractCitationIndex(item);
    if (index === null) continue;
    if (index < 1 || index > sourceCount) continue;
    if (!citationIndices.includes(index)) citationIndices.push(index);
  }

  return { answer, citationIndices };
}
