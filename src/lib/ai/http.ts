import { AiProviderRequestError } from './types';

export interface ProviderJsonResponse {
  status: number;
  data: unknown;
  rawText: string;
}

export function getAiTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.AI_TIMEOUT_MS ?? '30000');
  if (!Number.isFinite(raw)) return 30_000;
  return Math.min(Math.max(Math.floor(raw), 100), 120_000);
}

function extractErrorMessage(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const root = data as Record<string, unknown>;
  const error = root.error;
  if (typeof error === 'string' && error.trim()) return error.trim();
  if (error && typeof error === 'object') {
    const message = (error as Record<string, unknown>).message;
    if (typeof message === 'string' && message.trim()) return message.trim();
  }
  if (typeof root.message === 'string' && root.message.trim()) return root.message.trim();
  return null;
}

/**
 * Faz POST JSON com timeout e normaliza erros do provedor.
 * Nunca inclui headers/chave na mensagem de erro.
 */
export async function requestProviderJson(
  provider: string,
  url: string,
  init: { headers?: Record<string, string>; body: string },
  timeoutMs: number
): Promise<ProviderJsonResponse> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
      body: init.body,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      throw new AiProviderRequestError(provider, `Tempo limite de ${timeoutMs}ms excedido no provedor de IA.`);
    }
    const detail = error instanceof Error ? error.message : String(error);
    throw new AiProviderRequestError(provider, `Falha de rede ao chamar o provedor de IA: ${detail}`);
  }

  const rawText = await response.text();
  let data: unknown = null;
  if (rawText) {
    try {
      data = JSON.parse(rawText);
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const detail = extractErrorMessage(data) ?? rawText.slice(0, 300);
    throw new AiProviderRequestError(
      provider,
      `Provedor respondeu ${response.status}: ${detail || 'sem detalhes'}`,
      response.status
    );
  }

  return { status: response.status, data, rawText };
}
