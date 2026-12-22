import { GeminiProvider } from './geminiProvider';
import { OpenAiProvider } from './openaiProvider';
import { NoopProvider } from './noopProvider';
import type { AiProvider } from './types';

export type AiProviderName = 'gemini' | 'openai';

export interface AiProviderStatus {
  configured: boolean;
  provider: AiProviderName | null;
  preferred: AiProviderName;
  fallback: AiProviderName;
  fallbackConfigured: boolean;
  model: string;
  embeddingModel: string;
}

export interface ResolvedAiProvider {
  provider: AiProvider;
  status: AiProviderStatus;
}

export function createNamedProvider(name: AiProviderName, env: NodeJS.ProcessEnv = process.env): AiProvider {
  return name === 'openai' ? new OpenAiProvider(env) : new GeminiProvider(env);
}

/**
 * Ordem de resolução: `AI_PROVIDER` (padrão `gemini`) e depois o outro
 * provedor como fallback. Sem chave em nenhum dos dois → Noop (degradação).
 */
export function resolveAiProvider(env: NodeJS.ProcessEnv = process.env): ResolvedAiProvider {
  const preferred: AiProviderName =
    (env.AI_PROVIDER ?? 'gemini').trim().toLowerCase() === 'openai' ? 'openai' : 'gemini';
  const fallback: AiProviderName = preferred === 'gemini' ? 'openai' : 'gemini';
  const preferredProvider = createNamedProvider(preferred, env);
  const fallbackProvider = createNamedProvider(fallback, env);

  if (preferredProvider.isConfigured()) {
    return {
      provider: preferredProvider,
      status: {
        configured: true,
        provider: preferred,
        preferred,
        fallback,
        fallbackConfigured: fallbackProvider.isConfigured(),
        model: preferredProvider.defaultModel(),
        embeddingModel: preferredProvider.defaultEmbeddingModel(),
      },
    };
  }

  if (fallbackProvider.isConfigured()) {
    return {
      provider: fallbackProvider,
      status: {
        configured: true,
        provider: fallback,
        preferred,
        fallback,
        fallbackConfigured: true,
        model: fallbackProvider.defaultModel(),
        embeddingModel: fallbackProvider.defaultEmbeddingModel(),
      },
    };
  }

  return {
    provider: new NoopProvider(),
    status: {
      configured: false,
      provider: null,
      preferred,
      fallback,
      fallbackConfigured: false,
      model: preferredProvider.defaultModel(),
      embeddingModel: preferredProvider.defaultEmbeddingModel(),
    },
  };
}
