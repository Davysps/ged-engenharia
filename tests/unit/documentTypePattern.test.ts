import { describe, it, expect } from 'vitest';
import { getNumberingPatternIssues } from '../../src/modules/documentTypes/documentType.schemas';

describe('getNumberingPatternIssues — padrão de numeração (Fase 3.2)', () => {
  it.each([
    '{SEQ}',
    '{SEQ:04d}',
    '{SEQ:4d}',
    '{DISC}-{PROJ}-{SEQ:04d}',
    '{TIPO}_{SEQ:03d}',
    'DOC-{SEQ:10d}-A',
    '{DISC}.{PROJ}/{TIPO}-{SEQ}',
  ])('aceita padrão válido: %s', (pattern) => {
    expect(getNumberingPatternIssues(pattern)).toEqual([]);
  });

  it.each([
    ['vazio', ''],
    ['sem sequência', '{DISC}-{PROJ}'],
    ['duas sequências', '{SEQ}-{SEQ:04d}'],
    ['largura zero', '{SEQ:0d}'],
    ['largura 11', '{SEQ:11d}'],
    ['sequência inválida', '{SEQ:abcd}'],
    ['token desconhecido', '{FOO}-{SEQ}'],
    ['chave sem fechar', '{DISC}-{SEQ'],
    ['chave sobrando', 'SEQ}'],
    ['espaço no padrão', '{DISC} {SEQ}'],
    ['caractere inválido', '{DISC}@{SEQ}'],
    ['tamanho excedido', `${'A'.repeat(110)}{SEQ}`],
  ])('rejeita padrão inválido: %s', (_label, pattern) => {
    expect(getNumberingPatternIssues(pattern).length).toBeGreaterThan(0);
  });
});
