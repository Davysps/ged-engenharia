import {
  AiProviderNotConfiguredError,
  AiProviderRequestError,
  toTokenCount,
  type AiCompletionRequest,
  type AiCompletionResult,
  type AiProvider,
} from './types';
import { getAiTimeoutMs, requestProviderJson } from './http';

const DEFAULT_OPENAI_URL = 'https://api.openai.com/v1';
const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini';

export class OpenAiProvider implements AiProvider {
  readonly name = 'openai';
  private readonly env: NodeJS.ProcessEnv;

  constructor(env: NodeJS.ProcessEnv = process.env) {
    this.env = env;
  }

  isConfigured(): boolean {
    return Boolean(this.env.OPENAI_API_KEY?.trim());
  }

  defaultModel(): string {
    return this.env.OPENAI_MODEL?.trim() || DEFAULT_OPENAI_MODEL;
  }

  async complete(request: AiCompletionRequest): Promise<AiCompletionResult> {
    if (!this.isConfigured()) {
      throw new AiProviderNotConfiguredError(this.name);
    }
    const apiKey = this.env.OPENAI_API_KEY!.trim();
    const model = request.model?.trim() || this.defaultModel();
    const baseUrl = (this.env.OPENAI_API_URL?.trim() || DEFAULT_OPENAI_URL).replace(/\/+$/, '');
    const url = `${baseUrl}/chat/completions`;

    const messages: Array<{ role: string; content: string }> = [];
    if (request.system) {
      messages.push({ role: 'system', content: request.system });
    }
    for (const message of request.messages) {
      messages.push({ role: message.role, content: message.content });
    }

    const body: Record<string, unknown> = {
      model,
      messages,
      // Sem retenção/treino: a API não armazena o conteúdo para treinamento.
      store: false,
    };
    if (request.temperature !== undefined) body.temperature = request.temperature;
    if (request.maxOutputTokens !== undefined) body.max_tokens = request.maxOutputTokens;
    if (request.responseMimeType === 'application/json') {
      body.response_format = { type: 'json_object' };
    }

    const { data } = await requestProviderJson(
      this.name,
      url,
      {
        headers: { authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(body),
      },
      getAiTimeoutMs(this.env)
    );

    const root = (data ?? {}) as Record<string, unknown>;
    const choices = Array.isArray(root.choices)
      ? (root.choices as Array<Record<string, unknown>>)
      : [];
    const message = choices[0]?.message as Record<string, unknown> | undefined;
    const text = typeof message?.content === 'string' ? message.content : '';
    if (!text) {
      throw new AiProviderRequestError(this.name, 'Resposta do provedor sem texto.');
    }

    const usage = (root.usage ?? {}) as Record<string, unknown>;
    const promptTokens = toTokenCount(usage.prompt_tokens);
    const completionTokens = toTokenCount(usage.completion_tokens);
    const totalTokens = toTokenCount(usage.total_tokens) || promptTokens + completionTokens;

    return {
      text,
      usage: { promptTokens, completionTokens, totalTokens },
      provider: this.name,
      model,
    };
  }
}
