/**
 * Comparação textual entre revisões (Fase 3.6).
 * Usa `diffWords` (jsdiff) para destacar palavras adicionadas/removidas no
 * texto extraído pelo worker OCR/PyMuPDF.
 */
import { diffWords } from 'diff';

export interface RevisionDiffPart {
  value: string;
  added: boolean;
  removed: boolean;
}

export interface RevisionDiffResult {
  parts: RevisionDiffPart[];
  addedWords: number;
  removedWords: number;
  unchanged: boolean;
}

export function countWords(value: string): number {
  const trimmed = value.trim();
  return trimmed.length === 0 ? 0 : trimmed.split(/\s+/).length;
}

export function buildRevisionDiff(oldText: string, newText: string): RevisionDiffResult {
  const before = oldText ?? '';
  const after = newText ?? '';
  const changes = diffWords(before, after);

  const parts: RevisionDiffPart[] = changes.map((change) => ({
    value: change.value,
    added: change.added === true,
    removed: change.removed === true,
  }));

  const addedWords = parts
    .filter((part) => part.added)
    .reduce((total, part) => total + countWords(part.value), 0);
  const removedWords = parts
    .filter((part) => part.removed)
    .reduce((total, part) => total + countWords(part.value), 0);

  return {
    parts,
    addedWords,
    removedWords,
    unchanged: addedWords === 0 && removedWords === 0,
  };
}

export function normalizeExtractedText(text: string | null | undefined): string {
  if (!text) return '';
  return text.replace(/\r\n/g, '\n').trim();
}
