import { describe, expect, it } from 'vitest';
import {
  getNumberingPatternIssues,
  previewNumberingPattern,
} from '../../src/features/documentTypes/lib/numberingPattern';

describe('numberingPattern — validação e preview (Fase 3.5)', () => {
  it('aceita padrões válidos com todos os tokens e largura de sequência', () => {
    expect(getNumberingPatternIssues('{DISC}-{PROJ}-{TIPO}-{SEQ:04d}')).toEqual([]);
    expect(getNumberingPatternIssues('{PROJ}_{TIPO}_{SEQ}')).toEqual([]);
    expect(getNumberingPatternIssues('{SEQ:10d}')).toEqual([]);
    expect(getNumberingPatternIssues('{TIPO}-{SEQ:4d}')).toEqual([]);
  });

  it('rejeita padrão vazio, longo demais e com espaços', () => {
    expect(getNumberingPatternIssues('')).toContain('O padrão de numeração é obrigatório.');
    expect(getNumberingPatternIssues('X'.repeat(101))).toContain(
      'O padrão de numeração deve ter no máximo 100 caracteres.'
    );
    expect(getNumberingPatternIssues('{TIPO}-{SEQ} ')).toContain(
      'O padrão de numeração não pode conter espaços.'
    );
  });

  it('rejeita token desconhecido, sequência inválida e chaves desbalanceadas', () => {
    const unknown = getNumberingPatternIssues('{FOO}-{SEQ}');
    expect(unknown.some((issue) => issue.includes('token desconhecido'))).toBe(true);

    const invalidSeq = getNumberingPatternIssues('{TIPO}-{SEQ:11d}');
    expect(invalidSeq.some((issue) => issue.includes('Token de sequência inválido'))).toBe(true);

    const unbalanced = getNumberingPatternIssues('{TIPO}-{SEQ}}-X');
    expect(unbalanced.some((issue) => issue.includes('chaves desbalanceadas'))).toBe(true);
  });

  it('rejeita caracteres inválidos e exige exatamente um token de sequência', () => {
    const invalidChars = getNumberingPatternIssues('{TIPO}@{SEQ}');
    expect(invalidChars.some((issue) => issue.includes('caracteres inválidos'))).toBe(true);

    const noSeq = getNumberingPatternIssues('{DISC}-{TIPO}');
    expect(noSeq.some((issue) => issue.includes('exatamente um token de sequência'))).toBe(true);

    const twoSeq = getNumberingPatternIssues('{SEQ}-{TIPO}-{SEQ:04d}');
    expect(twoSeq.some((issue) => issue.includes('exatamente um token de sequência'))).toBe(true);
  });

  it('gera preview substituindo tokens e aplicando padding', () => {
    const tokens = { disciplina: 'Civil Hidráulica', projeto: 'VALE', tipo: 'Isométrico' };
    expect(
      previewNumberingPattern('{DISC}-{PROJ}-{TIPO}-{SEQ:04d}', tokens, 7)
    ).toBe('Civil-Hidr-ulica-VALE-Isom-trico-0007');
    expect(previewNumberingPattern('{TIPO}-{SEQ}', { tipo: 'PLT' }, 12)).toBe('PLT-12');
    expect(previewNumberingPattern('{TIPO}-{SEQ:4d}', { tipo: 'PLT' }, 12)).toBe('PLT-12');
  });

  it('aplica fallbacks quando tokens estão ausentes ou vazios', () => {
    expect(previewNumberingPattern('{DISC}-{PROJ}-{TIPO}-{SEQ}', {}, 3)).toBe(
      'GERAL-PROJ-DOC-3'
    );
    expect(
      previewNumberingPattern('{DISC}-{SEQ}', { disciplina: '   ' }, 1)
    ).toBe('GERAL-1');
    expect(previewNumberingPattern('{UNKNOWN}-{SEQ}', {}, 2)).toBe('-2');
  });
});
