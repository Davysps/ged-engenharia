import { useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  clientToNormalized,
  createPenAnnotation,
  createRectAnnotation,
  createTextAnnotation,
  type MarkupAnnotation,
  type MarkupPoint,
  type MarkupTool,
} from '../lib/markup';

interface MarkupLayerProps {
  annotations: MarkupAnnotation[];
  pageNumber: number;
  tool: MarkupTool | null;
  color: string;
  noteText?: string;
  onChange: (annotations: MarkupAnnotation[]) => void;
}

/**
 * Camada SVG sobreposta à página do PDF para markup/redlining básico:
 * retângulo, traço livre (caneta) e nota de texto. Coordenadas normalizadas.
 */
export function MarkupLayer({
  annotations,
  pageNumber,
  tool,
  color,
  noteText = '',
  onChange,
}: MarkupLayerProps) {
  const [draftStart, setDraftStart] = useState<MarkupPoint | null>(null);
  const [draftEnd, setDraftEnd] = useState<MarkupPoint | null>(null);
  const [draftPen, setDraftPen] = useState<MarkupPoint[] | null>(null);

  const pageAnnotations = annotations.filter((annotation) => annotation.page === pageNumber);
  const interactive = tool !== null;

  const getPoint = (event: ReactPointerEvent<SVGSVGElement>): MarkupPoint => {
    const rect = event.currentTarget.getBoundingClientRect();
    return clientToNormalized(event.clientX, event.clientY, rect);
  };

  const handlePointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!tool) return;
    if (event.button !== undefined && event.button !== 0) return;
    const point = getPoint(event);

    if (tool === 'text') {
      const text = noteText.trim();
      if (!text) return;
      onChange([
        ...annotations,
        createTextAnnotation({ page: pageNumber, color, x: point.x, y: point.y, text }),
      ]);
      return;
    }

    if (tool === 'rect') {
      setDraftStart(point);
      setDraftEnd(point);
    } else if (tool === 'pen') {
      setDraftPen([point]);
    }
  };

  const handlePointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!tool) return;
    if (tool === 'rect' && draftStart) {
      setDraftEnd(getPoint(event));
    } else if (tool === 'pen' && draftPen) {
      setDraftPen([...draftPen, getPoint(event)]);
    }
  };

  const finishDraft = () => {
    if (tool === 'rect' && draftStart && draftEnd) {
      if (Math.abs(draftEnd.x - draftStart.x) > 0.002 || Math.abs(draftEnd.y - draftStart.y) > 0.002) {
        onChange([
          ...annotations,
          createRectAnnotation({ page: pageNumber, color, start: draftStart, end: draftEnd }),
        ]);
      }
    } else if (tool === 'pen' && draftPen && draftPen.length > 1) {
      onChange([...annotations, createPenAnnotation({ page: pageNumber, color, points: draftPen })]);
    }
    setDraftStart(null);
    setDraftEnd(null);
    setDraftPen(null);
  };

  const handlePointerUp = () => finishDraft();
  const handlePointerLeave = () => {
    if (draftStart || draftPen) finishDraft();
  };

  const previewRect =
    draftStart && draftEnd
      ? {
          x: Math.min(draftStart.x, draftEnd.x),
          y: Math.min(draftStart.y, draftEnd.y),
          w: Math.abs(draftEnd.x - draftStart.x),
          h: Math.abs(draftEnd.y - draftStart.y),
        }
      : null;

  return (
    <svg
      data-testid="markup-layer"
      viewBox="0 0 1 1"
      preserveAspectRatio="none"
      aria-label="Camada de anotações"
      className={`absolute inset-0 w-full h-full ${interactive ? 'cursor-crosshair' : 'pointer-events-none'}`}
      style={{ pointerEvents: interactive ? 'auto' : 'none' }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={handlePointerLeave}
    >
      {pageAnnotations.map((annotation) => {
        if (annotation.type === 'rect') {
          return (
            <rect
              key={annotation.id}
              data-testid="markup-rect"
              x={annotation.x}
              y={annotation.y}
              width={annotation.w}
              height={annotation.h}
              fill={annotation.color}
              fillOpacity={0.12}
              stroke={annotation.color}
              strokeWidth={2}
              vectorEffect="non-scaling-stroke"
            />
          );
        }
        if (annotation.type === 'pen') {
          return (
            <polyline
              key={annotation.id}
              data-testid="markup-pen"
              points={annotation.points.map((point) => `${point.x},${point.y}`).join(' ')}
              fill="none"
              stroke={annotation.color}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          );
        }
        return (
          <text
            key={annotation.id}
            data-testid="markup-text"
            x={annotation.x}
            y={annotation.y}
            fill={annotation.color}
            fontSize={0.03}
            style={{ userSelect: 'none' }}
          >
            {annotation.text}
          </text>
        );
      })}

      {previewRect && (
        <rect
          data-testid="markup-draft-rect"
          x={previewRect.x}
          y={previewRect.y}
          width={previewRect.w}
          height={previewRect.h}
          fill={color}
          fillOpacity={0.08}
          stroke={color}
          strokeWidth={2}
          strokeDasharray="4 2"
          vectorEffect="non-scaling-stroke"
        />
      )}

      {draftPen && draftPen.length > 1 && (
        <polyline
          data-testid="markup-draft-pen"
          points={draftPen.map((point) => `${point.x},${point.y}`).join(' ')}
          fill="none"
          stroke={color}
          strokeWidth={2}
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      )}
    </svg>
  );
}
