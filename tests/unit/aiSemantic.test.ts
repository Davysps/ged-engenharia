import { afterEach, describe, expect, it } from 'vitest';
import {
  AiRagInvalidResponseError,
  AiSemanticError,
  buildRagSystemPrompt,
  buildRagUserPrompt,
  getChunkingConfig,
  getEmbeddingBatchSize,
  getRagResponseSchema,
  makeSnippet,
  parseRagResponse,
  splitTextIntoChunks,
  toVectorLiteral,
} from '../../src/lib/ai/semantic';

describe('Fase 5.3 — Busca semântica e RAG (lib)', () => {
  afterEach(() => {
    delete process.env.AI_CHUNK_MAX_CHARS;
    delete process.env.AI_CHUNK_OVERLAP_CHARS;
    delete process.env.AI_MAX_CHUNKS_PER_REVISION;
    delete process.env.AI_EMBEDDING_BATCH_SIZE;
  });

  it('lê configuração de chunking/batch com defaults e clamp', () => {
    expect(getChunkingConfig({})).toEqual({
      maxChars: 1200,
      overlapChars: 150,
      maxChunks: 200,
    });
    expect(
      getChunkingConfig({
        AI_CHUNK_MAX_CHARS: '100',
        AI_CHUNK_OVERLAP_CHARS: '999',
        AI_MAX_CHUNKS_PER_REVISION: '0',
      })
    ).toEqual({ maxChars: 200, overlapChars: 100, maxChunks: 1 });
    expect(
      getChunkingConfig({
        AI_CHUNK_MAX_CHARS: '999999',
        AI_CHUNK_OVERLAP_CHARS: 'abc',
        AI_MAX_CHUNKS_PER_REVISION: '9999',
      })
    ).toEqual({ maxChars: 8000, overlapChars: 150, maxChunks: 500 });
    expect(getEmbeddingBatchSize({})).toBe(16);
    expect(getEmbeddingBatchSize({ AI_EMBEDDING_BATCH_SIZE: '0' })).toBe(1);
    expect(getEmbeddingBatchSize({ AI_EMBEDDING_BATCH_SIZE: '999' })).toBe(64);
    expect(getEmbeddingBatchSize({ AI_EMBEDDING_BATCH_SIZE: 'abc' })).toBe(16);
  });

  it('retorna lista vazia para texto vazio ou sem conteúdo útil', () => {
    expect(splitTextIntoChunks('')).toEqual([]);
    expect(splitTextIntoChunks('   \n\t  ')).toEqual([]);
    expect(splitTextIntoChunks(undefined as never)).toEqual([]);
  });

  it('mantém texto curto em um único chunk com offsets exatos', () => {
    const chunks = splitTextIntoChunks('  Bomba centrífuga de processo.  ');
    expect(chunks).toEqual([
      {
        chunkIndex: 0,
        content: 'Bomba centrífuga de processo.',
        charStart: 2,
        charEnd: 31,
      },
    ]);
  });

  it('divide textos longos com sobreposição, prefere quebras e limita maxChunks', () => {
    const text = [
      'Bomba centrífuga de processo com vazão nominal de 50 m³/h e pressão de descarga de 8 bar no skid principal.',
      'Diagrama elétrico unifilar do painel principal de 380V com proteção diferencial e aterramento.',
      'Projeto civil de fundação do skid de bombeamento com dimensões e armaduras detalhadas.',
    ].join('\n');

    const chunks = splitTextIntoChunks(text, {
      maxChars: 200,
      overlapChars: 20,
      maxChunks: 10,
    });
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    expect(chunks.map((chunk) => chunk.chunkIndex)).toEqual(
      chunks.map((_, index) => index)
    );
    for (const chunk of chunks) {
      expect(chunk.content.length).toBeLessThanOrEqual(200);
      expect(text.slice(chunk.charStart, chunk.charEnd)).toBe(chunk.content);
    }
    expect(chunks[0]?.content).toContain('Bomba centrífuga');
    expect(chunks.at(-1)?.content).toContain('Projeto civil');

    const limited = splitTextIntoChunks(text, {
      maxChars: 200,
      overlapChars: 20,
      maxChunks: 1,
    });
    expect(limited).toHaveLength(1);

    const sentenceBreak = splitTextIntoChunks(
      'Primeira frase completa com detalhe técnico de bombeamento e tubulação. Segunda frase completa com outro detalhe técnico de instrumentação e elétrica. Terceira frase completa com detalhe técnico de fundação civil e estruturas. Quarta parte final.',
      { maxChars: 200, overlapChars: 0 }
    );
    expect(sentenceBreak.length).toBeGreaterThanOrEqual(2);
    expect(sentenceBreak[0]?.content.endsWith('.')).toBe(true);
  });

  it('lida com texto sem espaços, quebras CRLF e sobreposição forçada', () => {
    const noSpaces = 'A'.repeat(450);
    const chunks = splitTextIntoChunks(noSpaces, {
      maxChars: 200,
      overlapChars: 100,
      maxChunks: 10,
    });
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[0]?.charEnd).toBe(200);
    expect(chunks[1]?.charStart).toBe(100);

    const crlf = splitTextIntoChunks('Linha um\r\nLinha dois\u0000', {
      maxChars: 200,
      overlapChars: 0,
    });
    expect(crlf[0]?.content).toBe('Linha um\nLinha dois');

    const tinyOverlap = splitTextIntoChunks('palavra '.repeat(80), {
      maxChars: 200,
      overlapChars: 999,
    });
    expect(tinyOverlap.length).toBeGreaterThan(1);
  });

  it('valida e serializa vetores para pgvector', () => {
    const vector = new Array<number>(768).fill(0);
    vector[0] = 0.5;
    vector[767] = -1;
    const literal = toVectorLiteral(vector);
    expect(literal.startsWith('[0.5,0,')).toBe(true);
    expect(literal.endsWith(',-1]')).toBe(true);
    expect(toVectorLiteral([1, 2, 3], 3)).toBe('[1,2,3]');
    expect(() => toVectorLiteral([1, 2], 3)).toThrow(/3 dimensões/);
    expect(() => toVectorLiteral(['x', 2, 3], 3)).toThrow(/não numéricos/);
    expect(() => toVectorLiteral('x', 3)).toThrow(/array/);
  });

  it('gera snippet curto sem quebrar espaços', () => {
    expect(makeSnippet('  Bomba   centrífuga  ', 50)).toBe('Bomba centrífuga');
    const long = makeSnippet('palavra '.repeat(80), 40);
    expect(long.length).toBeLessThanOrEqual(40);
    expect(long.endsWith('…')).toBe(true);
  });

  it('monta prompt/schema RAG numerado com fontes', () => {
    const system = buildRagSystemPrompt();
    expect(system).toContain('SOMENTE as fontes numeradas');
    expect(system).toContain('citations');
    const prompt = buildRagUserPrompt('Qual a vazão?', [
      {
        index: 1,
        codigoDocumento: 'MEC-001',
        titulo: 'Bomba',
        versionLabel: 'R0',
        content: 'Vazão de 50 m³/h',
      },
    ]);
    expect(prompt).toContain('Pergunta: Qual a vazão?');
    expect(prompt).toContain('[1] Documento: MEC-001 — Bomba (Revisão R0)');
    expect(prompt).toContain('Vazão de 50 m³/h');
    expect(getRagResponseSchema()).toMatchObject({
      type: 'object',
      required: ['answer', 'citations'],
    });
  });

  it('interpreta resposta RAG válida, tolera cercas e filtra citações inválidas', () => {
    expect(
      parseRagResponse(
        '```json\n{"answer":" A bomba tem vazão de 50 m³/h [1]. ","citations":[1,1,9,0,-2,"x",{"index":2},{"source":1}]}\n```',
        2
      )
    ).toEqual({
      answer: 'A bomba tem vazão de 50 m³/h [1].',
      citationIndices: [1, 2],
    });

    expect(parseRagResponse('{"answer":"Não encontrei.","citations":[]}', 3)).toEqual({
      answer: 'Não encontrei.',
      citationIndices: [],
    });
    expect(parseRagResponse('{"answer":"Resposta sem citações"}', 1)).toEqual({
      answer: 'Resposta sem citações',
      citationIndices: [],
    });
    expect(parseRagResponse('{"answer":"ok","citations":[{"id":2}]}', 2)).toEqual({
      answer: 'ok',
      citationIndices: [2],
    });
  });

  it('rejeita respostas RAG inválidas com erro tipado 502', () => {
    const invalidPayloads = [
      'não é json',
      '[]',
      '"texto"',
      '{"answer":"","citations":[]}',
      '{"answer":123,"citations":[]}',
      '{"answer":"ok","citations":"1"}',
    ];
    for (const payload of invalidPayloads) {
      let caught: unknown;
      try {
        parseRagResponse(payload, 2);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(AiRagInvalidResponseError);
      expect(caught).toBeInstanceOf(AiSemanticError);
      expect((caught as AiSemanticError).status).toBe(502);
      expect((caught as AiSemanticError).code).toBe('AI_RAG_INVALID_RESPONSE');
    }
    expect(parseRagResponse('{"answer":"ok","citations":[null]}', 2)).toEqual({
      answer: 'ok',
      citationIndices: [],
    });
  });
});
