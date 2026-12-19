/**
 * Detecção do tipo de arquivo suportado pelo viewer nativo (Fase 3.6).
 *
 * Módulo puro (sem dependência de pdfjs/three) para ser reutilizado pelo
 * DocumentViewer, pela comparação de revisões e pelos testes.
 */

export type ViewerFileKind = 'pdf' | 'dxf' | 'other';

function stripQuery(url: string): string {
  const index = url.indexOf('?');
  return index >= 0 ? url.slice(0, index) : url;
}

/** Heurística de tipo de arquivo a partir do nome e/ou URL. */
export function getViewerFileKind(fileName: string, fileUrl: string): ViewerFileKind {
  const source = `${fileName} ${stripQuery(fileUrl)}`.toLowerCase();
  if (/\.dxf(?:\?|$|\s)/.test(source)) return 'dxf';
  if (/\.pdf(?:\?|$|\s)/.test(source)) return 'pdf';
  return 'other';
}
