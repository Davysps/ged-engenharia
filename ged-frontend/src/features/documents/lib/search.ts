/**
 * Busca full-text PT-BR (Fase 3.6).
 *
 * O backend já indexa `Revision.extractedText` (worker OCR/PyMuPDF) e filtra
 * por `contains` case-insensitive. No frontend, esses helpers destacam o termo
 * buscado em código/título de forma tolerante a acentos e caixa.
 */

export interface SearchHighlightSegment {
  text: string;
  match: boolean;
}

/** Normaliza texto para comparação: minúsculas e sem diacríticos. */
export function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Divide o texto em segmentos marcando as ocorrências do termo buscado.
 * Funciona com múltiplos termos separados por espaço? Não: o backend busca a
 * frase literal em `contains`, então destacamos a frase completa normalizada.
 */
export function splitHighlight(text: string, query: string): SearchHighlightSegment[] {
  const trimmedQuery = query.trim();
  if (!trimmedQuery || !text) {
    return [{ text, match: false }];
  }

  const normalizedQuery = normalizeSearchText(trimmedQuery);
  if (!normalizedQuery) {
    return [{ text, match: false }];
  }

  // Mapeia cada caractere normalizado de volta ao índice no texto original.
  const normalizedChars: string[] = [];
  const originalIndexes: number[] = [];
  for (let index = 0; index < text.length; index += 1) {
    const original = text[index];
    if (!original) continue;
    const decomposed = original.normalize('NFD');
    const base = decomposed.replace(/[\u0300-\u036f]/g, '').toLowerCase();
    for (let j = 0; j < base.length; j += 1) {
      normalizedChars.push(base[j] ?? '');
      originalIndexes.push(index);
    }
  }

  const normalizedText = normalizedChars.join('');
  const matcher = new RegExp(escapeRegExp(normalizedQuery), 'g');
  const segments: SearchHighlightSegment[] = [];
  let lastOriginalIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = matcher.exec(normalizedText)) !== null) {
    if (match[0].length === 0) break;
    const matchStartNormalized = match.index;
    const matchEndNormalized = match.index + match[0].length - 1;
    const startOriginal = originalIndexes[matchStartNormalized];
    const endOriginalCandidate = originalIndexes[matchEndNormalized];
    if (startOriginal === undefined || endOriginalCandidate === undefined) continue;
    const endOriginal = endOriginalCandidate + 1;

    if (startOriginal > lastOriginalIndex) {
      segments.push({ text: text.slice(lastOriginalIndex, startOriginal), match: false });
    }
    segments.push({ text: text.slice(startOriginal, endOriginal), match: true });
    lastOriginalIndex = endOriginal;
  }

  if (lastOriginalIndex < text.length) {
    segments.push({ text: text.slice(lastOriginalIndex), match: false });
  }

  return segments.length > 0 ? segments : [{ text, match: false }];
}
