import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertCircle, Loader2 } from 'lucide-react';
import { pdfjsLib } from '../pdfjs';

interface PdfPageViewProps {
  fileUrl: string;
  pageNumber: number;
  scale?: number;
  onPageCount?: (count: number) => void;
  className?: string;
  children?: ReactNode;
}

interface PageSize {
  width: number;
  height: number;
}

type PdfDocument = Awaited<ReturnType<typeof pdfjsLib.getDocument>['promise']>;

/**
 * Renderiza uma página de PDF em <canvas> via PDF.js.
 * Aceita `children` como camada sobreposta (markup/redlining, overlay de comparação).
 */
export function PdfPageView({
  fileUrl,
  pageNumber,
  scale = 1.2,
  onPageCount,
  className = '',
  children,
}: PdfPageViewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const onPageCountRef = useRef(onPageCount);

  useEffect(() => {
    onPageCountRef.current = onPageCount;
  }, [onPageCount]);

  const [loadedPdf, setLoadedPdf] = useState<{ url: string; document: PdfDocument } | null>(
    null
  );
  const [loadError, setLoadError] = useState<{ url: string; message: string } | null>(null);
  const [rendered, setRendered] = useState<{ key: string; size: PageSize } | null>(null);
  const [renderError, setRenderError] = useState<{ key: string; message: string } | null>(null);

  // 1) Carrega o documento PDF
  useEffect(() => {
    let cancelled = false;
    const loadingTask = pdfjsLib.getDocument({ url: fileUrl });
    loadingTask.promise
      .then((document) => {
        if (cancelled) {
          void loadingTask.destroy();
          return;
        }
        setLoadedPdf({ url: fileUrl, document });
        setLoadError(null);
        onPageCountRef.current?.(document.numPages);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : 'Falha ao carregar o PDF.';
        setLoadError({ url: fileUrl, message });
      });

    return () => {
      cancelled = true;
      try {
        void loadingTask.destroy();
      } catch {
        // ignore
      }
    };
  }, [fileUrl]);

  const pdf = loadedPdf?.url === fileUrl ? loadedPdf.document : null;
  const error = loadError?.url === fileUrl ? loadError.message : null;
  const renderKey = `${fileUrl}|${pageNumber}|${scale}`;

  // 2) Renderiza a página atual no canvas
  useEffect(() => {
    if (!pdf) return;
    let cancelled = false;
    let renderTask: { cancel: () => void; promise: Promise<void> } | null = null;

    const safePage = Math.min(Math.max(1, pageNumber), pdf.numPages);

    pdf
      .getPage(safePage)
      .then((page) => {
        if (cancelled) return;
        const canvas = canvasRef.current;
        if (!canvas) return;
        const viewport = page.getViewport({ scale });
        const outputScale = window.devicePixelRatio || 1;
        const width = Math.floor(viewport.width);
        const height = Math.floor(viewport.height);
        canvas.width = Math.floor(width * outputScale);
        canvas.height = Math.floor(height * outputScale);
        canvas.style.width = `${width}px`;
        canvas.style.height = `${height}px`;

        renderTask = page.render({
          canvas,
          viewport,
          transform: outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : undefined,
        });

        return renderTask.promise.then(() => {
          if (cancelled) return;
          setRendered({ key: renderKey, size: { width, height } });
          setRenderError(null);
        });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const name = (err as { name?: string })?.name;
        if (name === 'RenderingCancelledException') return;
        const message =
          err instanceof Error ? err.message : 'Falha ao renderizar a página do PDF.';
        setRenderError({ key: renderKey, message });
      });

    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [pdf, pageNumber, scale, renderKey]);

  const renderMessage = renderError?.key === renderKey ? renderError.message : null;
  const currentError = error ?? renderMessage;
  const isLoading = !currentError && rendered?.key !== renderKey;
  const size = rendered?.size ?? null;

  return (
    <div
      data-testid="pdf-page"
      className={`relative inline-block bg-white shadow-2xl ${className}`}
      style={size ? { width: size.width, height: size.height } : { minWidth: 320, minHeight: 240 }}
    >
      <canvas ref={canvasRef} className="block" />
      {children}
      {isLoading && (
        <div className="absolute inset-0 flex items-center justify-center gap-2 bg-slate-100/70 text-xs text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          Renderizando página...
        </div>
      )}
      {currentError && (
        <div
          role="alert"
          className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-rose-50 p-6 text-center text-sm text-rose-600"
        >
          <AlertCircle className="h-6 w-6" />
          {currentError}
        </div>
      )}
    </div>
  );
}
