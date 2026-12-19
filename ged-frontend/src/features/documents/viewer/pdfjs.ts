/**
 * Integração PDF.js (Fase 3.6).
 *
 * Usa o build ESM do pdfjs-dist com worker empacotado pelo Vite (`?url`).
 * Exporta helpers usados pelo viewer, pela comparação de revisões e pelos
 * testes (o módulo pdfjs pode ser mockado).
 */
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export { pdfjsLib };

/** Extrai o texto de todas as páginas de um PDF usando PDF.js (fallback quando não há `extractedText`). */
export async function extractPdfText(fileUrl: string): Promise<string> {
  const loadingTask = pdfjsLib.getDocument({ url: fileUrl });
  const pdf = await loadingTask.promise;
  try {
    const pageTexts: string[] = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      const text = content.items
        .map((item) => ('str' in item ? item.str : ''))
        .filter((str) => str.length > 0)
        .join(' ');
      pageTexts.push(text);
    }
    return pageTexts.join('\n');
  } finally {
    await loadingTask.destroy();
  }
}
