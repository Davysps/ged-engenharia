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

export interface AiProvider {
  readonly name: string;
  defaultModel(): string;
  isConfigured(): boolean;
  complete(request: AiCompletionRequest): Promise<AiCompletionResult>;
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
