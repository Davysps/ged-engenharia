import {
  AiProviderNotConfiguredError,
  AiProviderRequestError,
  estimateTokenCount,
  toTokenCount,
  validateEmbeddings,
  type AiCompletionRequest,
  type AiCompletionResult,
  type AiEmbeddingRequest,
  type AiEmbeddingResult,
  type AiProvider,
} from './types';
import { getAiTimeoutMs, requestProviderJson } from './http';

const DEFAULT_GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta';
const DEFAULT_GEMINI_MODEL = 'gemini-2.0-flash';
const DEFAULT_GEMINI_EMBEDDING_MODEL = 'text-embedding-004';

export class GeminiProvider implements AiProvider {
  readonly name = 'gemini';
  private readonly env: NodeJS.ProcessEnv;

  constructor(env: NodeJS.ProcessEnv = process.env) {
    this.env = env;
  }

  isConfigured(): boolean {
    return Boolean(this.env.GEMINI_API_KEY?.trim());
  }

  defaultModel(): string {
    return this.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  }

  defaultEmbeddingModel(): string {
    return this.env.GEMINI_EMBEDDING_MODEL?.trim() || DEFAULT_GEMINI_EMBEDDING_MODEL;
  }

  private baseUrl(): string {
    return (this.env.GEMINI_API_URL?.trim() || DEFAULT_GEMINI_URL).replace(/\/+$/, '');
  }

  async complete(request: AiCompletionRequest): Promise<AiCompletionResult> {
    if (!this.isConfigured()) {
      throw new AiProviderNotConfiguredError(this.name);
    }
    const apiKey = this.env.GEMINI_API_KEY!.trim();
    const model = request.model?.trim() || this.defaultModel();
    const url = `${this.baseUrl()}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const generationConfig: Record<string, unknown> = {};
    if (request.temperature !== undefined) generationConfig.temperature = request.temperature;
    if (request.maxOutputTokens !== undefined) generationConfig.maxOutputTokens = request.maxOutputTokens;
    if (request.responseMimeType) generationConfig.responseMimeType = request.responseMimeType;
    if (request.responseSchema) generationConfig.responseSchema = request.responseSchema;

    const body: Record<string, unknown> = {
      contents: request.messages.map((message) => ({
        role: message.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: message.content }],
      })),
    };
    if (request.system) {
      body.systemInstruction = { parts: [{ text: request.system }] };
    }
    if (Object.keys(generationConfig).length > 0) {
      body.generationConfig = generationConfig;
    }

    const { data } = await requestProviderJson(
      this.name,
      url,
      { body: JSON.stringify(body) },
      getAiTimeoutMs(this.env)
    );

    const root = (data ?? {}) as Record<string, unknown>;
    const candidates = Array.isArray(root.candidates)
      ? (root.candidates as Array<Record<string, unknown>>)
      : [];
    const content = candidates[0]?.content as Record<string, unknown> | undefined;
    const parts = Array.isArray(content?.parts)
      ? (content!.parts as Array<{ text?: unknown }>)
      : [];
    const text = parts
      .map((part) => (typeof part?.text === 'string' ? part.text : ''))
      .join('');

    if (!text) {
      throw new AiProviderRequestError(this.name, 'Resposta do provedor sem texto.');
    }

    const usageMeta = (root.usageMetadata ?? {}) as Record<string, unknown>;
    const promptTokens = toTokenCount(usageMeta.promptTokenCount);
    const completionTokens = toTokenCount(usageMeta.candidatesTokenCount);
    const totalTokens = toTokenCount(usageMeta.totalTokenCount) || promptTokens + completionTokens;

    return {
      text,
      usage: { promptTokens, completionTokens, totalTokens },
      provider: this.name,
      model,
    };
  }

  async embed(request: AiEmbeddingRequest): Promise<AiEmbeddingResult> {
    if (!this.isConfigured()) {
      throw new AiProviderNotConfiguredError(this.name);
    }
    const texts = request.texts ?? [];
    const model = request.model?.trim() || this.defaultEmbeddingModel();
    if (texts.length === 0) {
      return {
        embeddings: [],
        usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
        provider: this.name,
        model,
      };
    }

    const apiKey = this.env.GEMINI_API_KEY!.trim();
    const url = `${this.baseUrl()}/models/${encodeURIComponent(model)}:batchEmbedContents?key=${encodeURIComponent(apiKey)}`;
    const body = {
      requests: texts.map((text) => ({
        model: `models/${model}`,
        content: { parts: [{ text }] },
      })),
    };

    const { data } = await requestProviderJson(
      this.name,
      url,
      { body: JSON.stringify(body) },
      getAiTimeoutMs(this.env)
    );

    const root = (data ?? {}) as Record<string, unknown>;
    const rawVectors = Array.isArray(root.embeddings)
      ? (root.embeddings as Array<Record<string, unknown>>).map((item) => item?.values)
      : [];
    const embeddings = validateEmbeddings(this.name, rawVectors, texts.length);
    const usageMeta = (root.usageMetadata ?? {}) as Record<string, unknown>;
    const promptTokens =
      toTokenCount(usageMeta.promptTokenCount) || estimateTokenCount(texts);
    const completionTokens = toTokenCount(usageMeta.candidatesTokenCount);
    const totalTokens = toTokenCount(usageMeta.totalTokenCount) || promptTokens + completionTokens;

    return {
      embeddings,
      usage: { promptTokens, completionTokens, totalTokens },
      provider: this.name,
      model,
    };
  }
}
