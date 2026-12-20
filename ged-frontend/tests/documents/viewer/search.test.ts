import { describe, expect, it } from 'vitest';
import {
  normalizeSearchText,
  splitHighlight,
} from '../../../src/features/documents/lib/search';

describe('busca full-text — normalização e destaque (Fase 3.6)', () => {
  it('normaliza texto removendo acentos e convertendo para minúsculas', () => {
    expect(normalizeSearchText('AÇÃO ÇÃO ÁÉÍÓÚ')).toBe('acao cao aeiou');
    expect(normalizeSearchText('Planta Baixa')).toBe('planta baixa');
  });

  it('destaca ocorrências tolerantes a acentos e caixa preservando o texto original', () => {
    const segments = splitHighlight('Ação de Controle de AÇÃO', 'acao');
    expect(segments).toEqual([
      { text: 'Ação', match: true },
      { text: ' de Controle de ', match: false },
      { text: 'AÇÃO', match: true },
    ]);
  });

  it('destaca termo acentuado em texto sem acento', () => {
    const segments = splitHighlight('Planta de acao civil', 'ação');
    expect(segments).toEqual([
      { text: 'Planta de ', match: false },
      { text: 'acao', match: true },
      { text: ' civil', match: false },
    ]);
  });

  it('retorna segmento único quando não há consulta, texto ou correspondência', () => {
    expect(splitHighlight('Planta Baixa', '')).toEqual([{ text: 'Planta Baixa', match: false }]);
    expect(splitHighlight('Planta Baixa', '   ')).toEqual([
      { text: 'Planta Baixa', match: false },
    ]);
    expect(splitHighlight('', 'planta')).toEqual([{ text: '', match: false }]);
    expect(splitHighlight('Planta Baixa', 'inexistente')).toEqual([
      { text: 'Planta Baixa', match: false },
    ]);
  });

  it('escapa caracteres especiais de regex na consulta', () => {
    const segments = splitHighlight('diâmetro 6.5 mm', '6.5');
    expect(segments).toEqual([
      { text: 'diâmetro ', match: false },
      { text: '6.5', match: true },
      { text: ' mm', match: false },
    ]);
  });
});
