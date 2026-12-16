import { describe, it, expect } from 'vitest';
import {
  buildSequencedDocumentCode,
  buildDocumentCodeRegex,
  extractSequenceFromCode,
} from '../../src/modules/documents/document.numbering';

const tokens = {
  disciplina: 'MEC',
  projeto: 'BR-001',
  tipo: 'PLT',
};

describe('Numeração automática de documentos (Fase 3.3)', () => {
  it('substitui tokens DISC/PROJ/TIPO e sequência com padding', () => {
    expect(buildSequencedDocumentCode('{DISC}-{PROJ}-{TIPO}-{SEQ:04d}', tokens, 7)).toBe(
      'MEC-BR-001-PLT-0007'
    );
    expect(buildSequencedDocumentCode('{TIPO}_{SEQ:03d}', tokens, 123)).toBe('PLT_123');
    expect(buildSequencedDocumentCode('{DISC}.{PROJ}/{TIPO}-{SEQ}', tokens, 9)).toBe(
      'MEC.BR-001/PLT-9'
    );
  });

  it('aplica fallbacks quando tokens de contexto não são fornecidos', () => {
    expect(
      buildSequencedDocumentCode('{DISC}-{PROJ}-{TIPO}-{SEQ:02d}', { tipo: '' }, 3)
    ).toBe('GERAL-PROJ-DOC-03');
    expect(
      buildSequencedDocumentCode('{DISC}-{SEQ}', { disciplina: '  ', tipo: 'X' }, 1)
    ).toBe('GERAL-1');
  });

  it('sanitiza valores de token com caracteres inválidos', () => {
    expect(
      buildSequencedDocumentCode('{DISC}-{SEQ}', { disciplina: ' Água/Esgoto!!! ', tipo: 'X' }, 5)
    ).toBe('gua-Esgoto-5');
    expect(
      buildSequencedDocumentCode('{DISC}-{SEQ}', { disciplina: '---', tipo: 'X' }, 5)
    ).toBe('GERAL-5');
  });

  it('não aplica padding quando a largura não tem zero à esquerda', () => {
    expect(buildSequencedDocumentCode('{TIPO}-{SEQ:4d}', tokens, 7)).toBe('PLT-7');
  });

  it('IGNORA tokens desconhecidos na construção', () => {
    expect(buildSequencedDocumentCode('{FOO}-{SEQ}', tokens, 2)).toBe('-2');
  });

  it('constrói regex ancorada e extrai a sequência de códigos existentes', () => {
    const pattern = '{DISC}-{PROJ}-{TIPO}-{SEQ:04d}';
    const regex = buildDocumentCodeRegex(pattern, tokens);
    expect(regex.test('MEC-BR-001-PLT-0042')).toBe(true);
    expect(regex.test('OUTRO-BR-001-PLT-0042')).toBe(false);
    expect(regex.test('MEC-BR-001-PLT-0042-X')).toBe(false);

    expect(extractSequenceFromCode(pattern, tokens, 'MEC-BR-001-PLT-0042')).toBe(42);
    expect(extractSequenceFromCode(pattern, tokens, 'MEC-BR-001-PLT-0000')).toBeNull();
    expect(extractSequenceFromCode(pattern, tokens, 'NAO-CASA')).toBeNull();
    expect(extractSequenceFromCode(pattern, tokens, 'MEC-BR-001-PLT-ABC')).toBeNull();
  });

  it('sanitiza tokens e escapa literais com caracteres especiais de regex', () => {
    const specialTokens = { disciplina: 'A.B', projeto: 'C+D', tipo: 'E/F' };
    const pattern = '{DISC}.{PROJ}-{TIPO}-{SEQ}';
    const code = buildSequencedDocumentCode(pattern, specialTokens, 11);
    expect(code).toBe('A.B.C-D-E-F-11');
    expect(buildDocumentCodeRegex(pattern, specialTokens).test(code)).toBe(true);
    expect(extractSequenceFromCode(pattern, specialTokens, code)).toBe(11);

    // O ponto literal do padrão não pode casar com qualquer caractere.
    const dotted = { disciplina: 'A.B', projeto: 'P', tipo: 'T' };
    expect(extractSequenceFromCode('DOC.{DISC}-{SEQ}', dotted, 'DOC.A.B-5')).toBe(5);
    expect(extractSequenceFromCode('DOC.{DISC}-{SEQ}', dotted, 'DOC.AxB-5')).toBeNull();
    expect(extractSequenceFromCode('DOC-{SEQ}', dotted, 'DOC-5')).toBe(5);
    expect(extractSequenceFromCode('DOC-{SEQ}', dotted, 'DOCx5')).toBeNull();
  });

  it('retorna null quando o padrão não tem token de sequência', () => {
    expect(extractSequenceFromCode('{TIPO}', tokens, 'PLT')).toBeNull();
  });

  it('mantém tokens inválidos literais na regex', () => {
    const regex = buildDocumentCodeRegex('{FOO}-{SEQ}', tokens);
    expect(regex.test('{FOO}-12')).toBe(true);
    expect(extractSequenceFromCode('{FOO}-{SEQ}', tokens, '{FOO}-12')).toBe(12);
  });
});
