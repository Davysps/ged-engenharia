import { describe, it, expect, afterEach } from 'vitest';
import {
  EXTRACTION_FIELD_DEFS,
  EXTRACTION_FIELD_KEYS,
  AiExtractionInvalidFieldsError,
  AiExtractionInvalidResponseError,
  buildExtractionSystemPrompt,
  buildExtractionUserPrompt,
  fieldsToRecord,
  getExtractionMaxChars,
  getExtractionResponseSchema,
  mapReviewedFieldsToDocument,
  mergeDocumentCarimboMetadata,
  mergeReviewedFields,
  normalizeExtractionDate,
  normalizeExtractionValue,
  parseExtractionResponse,
} from '../../src/lib/ai/extraction';
import { serializeAiExtraction } from '../../src/modules/ai/aiExtraction.service';

describe('Fase 5.2 — Extração de carimbo/legenda (lib)', () => {
  afterEach(() => {
    delete process.env.AI_EXTRACTION_MAX_CHARS;
  });

  it('expõe catálogo canônico de campos e schema JSON', () => {
    expect(EXTRACTION_FIELD_KEYS).toContain('codigoDocumento');
    expect(EXTRACTION_FIELD_KEYS).toContain('dataEmissao');
    expect(EXTRACTION_FIELD_DEFS.length).toBe(9);
    const schema = getExtractionResponseSchema();
    expect(schema).toMatchObject({
      type: 'object',
      required: ['fields'],
    });
    const system = buildExtractionSystemPrompt();
    expect(system).toContain('codigoDocumento');
    expect(system).toContain('YYYY-MM-DD');
  });

  it('limita o texto de entrada por AI_EXTRACTION_MAX_CHARS com clamp', () => {
    expect(getExtractionMaxChars({})).toBe(12000);
    expect(getExtractionMaxChars({ AI_EXTRACTION_MAX_CHARS: 'abc' })).toBe(12000);
    expect(getExtractionMaxChars({ AI_EXTRACTION_MAX_CHARS: '10' })).toBe(500);
    expect(getExtractionMaxChars({ AI_EXTRACTION_MAX_CHARS: '999999' })).toBe(60000);

    process.env.AI_EXTRACTION_MAX_CHARS = '500';
    const prompt = buildExtractionUserPrompt('a'.repeat(800));
    expect(prompt).toContain('a'.repeat(500));
    expect(prompt).not.toContain('a'.repeat(501));
  });

  it('normaliza datas ISO e brasileiras e rejeita datas inválidas', () => {
    expect(normalizeExtractionDate('2026-12-22')).toBe('2026-12-22');
    expect(normalizeExtractionDate('22/12/2026')).toBe('2026-12-22');
    expect(normalizeExtractionDate('05-03-2026')).toBe('2026-03-05');
    expect(normalizeExtractionDate('31/02/2026')).toBeNull();
    expect(normalizeExtractionDate('1899-01-01')).toBeNull();
    expect(normalizeExtractionDate('22.12.2026')).toBeNull();
    expect(normalizeExtractionDate('')).toBeNull();
  });

  it('normaliza valores por campo, faz trim/colapso e respeita maxLength', () => {
    expect(normalizeExtractionValue('titulo', '  Planta   de   detalhe ')).toBe('Planta de detalhe');
    expect(normalizeExtractionValue('titulo', 123)).toBe('123');
    expect(normalizeExtractionValue('titulo', null)).toBeNull();
    expect(normalizeExtractionValue('titulo', { a: 1 })).toBeNull();
    expect(normalizeExtractionValue('titulo', '   ')).toBeNull();
    expect(normalizeExtractionValue('titulo', 'x'.repeat(600))?.length).toBe(500);
    expect(normalizeExtractionValue('dataEmissao', '22/12/2026')).toBe('2026-12-22');
    expect(normalizeExtractionValue('dataEmissao', 'inválida')).toBeNull();
    expect(normalizeExtractionValue('desconhecido' as never, 'x')).toBeNull();
  });

  it('interpreta resposta em JSON com cercas, array, mapa e campos inválidos', () => {
    const fenced = parseExtractionResponse(
      '```json\n{"fields":[{"key":"codigoDocumento","value":"  MEC-001  ","confidence":1.4},{"key":"desconhecido","value":"x","confidence":1},{"key":"titulo","value":"   ","confidence":1},{"key":"titulo","value":"Planta","confidence":0.87654},{"key":"codigoDocumento","value":"IGNORADO","confidence":1}]}\n```'
    );
    expect(fenced).toEqual([
      { key: 'codigoDocumento', label: 'Código do documento', value: 'MEC-001', confidence: 1 },
      { key: 'titulo', label: 'Título', value: 'Planta', confidence: 0.877 },
    ]);

    const array = parseExtractionResponse(
      JSON.stringify([
        { key: 'dataEmissao', value: '22/12/2026', confidence: -1 },
        { key: 'revisao', value: 'R0' },
        'lixo',
      ])
    );
    expect(array).toEqual([
      { key: 'revisao', label: 'Revisão', value: 'R0', confidence: 0 },
      { key: 'dataEmissao', label: 'Data de emissão', value: '2026-12-22', confidence: 0 },
    ]);

    const map = parseExtractionResponse(
      JSON.stringify({
        titulo: 'Diagrama unifilar',
        emissor: { value: 'Engenharia X', confidence: 0.9 },
        folha: ' 2/3 ',
      })
    );
    expect(map.map((field) => [field.key, field.value])).toEqual([
      ['titulo', 'Diagrama unifilar'],
      ['emissor', 'Engenharia X'],
      ['folha', '2/3'],
    ]);

    expect(parseExtractionResponse('{"fields":[]}')).toEqual([]);
  });

  it('lança AiExtractionInvalidResponseError para JSON inválido ou formato inesperado', () => {
    expect(() => parseExtractionResponse('não é json')).toThrow(AiExtractionInvalidResponseError);
    expect(() => parseExtractionResponse('"texto"')).toThrow(AiExtractionInvalidResponseError);
    expect(() => parseExtractionResponse('{"fields":"x"}')).toThrow(AiExtractionInvalidResponseError);
    expect(() => parseExtractionResponse('42')).toThrow(AiExtractionInvalidResponseError);
  });

  it('aplica overrides humanos, remove campos nulos e rejeita chaves/datas inválidas', () => {
    const proposed = parseExtractionResponse(
      JSON.stringify({
        fields: [
          { key: 'codigoDocumento', value: 'MEC-001', confidence: 0.9 },
          { key: 'titulo', value: 'Planta', confidence: 0.8 },
          { key: 'escala', value: '1:100', confidence: 0.7 },
        ],
      })
    );

    const reviewed = mergeReviewedFields(proposed, {
      titulo: '  Planta de conjunto ',
      escala: null,
      emissor: 'Equipe A',
    });
    expect(reviewed).toEqual({
      codigoDocumento: 'MEC-001',
      titulo: 'Planta de conjunto',
      emissor: 'Equipe A',
    });
    expect(fieldsToRecord(proposed)).toMatchObject({ codigoDocumento: 'MEC-001' });

    expect(() => mergeReviewedFields(proposed, { chaveInexistente: 'x' })).toThrow(
      AiExtractionInvalidFieldsError
    );
    expect(() => mergeReviewedFields(proposed, { dataEmissao: '99/99/9999' })).toThrow(
      /Data de emissão inválida/
    );
    expect(() => mergeReviewedFields(proposed, { titulo: { a: 1 } })).toThrow(
      AiExtractionInvalidFieldsError
    );
    expect(() => mergeReviewedFields(proposed, { titulo: '   ' })).not.toThrow();
  });

  it('mapeia campos revisados para colunas e metadados e faz merge preservando dados', () => {
    const mapping = mapReviewedFieldsToDocument({
      codigoDocumento: 'MEC-001',
      titulo: 'Planta',
      projectNumber: 'PRJ-1',
      revisao: 'R1',
      disciplina: 'MEC',
      emissor: 'Equipe A',
      dataEmissao: '2026-12-22',
      escala: '1:50',
      folha: '1/2',
      tituloVazio: '',
    } as never);
    expect(mapping.documentData).toEqual({
      codigoDocumento: 'MEC-001',
      titulo: 'Planta',
      projectNumber: 'PRJ-1',
      extractedRevision: 'R1',
    });
    expect(mapping.metadataEntries).toEqual({
      disciplina: 'MEC',
      emissor: 'Equipe A',
      dataEmissao: '2026-12-22',
      escala: '1:50',
      folha: '1/2',
    });
    expect(mapping.appliedFields).not.toHaveProperty('tituloVazio');

    expect(mergeDocumentCarimboMetadata(null, {})).toBeNull();
    expect(
      mergeDocumentCarimboMetadata(
        { origem: 'teste', carimbo: { emissor: 'antigo', folha: '1/1' } },
        { emissor: 'Equipe A', escala: '1:50' }
      )
    ).toEqual({
      origem: 'teste',
      carimbo: { emissor: 'Equipe A', folha: '1/1', escala: '1:50' },
    });
    expect(mergeDocumentCarimboMetadata('texto', { emissor: 'X' })).toEqual({
      carimbo: { emissor: 'X' },
    });
    expect(mergeDocumentCarimboMetadata([1, 2], { emissor: 'X' })).toEqual({
      carimbo: { emissor: 'X' },
    });
    expect(
      mergeDocumentCarimboMetadata({ carimbo: 'invalido' }, { emissor: 'X' })
    ).toEqual({ carimbo: { emissor: 'X' } });
  });

  it('serializa linhas do banco tolerando payloads malformados', () => {
    const now = new Date('2026-12-22T12:00:00.000Z');
    const serialized = serializeAiExtraction({
      id: 1,
      organizationId: 2,
      contractId: 3,
      documentId: 4,
      revisionId: 5,
      usageLogId: 6,
      status: 'PENDING',
      provider: 'gemini',
      model: 'gemini-2.0-flash',
      fields: [
        { key: 'titulo', label: 'Título', value: 'Planta', confidence: 0.9 },
        { key: 'escala', value: '1:100' },
        'lixo',
        { key: 1, value: 'x' },
      ] as never,
      reviewedById: null,
      reviewedAt: null,
      reviewNote: null,
      appliedFields: { titulo: 'Planta', invalido: 3 } as never,
      createdAt: now,
      updatedAt: now,
    });
    expect(serialized.fields).toEqual([
      { key: 'titulo', label: 'Título', value: 'Planta', confidence: 0.9 },
      { key: 'escala', label: 'escala', value: '1:100', confidence: 0 },
    ]);
    expect(serialized.appliedFields).toEqual({ titulo: 'Planta' });

    const empty = serializeAiExtraction({
      ...serialized,
      fields: 'nao-array' as never,
      appliedFields: [1, 2] as never,
    });
    expect(empty.fields).toEqual([]);
    expect(empty.appliedFields).toBeNull();
  });
});
