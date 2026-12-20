import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getDocument: vi.fn(),
  workerOptions: {} as { workerSrc?: string },
}));

vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: mocks.workerOptions,
  getDocument: mocks.getDocument,
}));

vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({
  default: '/assets/pdf.worker.js',
}));

describe('pdfjs — extração de texto e configuração do worker (Fase 3.6)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('configura o worker e extrai o texto de todas as páginas, destruindo a loading task', async () => {
    const destroy = vi.fn().mockResolvedValue(undefined);
    const getPage = vi
      .fn()
      .mockResolvedValueOnce({
        getTextContent: () =>
          Promise.resolve({
            items: [{ str: 'Bomba' }, {}, { str: '' }, { str: 'centrífuga' }],
          }),
      })
      .mockResolvedValueOnce({
        getTextContent: () =>
          Promise.resolve({
            items: [{ str: 'Nota 1' }, { str: 'Válvula' }],
          }),
      });
    mocks.getDocument.mockReturnValue({
      promise: Promise.resolve({ numPages: 2, getPage }),
      destroy,
    });

    const { extractPdfText } = await import('../../../src/features/documents/viewer/pdfjs');
    expect(mocks.workerOptions.workerSrc).toBe('/assets/pdf.worker.js');

    const text = await extractPdfText('https://cdn/doc.pdf');
    expect(mocks.getDocument).toHaveBeenCalledWith({ url: 'https://cdn/doc.pdf' });
    expect(getPage).toHaveBeenNthCalledWith(1, 1);
    expect(getPage).toHaveBeenNthCalledWith(2, 2);
    expect(text).toBe('Bomba centrífuga\nNota 1 Válvula');
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('propaga falha de carregamento do PDF', async () => {
    mocks.getDocument.mockReturnValue({
      promise: Promise.reject(new Error('Documento inválido')),
      destroy: vi.fn(),
    });

    const { extractPdfText } = await import('../../../src/features/documents/viewer/pdfjs');
    await expect(extractPdfText('https://cdn/invalido.pdf')).rejects.toThrow(
      'Documento inválido'
    );
  });
});
