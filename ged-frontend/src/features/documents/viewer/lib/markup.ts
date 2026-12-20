/**
 * Markup/redlining básico sobre PDF (Fase 3.6).
 *
 * As anotações são geométricas e normalizadas (0..1) em relação à página
 * renderizada, para permanecerem alinhadas em qualquer zoom/tamanho de tela.
 * Persistência local por revisão/documento via localStorage.
 */

export type MarkupTool = 'rect' | 'pen' | 'text';

export type MarkupColor = '#ef4444' | '#f59e0b' | '#22c55e' | '#3b82f6';

export const MARKUP_COLORS: MarkupColor[] = ['#ef4444', '#f59e0b', '#22c55e', '#3b82f6'];

export interface MarkupPoint {
  x: number;
  y: number;
}

interface MarkupBase {
  id: string;
  page: number;
  color: string;
}

export interface RectMarkup extends MarkupBase {
  type: 'rect';
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PenMarkup extends MarkupBase {
  type: 'pen';
  points: MarkupPoint[];
}

export interface TextMarkup extends MarkupBase {
  type: 'text';
  x: number;
  y: number;
  text: string;
}

export type MarkupAnnotation = RectMarkup | PenMarkup | TextMarkup;

export const MARKUP_STORAGE_PREFIX = 'ged:markup:';

export function clamp01(value: number): number {
  if (Number.isNaN(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

let markupSequence = 0;

function nextMarkupId(): string {
  markupSequence += 1;
  return `mk-${Date.now()}-${markupSequence}`;
}

export function createRectAnnotation(input: {
  page: number;
  color: string;
  start: MarkupPoint;
  end: MarkupPoint;
}): RectMarkup {
  const x = clamp01(Math.min(input.start.x, input.end.x));
  const y = clamp01(Math.min(input.start.y, input.end.y));
  const x2 = clamp01(Math.max(input.start.x, input.end.x));
  const y2 = clamp01(Math.max(input.start.y, input.end.y));
  return {
    id: nextMarkupId(),
    type: 'rect',
    page: input.page,
    color: input.color,
    x,
    y,
    w: x2 - x,
    h: y2 - y,
  };
}

export function createPenAnnotation(input: {
  page: number;
  color: string;
  points: MarkupPoint[];
}): PenMarkup {
  return {
    id: nextMarkupId(),
    type: 'pen',
    page: input.page,
    color: input.color,
    points: input.points.map((point) => ({
      x: clamp01(point.x),
      y: clamp01(point.y),
    })),
  };
}

export function createTextAnnotation(input: {
  page: number;
  color: string;
  x: number;
  y: number;
  text: string;
}): TextMarkup {
  return {
    id: nextMarkupId(),
    type: 'text',
    page: input.page,
    color: input.color,
    x: clamp01(input.x),
    y: clamp01(input.y),
    text: input.text.trim(),
  };
}

/** Converte coordenadas de cliente (mouse/pointer) em coordenadas normalizadas da página. */
export function clientToNormalized(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number }
): MarkupPoint {
  if (rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
  return {
    x: clamp01((clientX - rect.left) / rect.width),
    y: clamp01((clientY - rect.top) / rect.height),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Persistência local
// ─────────────────────────────────────────────────────────────────────────────

export function serializeAnnotations(annotations: MarkupAnnotation[]): string {
  return JSON.stringify({ version: 1, annotations });
}

export function parseAnnotations(raw: string | null): MarkupAnnotation[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed as MarkupAnnotation[];
    }
    if (
      parsed &&
      typeof parsed === 'object' &&
      Array.isArray((parsed as { annotations?: unknown }).annotations)
    ) {
      return (parsed as { annotations: MarkupAnnotation[] }).annotations;
    }
    return [];
  } catch {
    return [];
  }
}

export function markupStorageKey(storageKey: string): string {
  return `${MARKUP_STORAGE_PREFIX}${storageKey}`;
}

export function loadAnnotations(storageKey: string, storage: Storage | null = safeLocalStorage()): MarkupAnnotation[] {
  if (!storage) return [];
  try {
    return parseAnnotations(storage.getItem(markupStorageKey(storageKey)));
  } catch {
    return [];
  }
}

export function saveAnnotations(
  storageKey: string,
  annotations: MarkupAnnotation[],
  storage: Storage | null = safeLocalStorage()
): void {
  if (!storage) return;
  try {
    storage.setItem(markupStorageKey(storageKey), serializeAnnotations(annotations));
  } catch {
    // Quota/privacidade: anotações continuam válidas apenas em memória.
  }
}

export function removeAnnotations(storageKey: string, storage: Storage | null = safeLocalStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(markupStorageKey(storageKey));
  } catch {
    // ignore
  }
}

function safeLocalStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}
