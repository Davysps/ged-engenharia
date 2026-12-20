import { useState } from 'react';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Eraser,
  PenLine,
  Square,
  Trash2,
  Type,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { PdfPageView } from './PdfPageView';
import { MarkupLayer } from './MarkupLayer';
import {
  MARKUP_COLORS,
  loadAnnotations,
  removeAnnotations,
  saveAnnotations,
  type MarkupAnnotation,
  type MarkupColor,
  type MarkupTool,
} from '../lib/markup';

interface PdfViewerProps {
  fileUrl: string;
  fileName: string;
  /** Chave de persistência local das anotações (ex: `${documentId}:${revisionId}`). */
  storageKey: string;
}

const MIN_SCALE = 0.4;
const MAX_SCALE = 3;
const SCALE_STEP = 0.2;

/**
 * Visualizador PDF.js com navegação por páginas, zoom e markup/redlining
 * básico (retângulo, traço livre e nota de texto). As anotações são
 * normalizadas (0..1) e persistidas localmente por revisão.
 */
export function PdfViewer({ fileUrl, fileName, storageKey }: PdfViewerProps) {
  const [pageNumber, setPageNumber] = useState(1);
  const [pageCount, setPageCount] = useState(0);
  const [scale, setScale] = useState(1.2);
  const [tool, setTool] = useState<MarkupTool | null>(null);
  const [color, setColor] = useState<MarkupColor>('#ef4444');
  const [noteText, setNoteText] = useState('');
  const [annotations, setAnnotations] = useState<MarkupAnnotation[]>(() =>
    loadAnnotations(storageKey)
  );

  const applyAnnotations = (next: MarkupAnnotation[]) => {
    setAnnotations(next);
    saveAnnotations(storageKey, next);
  };

  const handlePageCount = (count: number) => {
    setPageCount(count);
    setPageNumber((current) => Math.min(Math.max(1, current), Math.max(1, count)));
  };

  const goToPage = (next: number) => {
    if (pageCount <= 0) return;
    setPageNumber(Math.min(Math.max(1, next), pageCount));
  };

  const changeScale = (delta: number) => {
    setScale((current) => {
      const next = Math.round((current + delta) * 10) / 10;
      return Math.min(MAX_SCALE, Math.max(MIN_SCALE, next));
    });
  };

  const toggleTool = (nextTool: MarkupTool) => {
    setTool((current) => (current === nextTool ? null : nextTool));
  };

  const handleUndo = () => {
    if (annotations.length === 0) return;
    applyAnnotations(annotations.slice(0, -1));
  };

  const handleClear = () => {
    if (annotations.length === 0) return;
    removeAnnotations(storageKey);
    setAnnotations([]);
  };

  const pageAnnotations = annotations.filter((annotation) => annotation.page === pageNumber);

  return (
    <div
      className="flex h-full w-full flex-col bg-slate-800"
      data-testid="pdf-viewer"
      aria-label={`Visualizador PDF — ${fileName}`}
    >
      {/* Barra de ferramentas do PDF */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-700 bg-slate-900/70 px-3 py-2 text-slate-200 shrink-0">
        <div className="flex items-center gap-1" aria-label="Navegação de páginas">
          <button
            type="button"
            onClick={() => goToPage(pageNumber - 1)}
            disabled={pageNumber <= 1}
            className="rounded p-1.5 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed"
            title="Página anterior"
            aria-label="Página anterior"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="min-w-[110px] text-center text-xs font-medium" data-testid="pdf-page-indicator">
            Página {pageNumber}
            {pageCount > 0 ? ` de ${pageCount}` : ''}
          </span>
          <button
            type="button"
            onClick={() => goToPage(pageNumber + 1)}
            disabled={pageCount > 0 && pageNumber >= pageCount}
            className="rounded p-1.5 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed"
            title="Próxima página"
            aria-label="Próxima página"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        <div className="h-5 w-px bg-slate-700" />

        <div className="flex items-center gap-1" aria-label="Zoom">
          <button
            type="button"
            onClick={() => changeScale(-SCALE_STEP)}
            className="rounded p-1.5 hover:bg-slate-700"
            title="Diminuir zoom"
            aria-label="Diminuir zoom"
          >
            <ZoomOut className="h-4 w-4" />
          </button>
          <span className="w-12 text-center text-xs font-mono" data-testid="pdf-zoom-value">
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() => changeScale(SCALE_STEP)}
            className="rounded p-1.5 hover:bg-slate-700"
            title="Aumentar zoom"
            aria-label="Aumentar zoom"
          >
            <ZoomIn className="h-4 w-4" />
          </button>
        </div>

        <div className="h-5 w-px bg-slate-700" />

        <div className="flex items-center gap-1" aria-label="Ferramentas de markup">
          <button
            type="button"
            onClick={() => toggleTool('rect')}
            aria-pressed={tool === 'rect'}
            className={`flex items-center gap-1 rounded px-2 py-1.5 text-xs font-medium transition-colors ${
              tool === 'rect' ? 'bg-blue-600 text-white' : 'hover:bg-slate-700'
            }`}
            title="Retângulo de destaque"
          >
            <Square className="h-3.5 w-3.5" />
            Retângulo
          </button>
          <button
            type="button"
            onClick={() => toggleTool('pen')}
            aria-pressed={tool === 'pen'}
            className={`flex items-center gap-1 rounded px-2 py-1.5 text-xs font-medium transition-colors ${
              tool === 'pen' ? 'bg-blue-600 text-white' : 'hover:bg-slate-700'
            }`}
            title="Traço livre"
          >
            <PenLine className="h-3.5 w-3.5" />
            Caneta
          </button>
          <button
            type="button"
            onClick={() => toggleTool('text')}
            aria-pressed={tool === 'text'}
            className={`flex items-center gap-1 rounded px-2 py-1.5 text-xs font-medium transition-colors ${
              tool === 'text' ? 'bg-blue-600 text-white' : 'hover:bg-slate-700'
            }`}
            title="Nota de texto"
          >
            <Type className="h-3.5 w-3.5" />
            Texto
          </button>
        </div>

        {tool && (
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1" aria-label="Cor da anotação">
              {MARKUP_COLORS.map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setColor(option)}
                  aria-label={`Cor ${option}`}
                  aria-pressed={color === option}
                  className={`h-4 w-4 rounded-full border-2 transition-transform ${
                    color === option ? 'scale-125 border-white' : 'border-transparent'
                  }`}
                  style={{ backgroundColor: option }}
                  title={`Cor ${option}`}
                />
              ))}
            </div>
            {tool === 'text' && (
              <input
                type="text"
                value={noteText}
                onChange={(event) => setNoteText(event.target.value)}
                placeholder="Texto do redline..."
                aria-label="Texto da anotação"
                className="w-40 rounded border border-slate-600 bg-slate-800 px-2 py-1 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
              />
            )}
          </div>
        )}

        <div className="ml-auto flex items-center gap-2">
          <span className="text-[11px] text-slate-400" data-testid="pdf-annotation-count">
            {annotations.length} anotaç{annotations.length === 1 ? 'ão' : 'ões'}
          </span>
          <button
            type="button"
            onClick={handleUndo}
            disabled={annotations.length === 0}
            className="flex items-center gap-1 rounded px-2 py-1.5 text-xs hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed"
            title="Desfazer última anotação"
          >
            <Undo2 className="h-3.5 w-3.5" />
            Desfazer
          </button>
          <button
            type="button"
            onClick={handleClear}
            disabled={annotations.length === 0}
            className="flex items-center gap-1 rounded px-2 py-1.5 text-xs text-rose-300 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed"
            title="Limpar anotações"
          >
            {annotations.length === 0 ? <Eraser className="h-3.5 w-3.5" /> : <Trash2 className="h-3.5 w-3.5" />}
            Limpar
          </button>
        </div>
      </div>

      {tool && (
        <div className="flex items-center gap-2 border-b border-slate-700 bg-slate-800/80 px-4 py-1.5 text-[11px] text-slate-300 shrink-0">
          {tool === 'text' ? (
            <>
              <AlertCircle className="h-3.5 w-3.5 text-amber-400" />
              Digite o texto acima e clique no ponto desejado da página.
            </>
          ) : (
            <>
              <PenLine className="h-3.5 w-3.5 text-blue-400" />
              {tool === 'rect'
                ? 'Clique e arraste sobre a página para destacar uma região.'
                : 'Clique e arraste para desenhar o traço livre.'}
            </>
          )}
        </div>
      )}

      <div className="flex flex-1 justify-center overflow-auto bg-slate-700/60 p-4">
        <div className="h-fit">
          <PdfPageView
            fileUrl={fileUrl}
            pageNumber={pageNumber}
            scale={scale}
            onPageCount={handlePageCount}
            className="my-2"
          >
            <MarkupLayer
              annotations={annotations}
              pageNumber={pageNumber}
              tool={tool}
              color={color}
              noteText={noteText}
              onChange={applyAnnotations}
            />
          </PdfPageView>
        </div>
      </div>

      {pageAnnotations.length > 0 && (
        <div className="border-t border-slate-700 bg-slate-900/70 px-4 py-1.5 text-[11px] text-slate-400 shrink-0">
          {pageAnnotations.length} anotaç{pageAnnotations.length === 1 ? 'ão' : 'ões'} nesta página
        </div>
      )}
    </div>
  );
}

export default PdfViewer;
