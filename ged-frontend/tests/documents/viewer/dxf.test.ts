import { describe, expect, it } from 'vitest';
import {
  fitOrthographicBounds,
  parseDxfGeometry,
} from '../../../src/features/documents/viewer/lib/dxf';

const MINIMAL_DXF = `0
SECTION
2
ENTITIES
0
LINE
8
CIVIL
10
0.0
20
0.0
11
10.0
21
5.0
0
CIRCLE
8
EQUIP
10
20.0
20
20.0
40
2.0
0
LWPOLYLINE
8
CIVIL
90
3
70
1
10
0.0
20
10.0
10
4.0
20
10.0
10
4.0
20
13.0
0
TEXT
8
ANOTACAO
10
1.0
20
2.0
40
2.5
1
TUBULACAO 6POL
0
ENDSEC
0
EOF
`;

describe('dxf — parse de geometria DXF (Fase 3.6)', () => {
  it('interpreta linhas, círculos, polylines e textos com camadas e bounds', () => {
    const geometry = parseDxfGeometry(MINIMAL_DXF);

    expect(geometry.entityCount).toBe(4);
    expect(geometry.layers).toEqual(['ANOTACAO', 'CIVIL', 'EQUIP']);
    expect(geometry.segments.length).toBeGreaterThan(30);
    expect(geometry.segments.every((segment) => segment.layer !== '0')).toBe(true);

    // LINE CIVIL
    expect(
      geometry.segments.some(
        (segment) =>
          segment.layer === 'CIVIL' &&
          segment.x1 === 0 &&
          segment.y1 === 0 &&
          segment.x2 === 10 &&
          segment.y2 === 5
      )
    ).toBe(true);

    // Polylines fechadas adicionam segmento de fechamento
    expect(
      geometry.segments.some(
        (segment) =>
          segment.layer === 'CIVIL' &&
          segment.x1 === 4 &&
          segment.y1 === 13 &&
          segment.x2 === 0 &&
          segment.y2 === 10
      )
    ).toBe(true);

    // Círculo gera bounds aproximados em [18,22] × [18,22]
    expect(geometry.bounds.maxX).toBeGreaterThanOrEqual(21.9);
    expect(geometry.bounds.maxY).toBeGreaterThanOrEqual(21.9);
    expect(geometry.bounds.minX).toBe(0);

    expect(geometry.texts).toEqual([
      { x: 1, y: 2, text: 'TUBULACAO 6POL', height: 2.5, layer: 'ANOTACAO' },
    ]);
  });

  it('lança erro para conteúdo DXF vazio ou inválido', () => {
    expect(() => parseDxfGeometry('')).toThrow(/DXF/);
    expect(() => parseDxfGeometry('conteúdo aleatório que não é DXF')).toThrow(/DXF/);
  });

  it('gera bounds padrão quando não há entidades geométricas suportadas', () => {
    const dxf = `0
SECTION
2
ENTITIES
0
ENDSEC
0
EOF
`;
    const geometry = parseDxfGeometry(dxf);
    expect(geometry.segments).toEqual([]);
    expect(geometry.texts).toEqual([]);
    expect(geometry.layers).toEqual([]);
    expect(geometry.entityCount).toBe(0);
    expect(geometry.bounds).toEqual({ minX: 0, minY: 0, maxX: 1, maxY: 1 });
  });
});

describe('fitOrthographicBounds', () => {
  it('enquadra os bounds preservando o aspect ratio do container', () => {
    const bounds = { minX: 0, minY: 0, maxX: 100, maxY: 50 };

    const wide = fitOrthographicBounds(bounds, 2);
    expect(wide.left).toBeCloseTo(50 - 54, 5);
    expect(wide.right).toBeCloseTo(50 + 54, 5);
    expect(wide.top).toBeCloseTo(25 + 27, 5);
    expect(wide.bottom).toBeCloseTo(25 - 27, 5);

    const tall = fitOrthographicBounds(bounds, 0.5);
    expect(tall.right - tall.left).toBeCloseTo(100 * 1.08, 5);
    expect(tall.top - tall.bottom).toBeCloseTo((100 * 1.08) / 0.5, 5);
  });

  it('trata aspect inválido e bounds degenerados sem NaN', () => {
    const bounds = { minX: 5, minY: 5, maxX: 5, maxY: 5 };
    const fit = fitOrthographicBounds(bounds, 0);
    expect(Number.isFinite(fit.left)).toBe(true);
    expect(Number.isFinite(fit.right)).toBe(true);
    expect(fit.left).toBeLessThan(fit.right);
    expect(fit.bottom).toBeLessThan(fit.top);
  });
});
