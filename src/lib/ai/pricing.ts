/**
 * FASE 5.1 — Tabela de preços e cálculo de custo por chamada (DEC-030).
 *
 * Valores em USD por milhão de tokens. Preços são configuráveis por ambiente
 * (`AI_PRICE_INPUT_USD_PER_MTOK` / `AI_PRICE_OUTPUT_USD_PER_MTOK`) para
 * contratos/negociações específicos, sem alterar código.
 */

export interface AiModelPricing {
  inputUsdPerMillion: number;
  outputUsdPerMillion: number;
}

const DEFAULT_PRICING: Record<string, AiModelPricing> = {
  'gemini-2.0-flash': { inputUsdPerMillion: 0.1, outputUsdPerMillion: 0.4 },
  'gemini-2.0-flash-lite': { inputUsdPerMillion: 0.075, outputUsdPerMillion: 0.3 },
  'gemini-2.5-flash': { inputUsdPerMillion: 0.3, outputUsdPerMillion: 2.5 },
  'gemini-2.5-pro': { inputUsdPerMillion: 1.25, outputUsdPerMillion: 10 },
  'gpt-4o-mini': { inputUsdPerMillion: 0.15, outputUsdPerMillion: 0.6 },
  'gpt-4o': { inputUsdPerMillion: 2.5, outputUsdPerMillion: 10 },
  'gpt-4.1-mini': { inputUsdPerMillion: 0.4, outputUsdPerMillion: 1.6 },
  'gpt-4.1': { inputUsdPerMillion: 2, outputUsdPerMillion: 8 },
  'text-embedding-004': { inputUsdPerMillion: 0.025, outputUsdPerMillion: 0 },
  'gemini-embedding-001': { inputUsdPerMillion: 0.15, outputUsdPerMillion: 0 },
  'text-embedding-3-small': { inputUsdPerMillion: 0.02, outputUsdPerMillion: 0 },
  'text-embedding-3-large': { inputUsdPerMillion: 0.13, outputUsdPerMillion: 0 },
};

const FALLBACK_PRICING: AiModelPricing = {
  inputUsdPerMillion: 0.5,
  outputUsdPerMillion: 1.5,
};

function parseNonNegative(value: string | undefined): number | null {
  if (value === undefined || value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export function getModelPricing(model: string, env: NodeJS.ProcessEnv = process.env): AiModelPricing {
  const base = DEFAULT_PRICING[model] ?? FALLBACK_PRICING;
  const inputOverride = parseNonNegative(env.AI_PRICE_INPUT_USD_PER_MTOK);
  const outputOverride = parseNonNegative(env.AI_PRICE_OUTPUT_USD_PER_MTOK);
  return {
    inputUsdPerMillion: inputOverride ?? base.inputUsdPerMillion,
    outputUsdPerMillion: outputOverride ?? base.outputUsdPerMillion,
  };
}

/** Custo em USD arredondado para 6 casas (compatível com `Decimal(12,6)`). */
export function computeAiCostUsd(
  model: string,
  promptTokens: number,
  completionTokens: number,
  env: NodeJS.ProcessEnv = process.env
): number {
  const pricing = getModelPricing(model, env);
  const safePrompt = Number.isFinite(promptTokens) && promptTokens > 0 ? promptTokens : 0;
  const safeCompletion = Number.isFinite(completionTokens) && completionTokens > 0 ? completionTokens : 0;
  const raw =
    (safePrompt * pricing.inputUsdPerMillion + safeCompletion * pricing.outputUsdPerMillion) / 1_000_000;
  return Math.round(raw * 1_000_000) / 1_000_000;
}

/** Converte USD para micro-USD inteiro (evita erro de ponto flutuante em tetos). */
export function usdToMicroUsd(usd: number): number {
  if (!Number.isFinite(usd)) return 0;
  return Math.round(usd * 1_000_000);
}

/** Converte centavos de USD (orçamento configurado) para micro-USD inteiro. */
export function budgetCentsToMicroUsd(cents: number): number {
  if (!Number.isFinite(cents)) return 0;
  return Math.round(cents * 10_000);
}
