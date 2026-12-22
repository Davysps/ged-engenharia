/**
 * FASE 5.1 — Contratos do gateway de IA agnóstico (DEC-030).
 *
 * O gateway expõe uma interface única (`AiProvider`) implementada por Gemini
 * (padrão), OpenAI (fallback) e Noop (sem chave). Nenhum módulo de domínio
 * chama um provedor diretamente: todos passam pelo `AiService`, que aplica
 * feature flag, orçamento e log de custo.
 */

export type AiRole = 'user' | 'assistant';

export interface AiMessage {
  role: AiRole;
  content: string;
}

export interface AiCompletionRequest {
  system?: string | undefined;
  messages: AiMessage[];
  temperature?: number | undefined;
  maxOutputTokens?: number | undefined;
  responseMimeType?: 'text/plain' | 'application/json' | undefined;
  responseSchema?: Record<string, unknown> | undefined;
  model?: string | undefined;
}

export interface AiUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface AiCompletionResult {
  text: string;
  usage: AiUsage;
  provider: string;
  model: string;
}

/** Dimensão fixa dos embeddings no pgvector (`DocumentChunk.embedding`). */
export const AI_EMBEDDING_DIMENSIONS = 768;

export interface AiEmbeddingRequest {
  texts: string[];
  model?: string | undefined;
}

export interface AiEmbeddingResult {
  embeddings: number[][];
  usage: AiUsage;
  provider: string;
  model: string;
}

export interface AiProvider {
  readonly name: string;
  defaultModel(): string;
  defaultEmbeddingModel(): string;
  isConfigured(): boolean;
  complete(request: AiCompletionRequest): Promise<AiCompletionResult>;
  embed(request: AiEmbeddingRequest): Promise<AiEmbeddingResult>;
}

/** Estimativa conservadora de tokens (usada quando o provedor não informa uso). */
export function estimateTokenCount(texts: string[]): number {
  let chars = 0;
  for (const text of texts) chars += text.length;
  return Math.max(1, Math.ceil(chars / 4));
}

export function validateEmbeddings(
  provider: string,
  rawVectors: unknown,
  expectedCount: number
): number[][] {
  if (!Array.isArray(rawVectors) || rawVectors.length !== expectedCount) {
    throw new AiProviderRequestError(
      provider,
      `Provedor retornou quantidade inesperada de embeddings (esperado ${expectedCount}).`
    );
  }
  return rawVectors.map((raw) => {
    if (!Array.isArray(raw) || raw.length !== AI_EMBEDDING_DIMENSIONS) {
      throw new AiProviderRequestError(
        provider,
        `Embedding com dimensão inválida (esperado ${AI_EMBEDDING_DIMENSIONS}).`
      );
    }
    const vector = raw.map((value) => Number(value));
    if (vector.some((value) => !Number.isFinite(value))) {
      throw new AiProviderRequestError(provider, 'Embedding contém valores não numéricos.');
    }
    return vector;
  });
}

export class AiError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'AiError';
    this.code = code;
  }
}

export class AiProviderNotConfiguredError extends AiError {
  readonly provider: string;

  constructor(provider = 'noop') {
    super(
      'AI_NOT_CONFIGURED',
      'Provedor de IA não configurado. Defina GEMINI_API_KEY (ou OPENAI_API_KEY) para habilitar a inteligência.'
    );
    this.name = 'AiProviderNotConfiguredError';
    this.provider = provider;
  }
}

export class AiProviderRequestError extends AiError {
  readonly provider: string;
  readonly status: number | undefined;

  constructor(provider: string, message: string, status?: number) {
    super('AI_PROVIDER_ERROR', message);
    this.name = 'AiProviderRequestError';
    this.provider = provider;
    this.status = status;
  }
}

export function toTokenCount(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
}
