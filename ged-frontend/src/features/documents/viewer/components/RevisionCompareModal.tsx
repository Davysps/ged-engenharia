import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Columns2,
  FileWarning,
  GitCompareArrows,
  Layers,
  Loader2,
  ScanText,
  X,
} from 'lucide-react';
import { documentService } from '../../services/document.service';
import { getApiErrorMessage } from '../../../../lib/errors';
import { getViewerFileKind } from '../lib/fileKind';
import {
  buildRevisionDiff,
  normalizeExtractedText,
  type RevisionDiffResult,
} from '../lib/revisionDiff';

const LazyPdfPageView = lazy(() =>
  import('./PdfPageView').then((module) => ({ default: module.PdfPageView }))
);

export interface CompareRevision {
  id: number;
  versionLabel: string;
  filePath: string;
  extractedText?: string | null;
  createdAt?: string;
}

interface RevisionCompareModalProps {
  isOpen: boolean;
  onClose: () => void;
  documentId: number;
  documentTitle?: string;
  /** Revisões disponíveis (fallback quando o detalhamento não puder ser carregado). */
  revisions: CompareRevision[];
}

type CompareTab = 'text' | 'visual';
type VisualMode = 'side' | 'overlay';

function sortRevisions(revisions: CompareRevision[]): CompareRevision[] {
  return [...revisions].sort((a, b) => {
    const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    if (timeA !== timeB) return timeA - timeB;
    return a.id - b.id;
  });
}

/**
 * Comparação de revisões (Fase 3.6):
 *  - Texto: diff palavra a palavra do `extractedText` (worker OCR/PyMuPDF),
 *    com fallback de extração via PDF.js quando o texto ainda não foi indexado.
 *  - Visual: páginas das duas revisões lado a lado ou sobrepostas com slider
 *    de opacidade (PDFs).
 */
export function RevisionCompareModal(props: RevisionCompareModalProps) {
  if (!props.isOpen) return null;
  return <RevisionComparePanel key={props.documentId} {...props} />;
}

function RevisionComparePanel({
  onClose,
  documentId,
  documentTitle,
  revisions,
}: Omit<RevisionCompareModalProps, 'isOpen'>) {
  const initialSorted = useMemo(() => sortRevisions(revisions), [revisions]);
  const [loadedRevisions, setLoadedRevisions] = useState<CompareRevision[]>(initialSorted);
  const [isLoadingDetails, setIsLoadingDetails] = useState(() => Boolean(documentId));
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tab, setTab] = useState<CompareTab>('text');
  const [baseId, setBaseId] = useState<number | null>(() =>
    initialSorted.length >= 2 ? (initialSorted[initialSorted.length - 2]?.id ?? null) : null
  );
  const [targetId, setTargetId] = useState<number | null>(() =>
    initialSorted.length > 0 ? (initialSorted[initialSorted.length - 1]?.id ?? null) : null
  );
  const [fallbackTexts, setFallbackTexts] = useState<Record<number, string>>({});
  const [visualMode, setVisualMode] = useState<VisualMode>('side');
  const [overlayOpacity, setOverlayOpacity] = useState(55);
  const [pageNumber, setPageNumber] = useState(1);
  const [basePageCount, setBasePageCount] = useState(0);
  const [targetPageCount, setTargetPageCount] = useState(0);

  // Carrega o detalhamento com `extractedText` atualizado
  useEffect(() => {
    if (!documentId) return;
    let cancelled = false;
    documentService
      .getById(documentId)
      .then((detail) => {
        if (cancelled) return;
        const mapped: CompareRevision[] = sortRevisions(
          (detail.revisions ?? []).map((revision) => ({
            id: revision.id,
            versionLabel: revision.versionLabel,
            filePath: revision.filePath,
            extractedText: revision.extractedText ?? null,
            createdAt: revision.createdAt,
          }))
        );
        if (mapped.length > 0) {
          setLoadedRevisions(mapped);
          setTargetId(mapped[mapped.length - 1]?.id ?? null);
          setBaseId(mapped.length >= 2 ? (mapped[mapped.length - 2]?.id ?? null) : null);
        }
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setLoadError(
          getApiErrorMessage(
            error,
            'Não foi possível carregar o texto extraído das revisões. Exibindo dados básicos.'
          )
        );
      })
      .finally(() => {
        if (!cancelled) setIsLoadingDetails(false);
      });

    return () => {
      cancelled = true;
    };
  }, [documentId]);

  const sortedRevisions = useMemo(() => sortRevisions(loadedRevisions), [loadedRevisions]);
  const baseRevision = sortedRevisions.find((revision) => revision.id === baseId) ?? null;
  const targetRevision = sortedRevisions.find((revision) => revision.id === targetId) ?? null;

  const baseText =
    normalizeExtractedText(baseRevision?.extractedText) ||
    (baseRevision ? (fallbackTexts[baseRevision.id] ?? '') : '');
  const targetText =
    normalizeExtractedText(targetRevision?.extractedText) ||
    (targetRevision ? (fallbackTexts[targetRevision.id] ?? '') : '');

  // Fallback: extrai texto do PDF via PDF.js quando o OCR ainda não indexou
  const fallbackMissingRevisions = useMemo(() => {
    if (tab !== 'text' || !baseRevision || !targetRevision) return [];
    return [baseRevision, targetRevision].filter(
      (revision) =>
        !normalizeExtractedText(revision.extractedText) &&
        fallbackTexts[revision.id] === undefined &&
        getViewerFileKind('', revision.filePath) === 'pdf'
    );
  }, [tab, baseRevision, targetRevision, fallbackTexts]);

  useEffect(() => {
    if (fallbackMissingRevisions.length === 0) return;
    let cancelled = false;
    const extract = async () => {
      const updates: Record<number, string> = {};
      try {
        const { extractPdfText } = await import('../pdfjs');
        for (const revision of fallbackMissingRevisions) {
          try {
            updates[revision.id] = await extractPdfText(revision.filePath);
          } catch {
            updates[revision.id] = '';
          }
        }
      } catch {
        for (const revision of fallbackMissingRevisions) updates[revision.id] = '';
      }
      if (!cancelled) {
        setFallbackTexts((previous) => ({ ...previous, ...updates }));
      }
    };
    void extract();
    return () => {
      cancelled = true;
    };
  }, [fallbackMissingRevisions]);

  const isExtracting = fallbackMissingRevisions.length > 0;

  const diff: RevisionDiffResult = useMemo(
    () => buildRevisionDiff(baseText, targetText),
    [baseText, targetText]
  );

  const canCompare = sortedRevisions.length >= 2 && baseRevision && targetRevision;
  const sameRevision = baseRevision && targetRevision && baseRevision.id === targetRevision.id;
  const baseKind = baseRevision ? getViewerFileKind('', baseRevision.filePath) : 'other';
  const targetKind = targetRevision ? getViewerFileKind('', targetRevision.filePath) : 'other';
  const visualSupported = baseKind === 'pdf' && targetKind === 'pdf';
  const maxPages = Math.max(basePageCount, targetPageCount, 1);
  const textMissing = canCompare && (!baseText || !targetText) && !isExtracting;

  const handleBaseChange = (value: string) => {
    setBaseId(value ? Number(value) : null);
    setPageNumber(1);
    setBasePageCount(0);
  };

  const handleTargetChange = (value: string) => {
    setTargetId(value ? Number(value) : null);
    setPageNumber(1);
    setTargetPageCount(0);
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/80 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Comparar revisões"
      data-testid="revision-compare-modal"
    >
      <div className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-slate-700 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-4 py-3">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-sm font-bold text-slate-800">
              <GitCompareArrows className="h-4 w-4 text-blue-600" />
              Comparar Revisões
            </h2>
            {documentTitle && (
              <p className="truncate text-[11px] text-slate-500">{documentTitle}</p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <div className="flex rounded-lg border border-slate-200 bg-white p-0.5" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'text'}
                onClick={() => setTab('text')}
                className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  tab === 'text' ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <ScanText className="h-3.5 w-3.5" />
                Texto
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'visual'}
                onClick={() => setTab('visual')}
                className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  tab === 'visual' ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Columns2 className="h-3.5 w-3.5" />
                Visual
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar comparação"
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Seleção das revisões */}
        <div className="grid grid-cols-1 gap-3 border-b border-slate-200 bg-white px-4 py-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Revisão base (anterior)
            <select
              value={baseId ?? ''}
              onChange={(event) => handleBaseChange(event.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-normal normal-case tracking-normal text-slate-800 focus:border-blue-600 focus:outline-none"
            >
              <option value="">Selecione...</option>
              {sortedRevisions.map((revision) => (
                <option key={revision.id} value={revision.id}>
                  {revision.versionLabel}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Revisão comparada (nova)
            <select
              value={targetId ?? ''}
              onChange={(event) => handleTargetChange(event.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-normal normal-case tracking-normal text-slate-800 focus:border-blue-600 focus:outline-none"
            >
              <option value="">Selecione...</option>
              {sortedRevisions.map((revision) => (
                <option key={revision.id} value={revision.id}>
                  {revision.versionLabel}
                </option>
              ))}
            </select>
          </label>
        </div>

        {/* Erro de carregamento (não bloqueia o fallback) */}
        {loadError && (
          <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            {loadError}
          </div>
        )}

        {/* Conteúdo */}
        <div className="flex-1 overflow-auto bg-slate-50 p-4">
          {sortedRevisions.length < 2 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-center text-slate-500">
              <FileWarning className="h-8 w-8 text-slate-300" />
              <p className="text-sm font-medium">
                São necessárias ao menos duas revisões para comparar.
              </p>
            </div>
          ) : sameRevision ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-center text-slate-500">
              <AlertCircle className="h-8 w-8 text-amber-400" />
              <p className="text-sm">Selecione duas revisões diferentes.</p>
            </div>
          ) : tab === 'text' ? (
            <div className="space-y-3" data-testid="compare-text-panel">
              <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-white px-4 py-3 text-xs">
                <span className="font-semibold text-slate-700">
                  {baseRevision?.versionLabel} → {targetRevision?.versionLabel}
                </span>
                {isLoadingDetails || isExtracting ? (
                  <span className="flex items-center gap-1.5 text-blue-600">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    {isExtracting ? 'Extraindo texto do PDF...' : 'Carregando revisões...'}
                  </span>
                ) : diff.unchanged ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 font-semibold text-slate-600">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Sem alterações no texto
                  </span>
                ) : (
                  <>
                    <span
                      className="rounded-full bg-emerald-100 px-2 py-0.5 font-semibold text-emerald-800"
                      data-testid="compare-added-words"
                    >
                      +{diff.addedWords} palavra{diff.addedWords === 1 ? '' : 's'}
                    </span>
                    <span
                      className="rounded-full bg-rose-100 px-2 py-0.5 font-semibold text-rose-800"
                      data-testid="compare-removed-words"
                    >
                      −{diff.removedWords} palavra{diff.removedWords === 1 ? '' : 's'}
                    </span>
                  </>
                )}
                <span className="ml-auto text-[11px] text-slate-400">
                  Fonte: texto extraído (OCR/PyMuPDF) · fallback PDF.js
                </span>
              </div>

              {textMissing ? (
                <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-800">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <div>
                    <p className="font-semibold">Texto extraído indisponível para uma das revisões.</p>
                    <p className="mt-1">
                      Verifique se o processamento de OCR foi concluído ou se o arquivo é um PDF com
                      texto pesquisável. Formatos DXF/DOC não possuem extração de texto neste viewer.
                    </p>
                  </div>
                </div>
              ) : (
                <div
                  className="max-h-[50vh] overflow-auto whitespace-pre-wrap rounded-lg border border-slate-200 bg-white p-4 font-mono text-xs leading-relaxed text-slate-700"
                  data-testid="compare-diff-content"
                >
                  {diff.parts.length === 0 ? (
                    <span className="text-slate-400">(sem conteúdo textual)</span>
                  ) : (
                    diff.parts.map((part, index) =>
                      part.added ? (
                        <ins
                          key={index}
                          data-testid="diff-added"
                          className="rounded bg-emerald-100 px-0.5 text-emerald-900 no-underline"
                        >
                          {part.value}
                        </ins>
                      ) : part.removed ? (
                        <del
                          key={index}
                          data-testid="diff-removed"
                          className="rounded bg-rose-100 px-0.5 text-rose-900"
                        >
                          {part.value}
                        </del>
                      ) : (
                        <span key={index}>{part.value}</span>
                      )
                    )
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3" data-testid="compare-visual-panel">
              {!visualSupported ? (
                <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-800">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <div>
                    <p className="font-semibold">Comparação visual disponível apenas para PDFs.</p>
                    <p className="mt-1">
                      As revisões selecionadas não são ambas PDF. Use a aba Texto para comparar o
                      conteúdo textual quando disponível.
                    </p>
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
                    <div className="flex rounded-md border border-slate-200 p-0.5">
                      <button
                        type="button"
                        onClick={() => setVisualMode('side')}
                        aria-pressed={visualMode === 'side'}
                        className={`flex items-center gap-1 rounded px-2 py-1 text-xs font-semibold ${
                          visualMode === 'side'
                            ? 'bg-slate-800 text-white'
                            : 'text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        <Columns2 className="h-3.5 w-3.5" />
                        Lado a lado
                      </button>
                      <button
                        type="button"
                        onClick={() => setVisualMode('overlay')}
                        aria-pressed={visualMode === 'overlay'}
                        className={`flex items-center gap-1 rounded px-2 py-1 text-xs font-semibold ${
                          visualMode === 'overlay'
                            ? 'bg-slate-800 text-white'
                            : 'text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        <Layers className="h-3.5 w-3.5" />
                        Sobrepor
                      </button>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setPageNumber((current) => Math.max(1, current - 1))}
                        disabled={pageNumber <= 1}
                        className="rounded border border-slate-200 px-2 py-1 text-xs hover:bg-slate-100 disabled:opacity-40"
                        aria-label="Página anterior da comparação"
                      >
                        Anterior
                      </button>
                      <span className="min-w-[90px] text-center text-xs font-medium text-slate-600">
                        Página {pageNumber} de {maxPages}
                      </span>
                      <button
                        type="button"
                        onClick={() => setPageNumber((current) => Math.min(maxPages, current + 1))}
                        disabled={pageNumber >= maxPages}
                        className="rounded border border-slate-200 px-2 py-1 text-xs hover:bg-slate-100 disabled:opacity-40"
                        aria-label="Próxima página da comparação"
                      >
                        Próxima
                      </button>
                    </div>

                    {visualMode === 'overlay' && (
                      <label className="ml-auto flex items-center gap-2 text-[11px] text-slate-600">
                        Opacidade {targetRevision?.versionLabel}: {overlayOpacity}%
                        <input
                          type="range"
                          min={0}
                          max={100}
                          value={overlayOpacity}
                          onChange={(event) => setOverlayOpacity(Number(event.target.value))}
                          aria-label="Opacidade da revisão comparada"
                          className="w-32 accent-blue-600"
                        />
                      </label>
                    )}
                  </div>

                  <div className="overflow-auto rounded-lg border border-slate-200 bg-slate-700 p-4">
                    <Suspense
                      fallback={
                        <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-300">
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Carregando páginas...
                        </div>
                      }
                    >
                      {visualMode === 'side' ? (
                        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                          <div className="flex flex-col items-center gap-2">
                            <span className="rounded-full bg-[#1e293b] px-2.5 py-1 text-[11px] font-bold text-blue-300">
                              Base · {baseRevision?.versionLabel}
                            </span>
                            <LazyPdfPageView
                              key={`base-${baseRevision?.id}`}
                              fileUrl={baseRevision?.filePath ?? ''}
                              pageNumber={pageNumber}
                              scale={1}
                              onPageCount={setBasePageCount}
                              className="my-1"
                            />
                          </div>
                          <div className="flex flex-col items-center gap-2">
                            <span className="rounded-full bg-[#1e293b] px-2.5 py-1 text-[11px] font-bold text-emerald-300">
                              Nova · {targetRevision?.versionLabel}
                            </span>
                            <LazyPdfPageView
                              key={`target-${targetRevision?.id}`}
                              fileUrl={targetRevision?.filePath ?? ''}
                              pageNumber={pageNumber}
                              scale={1}
                              onPageCount={setTargetPageCount}
                              className="my-1"
                            />
                          </div>
                        </div>
                      ) : (
                        <div className="flex justify-center">
                          <div className="relative inline-block">
                            <LazyPdfPageView
                              key={`overlay-base-${baseRevision?.id}`}
                              fileUrl={baseRevision?.filePath ?? ''}
                              pageNumber={pageNumber}
                              scale={1}
                              onPageCount={setBasePageCount}
                            />
                            <div
                              className="absolute left-0 top-0"
                              style={{ opacity: overlayOpacity / 100 }}
                              data-testid="compare-overlay-layer"
                            >
                              <LazyPdfPageView
                                key={`overlay-target-${targetRevision?.id}`}
                                fileUrl={targetRevision?.filePath ?? ''}
                                pageNumber={pageNumber}
                                scale={1}
                                onPageCount={setTargetPageCount}
                              />
                            </div>
                          </div>
                        </div>
                      )}
                    </Suspense>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default RevisionCompareModal;
