/**
 * DXF → geometria 2D para o viewer WebGL (three.js).
 *
 * Mantido como função pura (sem DOM/WebGL) para permitir testes unitários:
 * o componente `DxfViewer` apenas consome `segments`, `texts` e `bounds`.
 */
import DxfParser from 'dxf-parser';
import type { IDxf, IEntity } from 'dxf-parser';

export interface DxfSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  layer: string;
}

export interface DxfText {
  x: number;
  y: number;
  text: string;
  height: number;
  layer: string;
}

export interface DxfGeometry {
  segments: DxfSegment[];
  texts: DxfText[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  layers: string[];
  entityCount: number;
}

const CIRCLE_SEGMENTS = 64;

function addSegment(
  segments: DxfSegment[],
  layer: string,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  bounds: DxfGeometry['bounds']
): void {
  if (![x1, y1, x2, y2].every((value) => Number.isFinite(value))) return;
  segments.push({ x1, y1, x2, y2, layer });
  bounds.minX = Math.min(bounds.minX, x1, x2);
  bounds.minY = Math.min(bounds.minY, y1, y2);
  bounds.maxX = Math.max(bounds.maxX, x1, x2);
  bounds.maxY = Math.max(bounds.maxY, y1, y2);
}

function addArc(
  segments: DxfSegment[],
  layer: string,
  cx: number,
  cy: number,
  radius: number,
  startAngle: number,
  endAngle: number,
  bounds: DxfGeometry['bounds']
): void {
  const fullCircle = Math.abs(endAngle - startAngle) >= Math.PI * 2 - 1e-6;
  const sweep = fullCircle ? Math.PI * 2 : endAngle - startAngle;
  const steps = Math.max(8, Math.ceil((Math.abs(sweep) / (Math.PI * 2)) * CIRCLE_SEGMENTS));
  let prevX = cx + Math.cos(startAngle) * radius;
  let prevY = cy + Math.sin(startAngle) * radius;
  for (let i = 1; i <= steps; i += 1) {
    const angle = startAngle + (sweep * i) / steps;
    const x = cx + Math.cos(angle) * radius;
    const y = cy + Math.sin(angle) * radius;
    addSegment(segments, layer, prevX, prevY, x, y, bounds);
    prevX = x;
    prevY = y;
  }
}

function entityPoints(entity: Record<string, unknown>): Array<{ x: number; y: number }> {
  const raw = (entity.vertices ?? entity.controlPoints ?? entity.fitPoints ?? entity.points) as
    | Array<{ x?: number; y?: number }>
    | undefined;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((point) => typeof point?.x === 'number' && typeof point?.y === 'number')
    .map((point) => ({ x: point.x as number, y: point.y as number }));
}

function addPolyline(
  segments: DxfSegment[],
  layer: string,
  points: Array<{ x: number; y: number }>,
  closed: boolean,
  bounds: DxfGeometry['bounds']
): void {
  if (points.length === 0) return;
  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1];
    const current = points[i];
    if (!prev || !current) continue;
    addSegment(segments, layer, prev.x, prev.y, current.x, current.y, bounds);
  }
  if (closed && points.length > 2) {
    const first = points[0];
    const last = points[points.length - 1];
    if (first && last) addSegment(segments, layer, last.x, last.y, first.x, first.y, bounds);
  }
}

/**
 * Faz o parse do texto DXF e devolve segmentos de linha, textos e bounds.
 * Lança erro se o conteúdo DXF for inválido/vazio.
 */
export function parseDxfGeometry(dxfText: string): DxfGeometry {
  const parser = new DxfParser();
  let dxf: IDxf | null;
  try {
    dxf = parser.parseSync(dxfText) as IDxf | null;
  } catch {
    throw new Error('Não foi possível interpretar o arquivo DXF.');
  }
  if (!dxf) {
    throw new Error('Não foi possível interpretar o arquivo DXF.');
  }

  const segments: DxfSegment[] = [];
  const texts: DxfText[] = [];
  const layers = new Set<string>();
  const bounds: DxfGeometry['bounds'] = {
    minX: Number.POSITIVE_INFINITY,
    minY: Number.POSITIVE_INFINITY,
    maxX: Number.NEGATIVE_INFINITY,
    maxY: Number.NEGATIVE_INFINITY,
  };

  const entities = (dxf.entities ?? []) as Array<IEntity & Record<string, unknown>>;
  let entityCount = 0;

  for (const entity of entities) {
    if (!entity || typeof entity !== 'object') continue;
    const layer = typeof entity.layer === 'string' && entity.layer.length > 0 ? entity.layer : '0';
    const raw = entity as unknown as Record<string, unknown>;
    const type = typeof raw.type === 'string' ? raw.type.toUpperCase() : '';

    if (type === 'LINE') {
      const points = entityPoints(raw);
      for (let i = 1; i < points.length; i += 1) {
        const prev = points[i - 1];
        const current = points[i];
        if (prev && current) addSegment(segments, layer, prev.x, prev.y, current.x, current.y, bounds);
      }
    } else if (type === 'LWPOLYLINE' || type === 'POLYLINE') {
      addPolyline(segments, layer, entityPoints(raw), raw.shape === true, bounds);
    } else if (type === 'SPLINE') {
      addPolyline(segments, layer, entityPoints(raw), raw.closed === true, bounds);
    } else if (type === 'CIRCLE' || type === 'ARC') {
      const center = raw.center as { x?: number; y?: number } | undefined;
      const radius = typeof raw.radius === 'number' ? raw.radius : 0;
      if (center && typeof center.x === 'number' && typeof center.y === 'number' && radius > 0) {
        const startAngle = typeof raw.startAngle === 'number' ? raw.startAngle : 0;
        const endAngle =
          typeof raw.endAngle === 'number'
            ? raw.endAngle
            : startAngle + Math.PI * 2;
        addArc(
          segments,
          layer,
          center.x,
          center.y,
          radius,
          startAngle,
          endAngle >= startAngle ? endAngle : endAngle + Math.PI * 2,
          bounds
        );
      }
    } else if (type === 'TEXT' || type === 'MTEXT') {
      const position =
        (raw.startPoint as { x?: number; y?: number } | undefined) ??
        (raw.position as { x?: number; y?: number } | undefined);
      const text = typeof raw.text === 'string' ? raw.text.replace(/\\P/g, '\n') : '';
      const height =
        typeof raw.textHeight === 'number'
          ? raw.textHeight
          : typeof raw.height === 'number'
            ? raw.height
            : 2.5;
      if (position && typeof position.x === 'number' && typeof position.y === 'number' && text) {
        texts.push({ x: position.x, y: position.y, text, height, layer });
        bounds.minX = Math.min(bounds.minX, position.x);
        bounds.minY = Math.min(bounds.minY, position.y);
        bounds.maxX = Math.max(bounds.maxX, position.x + text.length * height * 0.6);
        bounds.maxY = Math.max(bounds.maxY, position.y + height);
      }
    } else {
      continue;
    }

    entityCount += 1;
    layers.add(layer);
  }

  if (!Number.isFinite(bounds.minX) || !Number.isFinite(bounds.minY)) {
    bounds.minX = 0;
    bounds.minY = 0;
    bounds.maxX = 1;
    bounds.maxY = 1;
  }
  if (bounds.maxX - bounds.minX < 1e-6) bounds.maxX = bounds.minX + 1;
  if (bounds.maxY - bounds.minY < 1e-6) bounds.maxY = bounds.minY + 1;

  return { segments, texts, bounds, layers: [...layers].sort(), entityCount };
}

/**
 * Calcula os parâmetros da câmera ortográfica para enquadrar os bounds
 * (com margem) respeitando o aspect ratio do container.
 */
export function fitOrthographicBounds(
  bounds: DxfGeometry['bounds'],
  aspect: number
): { left: number; right: number; top: number; bottom: number } {
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  const centerX = (bounds.minX + bounds.maxX) / 2;
  const centerY = (bounds.minY + bounds.maxY) / 2;
  let width = (bounds.maxX - bounds.minX) * 1.08;
  let height = (bounds.maxY - bounds.minY) * 1.08;
  if (width <= 0) width = 1;
  if (height <= 0) height = 1;

  const boundsAspect = width / height;
  if (boundsAspect > safeAspect) {
    height = width / safeAspect;
  } else {
    width = height * safeAspect;
  }

  return {
    left: centerX - width / 2,
    right: centerX + width / 2,
    bottom: centerY - height / 2,
    top: centerY + height / 2,
  };
}
