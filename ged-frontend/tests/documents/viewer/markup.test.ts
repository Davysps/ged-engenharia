import { beforeEach, describe, expect, it } from 'vitest';
import {
  MARKUP_COLORS,
  MARKUP_STORAGE_PREFIX,
  clamp01,
  clientToNormalized,
  createPenAnnotation,
  createRectAnnotation,
  createTextAnnotation,
  loadAnnotations,
  markupStorageKey,
  parseAnnotations,
  removeAnnotations,
  saveAnnotations,
  serializeAnnotations,
  type MarkupAnnotation,
} from '../../../src/features/documents/viewer/lib/markup';

describe('markup — geometria e criação de anotações (Fase 3.6)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('normaliza coordenadas e limita ao intervalo 0..1', () => {
    expect(clamp01(-2)).toBe(0);
    expect(clamp01(0.42)).toBe(0.42);
    expect(clamp01(3)).toBe(1);
    expect(clamp01(Number.NaN)).toBe(0);

    const rect = createRectAnnotation({
      page: 2,
      color: MARKUP_COLORS[0],
      start: { x: 0.8, y: 0.9 },
      end: { x: 0.2, y: 0.1 },
    });
    expect(rect.w).toBeCloseTo(0.6, 10);
    expect(rect.h).toBeCloseTo(0.8, 10);
    expect(rect.type).toBe('rect');
    expect(rect.page).toBe(2);
    expect(rect.color).toBe('#ef4444');
    expect(rect.x).toBeCloseTo(0.2, 10);
    expect(rect.y).toBeCloseTo(0.1, 10);
    expect(rect.id).toMatch(/^mk-/);
  });

  it('cria traço livre e nota de texto com pontos normalizados', () => {
    const pen = createPenAnnotation({
      page: 1,
      color: '#22c55e',
      points: [
        { x: -1, y: 0.5 },
        { x: 0.5, y: 2 },
      ],
    });
    expect(pen.type).toBe('pen');
    expect(pen.points).toEqual([
      { x: 0, y: 0.5 },
      { x: 0.5, y: 1 },
    ]);

    const text = createTextAnnotation({
      page: 3,
      color: '#3b82f6',
      x: 1.5,
      y: -0.5,
      text: '  Verificar diâmetro  ',
    });
    expect(text).toMatchObject({
      type: 'text',
      page: 3,
      x: 1,
      y: 0,
      text: 'Verificar diâmetro',
    });
    expect(text.id).not.toBe(pen.id);
  });

  it('converte coordenadas de cliente em normalizadas e trata retângulo vazio', () => {
    expect(
      clientToNormalized(60, 30, { left: 10, top: 10, width: 100, height: 50 })
    ).toEqual({ x: 0.5, y: 0.4 });
    expect(
      clientToNormalized(5, 5, { left: 0, top: 0, width: 0, height: 100 })
    ).toEqual({ x: 0, y: 0 });
  });
});

describe('markup — serialização e persistência local', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('serializa e faz parse do formato com versão e de array legado', () => {
    const annotation: MarkupAnnotation = createTextAnnotation({
      page: 1,
      color: '#f59e0b',
      x: 0.1,
      y: 0.2,
      text: 'Revisar',
    });

    const raw = serializeAnnotations([annotation]);
    expect(JSON.parse(raw)).toEqual({ version: 1, annotations: [annotation] });
    expect(parseAnnotations(raw)).toEqual([annotation]);
    expect(parseAnnotations(JSON.stringify([annotation]))).toEqual([annotation]);
    expect(parseAnnotations(null)).toEqual([]);
    expect(parseAnnotations('{quebrado')).toEqual([]);
    expect(parseAnnotations(JSON.stringify({ foo: 'bar' }))).toEqual([]);
  });

  it('persiste, carrega e remove anotações no localStorage por chave de revisão', () => {
    const annotation = createRectAnnotation({
      page: 1,
      color: '#ef4444',
      start: { x: 0.1, y: 0.1 },
      end: { x: 0.4, y: 0.5 },
    });
    const key = 'doc-1:rev-2';
    expect(markupStorageKey(key)).toBe(`${MARKUP_STORAGE_PREFIX}${key}`);

    saveAnnotations(key, [annotation]);
    expect(loadAnnotations(key)).toEqual([annotation]);
    expect(localStorage.getItem(`${MARKUP_STORAGE_PREFIX}${key}`)).toContain('annotations');

    removeAnnotations(key);
    expect(loadAnnotations(key)).toEqual([]);
  });

  it('tolera storage nulo ou com falha de quota/privacidade', () => {
    const annotation = createRectAnnotation({
      page: 1,
      color: '#ef4444',
      start: { x: 0.1, y: 0.1 },
      end: { x: 0.4, y: 0.5 },
    });
    expect(loadAnnotations('x', null)).toEqual([]);
    expect(() => saveAnnotations('x', [annotation], null)).not.toThrow();
    expect(() => removeAnnotations('x', null)).not.toThrow();

    const broken = {
      getItem: () => {
        throw new Error('bloqueado');
      },
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {
        throw new Error('bloqueado');
      },
    } as unknown as Storage;

    expect(loadAnnotations('x', broken)).toEqual([]);
    expect(() => saveAnnotations('x', [annotation], broken)).not.toThrow();
    expect(() => removeAnnotations('x', broken)).not.toThrow();
  });
});
