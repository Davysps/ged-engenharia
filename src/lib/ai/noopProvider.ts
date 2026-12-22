import {
  AiProviderNotConfiguredError,
  type AiCompletionRequest,
  type AiCompletionResult,
  type AiEmbeddingRequest,
  type AiEmbeddingResult,
  type AiProvider,
} from './types';

/** Provedor de degradação: sem chave configurada, o gateway falha de forma explícita. */
export class NoopProvider implements AiProvider {
  readonly name = 'noop';

  isConfigured(): boolean {
    return false;
  }

  defaultModel(): string {
    return 'none';
  }

  defaultEmbeddingModel(): string {
    return 'none';
  }

  async complete(_request: AiCompletionRequest): Promise<AiCompletionResult> {
    throw new AiProviderNotConfiguredError(this.name);
  }

  async embed(_request: AiEmbeddingRequest): Promise<AiEmbeddingResult> {
    throw new AiProviderNotConfiguredError(this.name);
  }
}
