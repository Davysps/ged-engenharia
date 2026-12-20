import { describe, expect, it } from 'vitest';
import {
  buildRevisionDiff,
  countWords,
  normalizeExtractedText,
} from '../../../src/features/documents/viewer/lib/revisionDiff';

describe('revisionDiff — comparação textual entre revisões (Fase 3.6)', () => {
  it('conta palavras ignorando espaços extras', () => {
    expect(countWords('')).toBe(0);
    expect(countWords('   ')).toBe(0);
    expect(countWords('  Bomba   centrífuga ')).toBe(2);
  });

  it('normaliza texto extraído (CRLF e trim)', () => {
    expect(normalizeExtractedText(null)).toBe('');
    expect(normalizeExtractedText(undefined)).toBe('');
    expect(normalizeExtractedText('linha 1\r\nlinha 2  ')).toBe('linha 1\nlinha 2');
  });

  it('retorna sem alterações quando os textos são iguais', () => {
    const diff = buildRevisionDiff('Bomba centrífuga instalada', 'Bomba centrífuga instalada');
    expect(diff.unchanged).toBe(true);
    expect(diff.addedWords).toBe(0);
    expect(diff.removedWords).toBe(0);
    expect(diff.parts.every((part) => !part.added && !part.removed)).toBe(true);
  });

  it('destaca palavras adicionadas e removidas entre revisões', () => {
    const diff = buildRevisionDiff('Bomba ativa', 'Bomba reserva ativa');
    expect(diff.unchanged).toBe(false);
    expect(diff.addedWords).toBe(1);
    expect(diff.removedWords).toBe(0);
    expect(diff.parts.some((part) => part.added && part.value.includes('reserva'))).toBe(true);

    const removal = buildRevisionDiff('Bomba reserva ativa', 'Bomba ativa');
    expect(removal.unchanged).toBe(false);
    expect(removal.removedWords).toBe(1);
    expect(removal.parts.some((part) => part.removed && part.value.includes('reserva'))).toBe(
      true
    );
  });

  it('trata textos vazios como inclusão ou remoção total', () => {
    const added = buildRevisionDiff('', 'documento novo');
    expect(added.addedWords).toBe(2);
    expect(added.removedWords).toBe(0);

    const removed = buildRevisionDiff('documento antigo', '');
    expect(removed.addedWords).toBe(0);
    expect(removed.removedWords).toBe(2);
  });
});
