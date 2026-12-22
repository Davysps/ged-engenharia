import {
  AiProviderNotConfiguredError,
  type AiCompletionRequest,
  type AiCompletionResult,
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

  async complete(_request: AiCompletionRequest): Promise<AiCompletionResult> {
    throw new AiProviderNotConfiguredError(this.name);
  }
}
