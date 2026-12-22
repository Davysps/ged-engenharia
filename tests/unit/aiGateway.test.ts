import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http';
import {
  budgetCentsToMicroUsd,
  computeAiCostUsd,
  getModelPricing,
  usdToMicroUsd,
} from '../../src/lib/ai/pricing';
import { GeminiProvider } from '../../src/lib/ai/geminiProvider';
import { OpenAiProvider } from '../../src/lib/ai/openaiProvider';
import { NoopProvider } from '../../src/lib/ai/noopProvider';
import { resolveAiProvider } from '../../src/lib/ai/providerRegistry';
import {
  AiProviderNotConfiguredError,
  AiProviderRequestError,
} from '../../src/lib/ai/types';

interface Captured {
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body: Record<string, unknown>;
}

describe('Fase 5.1 — Gateway de IA: pricing, provedores e resolução', () => {
  let server: Server;
  let baseUrl: string;
  let mode:
    | 'gemini-ok'
    | 'openai-ok'
    | 'error'
    | 'error-string'
    | 'text-error'
    | 'empty'
    | 'slow' = 'gemini-ok';
  const captured: Captured[] = [];

  beforeAll(async () => {
    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let parsed: Record<string, unknown> = {};
        try {
          parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
        } catch {
          parsed = {};
        }
        captured.push({ url: req.url ?? '', headers: req.headers, body: parsed });

        const respond = () => {
          if (mode === 'error') {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: { message: 'falha simulada' } }));
            return;
          }
          if (mode === 'error-string') {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'erro em texto' }));
            return;
          }
          if (mode === 'text-error') {
            res.writeHead(503, { 'Content-Type': 'text/plain' });
            res.end('serviço indisponível');
            return;
          }
          if (mode === 'empty') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ candidates: [] }));
            return;
          }
          if (mode === 'openai-ok') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                choices: [{ message: { content: 'resposta openai' } }],
                usage: { prompt_tokens: 120, completion_tokens: 80, total_tokens: 200 },
              })
            );
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              candidates: [
                {
                  content: { parts: [{ text: 'resposta ' }, { text: 'gemini' }] },
                },
              ],
              usageMetadata: {
                promptTokenCount: 100,
                candidatesTokenCount: 50,
                totalTokenCount: 150,
              },
            })
          );
        };

        if (mode === 'slow') {
          setTimeout(respond, 400);
          return;
        }
        respond();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    baseUrl = `http://127.0.0.1:${port}`;
  }, 30_000);

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    captured.length = 0;
    mode = 'gemini-ok';
  });

  afterEach(() => {
    delete process.env.AI_PRICE_INPUT_USD_PER_MTOK;
    delete process.env.AI_PRICE_OUTPUT_USD_PER_MTOK;
  });

  it('calcula custo por modelo com tabela padrão, fallback e overrides de ambiente', () => {
    expect(getModelPricing('gemini-2.0-flash')).toEqual({
      inputUsdPerMillion: 0.1,
      outputUsdPerMillion: 0.4,
    });
    expect(computeAiCostUsd('gemini-2.0-flash', 1000, 500)).toBe(0.0003);
    expect(computeAiCostUsd('modelo-desconhecido', 1_000_000, 1_000_000)).toBe(2);
    expect(computeAiCostUsd('gemini-2.0-flash', -10, Number.NaN)).toBe(0);

    process.env.AI_PRICE_INPUT_USD_PER_MTOK = '2';
    process.env.AI_PRICE_OUTPUT_USD_PER_MTOK = '4';
    expect(computeAiCostUsd('gemini-2.0-flash', 1000, 500)).toBe(0.004);

    process.env.AI_PRICE_INPUT_USD_PER_MTOK = 'inválido';
    delete process.env.AI_PRICE_OUTPUT_USD_PER_MTOK;
    expect(getModelPricing('gemini-2.0-flash')).toEqual({
      inputUsdPerMillion: 0.1,
      outputUsdPerMillion: 0.4,
    });
    expect(usdToMicroUsd(0.0003)).toBe(300);
    expect(usdToMicroUsd(Number.NaN)).toBe(0);
    expect(budgetCentsToMicroUsd(15)).toBe(150_000);
    expect(budgetCentsToMicroUsd(Number.NaN)).toBe(0);
  });

  it('GeminiProvider envia systemInstruction/contents/generationConfig e mapeia resposta + tokens', async () => {
    const provider = new GeminiProvider({
      GEMINI_API_KEY: 'test-key',
      GEMINI_API_URL: `${baseUrl}/v1beta`,
      GEMINI_MODEL: 'gemini-2.0-flash',
    });
    expect(provider.isConfigured()).toBe(true);
    expect(provider.defaultModel()).toBe('gemini-2.0-flash');

    const result = await provider.complete({
      system: 'Você é um assistente de engenharia.',
      messages: [
        { role: 'user', content: 'Olá' },
        { role: 'assistant', content: 'Oi' },
        { role: 'user', content: 'Resuma' },
      ],
      temperature: 0.2,
      maxOutputTokens: 512,
      responseMimeType: 'application/json',
      responseSchema: { type: 'object' },
    });

    expect(result).toEqual({
      text: 'resposta gemini',
      usage: { promptTokens: 100, completionTokens: 50, totalTokens: 150 },
      provider: 'gemini',
      model: 'gemini-2.0-flash',
    });
    expect(captured).toHaveLength(1);
    expect(captured[0].url).toBe('/v1beta/models/gemini-2.0-flash:generateContent?key=test-key');
    expect(captured[0].body.systemInstruction).toEqual({
      parts: [{ text: 'Você é um assistente de engenharia.' }],
    });
    expect(captured[0].body.contents).toEqual([
      { role: 'user', parts: [{ text: 'Olá' }] },
      { role: 'model', parts: [{ text: 'Oi' }] },
      { role: 'user', parts: [{ text: 'Resuma' }] },
    ]);
    expect(captured[0].body.generationConfig).toEqual({
      temperature: 0.2,
      maxOutputTokens: 512,
      responseMimeType: 'application/json',
      responseSchema: { type: 'object' },
    });
  });

  it('GeminiProvider propaga erros HTTP, resposta sem texto e timeout', async () => {
    const provider = new GeminiProvider({
      GEMINI_API_KEY: 'test-key',
      GEMINI_API_URL: baseUrl,
    });

    mode = 'error';
    await expect(provider.complete({ messages: [{ role: 'user', content: 'x' }] })).rejects.toMatchObject({
      name: 'AiProviderRequestError',
      code: 'AI_PROVIDER_ERROR',
      provider: 'gemini',
      status: 500,
    });

    mode = 'empty';
    await expect(provider.complete({ messages: [{ role: 'user', content: 'x' }] })).rejects.toThrow(
      /sem texto/
    );

    mode = 'error-string';
    await expect(provider.complete({ messages: [{ role: 'user', content: 'x' }] })).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining('erro em texto'),
    });

    mode = 'text-error';
    await expect(provider.complete({ messages: [{ role: 'user', content: 'x' }] })).rejects.toMatchObject({
      status: 503,
      message: expect.stringContaining('serviço indisponível'),
    });

    const unreachable = new GeminiProvider({
      GEMINI_API_KEY: 'test-key',
      GEMINI_API_URL: 'http://127.0.0.1:1',
    });
    await expect(
      unreachable.complete({ messages: [{ role: 'user', content: 'x' }] })
    ).rejects.toMatchObject({ code: 'AI_PROVIDER_ERROR', message: expect.stringContaining('rede') });

    mode = 'slow';
    const slowProvider = new GeminiProvider({
      GEMINI_API_KEY: 'test-key',
      GEMINI_API_URL: baseUrl,
      AI_TIMEOUT_MS: '100',
    });
    await expect(
      slowProvider.complete({ messages: [{ role: 'user', content: 'x' }] })
    ).rejects.toMatchObject({ code: 'AI_PROVIDER_ERROR' });
  });

  it('GeminiProvider sem chave lança AiProviderNotConfiguredError', async () => {
    const provider = new GeminiProvider({});
    expect(provider.isConfigured()).toBe(false);
    await expect(provider.complete({ messages: [{ role: 'user', content: 'x' }] })).rejects.toBeInstanceOf(
      AiProviderNotConfiguredError
    );
  });

  it('OpenAiProvider envia chat/completions com store=false e mapeia resposta + tokens', async () => {
    mode = 'openai-ok';
    const provider = new OpenAiProvider({
      OPENAI_API_KEY: 'openai-key',
      OPENAI_API_URL: `${baseUrl}/v1`,
      OPENAI_MODEL: 'gpt-4o-mini',
    });
    expect(provider.isConfigured()).toBe(true);
    expect(provider.defaultModel()).toBe('gpt-4o-mini');

    const result = await provider.complete({
      system: 'Sistema',
      messages: [{ role: 'user', content: 'Pergunta' }],
      temperature: 0.1,
      maxOutputTokens: 256,
      responseMimeType: 'application/json',
    });

    expect(result).toEqual({
      text: 'resposta openai',
      usage: { promptTokens: 120, completionTokens: 80, totalTokens: 200 },
      provider: 'openai',
      model: 'gpt-4o-mini',
    });
    expect(captured[0].url).toBe('/v1/chat/completions');
    expect(captured[0].headers.authorization).toBe('Bearer openai-key');
    expect(captured[0].body).toMatchObject({
      model: 'gpt-4o-mini',
      store: false,
      temperature: 0.1,
      max_tokens: 256,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: 'Sistema' },
        { role: 'user', content: 'Pergunta' },
      ],
    });

    mode = 'error';
    await expect(provider.complete({ messages: [{ role: 'user', content: 'x' }] })).rejects.toBeInstanceOf(
      AiProviderRequestError
    );
    mode = 'empty';
    await expect(provider.complete({ messages: [{ role: 'user', content: 'x' }] })).rejects.toThrow(
      /sem texto/
    );
  });

  it('resolveAiProvider escolhe provedor preferido, fallback e degrada para Noop sem chave', () => {
    const gemini = resolveAiProvider({ AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'k', OPENAI_API_KEY: 'o' });
    expect(gemini.provider.name).toBe('gemini');
    expect(gemini.status).toMatchObject({
      configured: true,
      provider: 'gemini',
      preferred: 'gemini',
      fallback: 'openai',
      fallbackConfigured: true,
    });

    const openaiPreferred = resolveAiProvider({ AI_PROVIDER: 'openai', GEMINI_API_KEY: 'k', OPENAI_API_KEY: 'o' });
    expect(openaiPreferred.provider.name).toBe('openai');

    const fallback = resolveAiProvider({ AI_PROVIDER: 'gemini', OPENAI_API_KEY: 'o' });
    expect(fallback.provider.name).toBe('openai');
    expect(fallback.status).toMatchObject({ configured: true, provider: 'openai', fallbackConfigured: true });

    const degraded = resolveAiProvider({});
    expect(degraded.provider).toBeInstanceOf(NoopProvider);
    expect(degraded.status).toMatchObject({
      configured: false,
      provider: null,
      preferred: 'gemini',
      fallback: 'openai',
      fallbackConfigured: false,
    });
  });

  it('NoopProvider não é configurado e falha explicitamente', async () => {
    const noop = new NoopProvider();
    expect(noop.name).toBe('noop');
    expect(noop.isConfigured()).toBe(false);
    expect(noop.defaultModel()).toBe('none');
    await expect(noop.complete({ messages: [{ role: 'user', content: 'x' }] })).rejects.toBeInstanceOf(
      AiProviderNotConfiguredError
    );
  });
});
