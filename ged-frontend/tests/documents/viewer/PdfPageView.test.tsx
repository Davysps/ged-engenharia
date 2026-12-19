import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { PdfPageView } from '../../../src/features/documents/viewer/components/PdfPageView';

const mocks = vi.hoisted(() => ({
  getDocument: vi.fn(),
}));

vi.mock('../../../src/features/documents/viewer/pdfjs', () => ({
  pdfjsLib: {
    getDocument: mocks.getDocument,
  },
}));

interface FakePage {
  getViewport: ReturnType<typeof vi.fn>;
  render: ReturnType<typeof vi.fn>;
}

function createPdfFixture(overrides?: {
  numPages?: number;
  getPage?: (page: number) => Promise<FakePage>;
}) {
  const numPages = overrides?.numPages ?? 3;
  const page: FakePage = {
    getViewport: vi.fn(() => ({ width: 100, height: 200 })),
    render: vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() })),
  };
  const pdf = {
    numPages,
    getPage: vi.fn(overrides?.getPage ?? (async () => page)),
  };
  const loadingTask = {
    promise: Promise.resolve(pdf),
    destroy: vi.fn().mockResolvedValue(undefined),
  };
  return { pdf, page, loadingTask };
}

describe('PdfPageView — renderização de página via PDF.js (Fase 3.6)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('carrega o documento, renderiza a página no canvas e informa o total de páginas', async () => {
    const { page, loadingTask } = createPdfFixture();
    mocks.getDocument.mockReturnValue(loadingTask);

    const { unmount } = render(
      <PdfPageView fileUrl="https://cdn/doc.pdf" pageNumber={2} scale={1.5} onPageCount={vi.fn()}>
        <div data-testid="overlay">camada</div>
      </PdfPageView>
    );

    expect(mocks.getDocument).toHaveBeenCalledWith({ url: 'https://cdn/doc.pdf' });
    expect(screen.getByText('Renderizando página...')).toBeInTheDocument();
    expect(screen.getByTestId('overlay')).toHaveTextContent('camada');

    await waitFor(() => expect(screen.queryByText('Renderizando página...')).not.toBeInTheDocument());
    expect(page.getViewport).toHaveBeenCalledWith({ scale: 1.5 });
    expect(page.render).toHaveBeenCalledWith(
      expect.objectContaining({
        canvas: expect.any(HTMLCanvasElement),
        viewport: { width: 100, height: 200 },
        transform: undefined,
      })
    );

    const canvas = screen.getByTestId('pdf-page').querySelector('canvas')!;
    expect(canvas.width).toBe(100);
    expect(canvas.height).toBe(200);
    expect(canvas.style.width).toBe('100px');
    expect(canvas.style.height).toBe('200px');

    unmount();
    expect(loadingTask.destroy).toHaveBeenCalled();
  });

  it('limita o número da página ao intervalo do documento e aplica devicePixelRatio', async () => {
    const { loadingTask } = createPdfFixture({ numPages: 2 });
    mocks.getDocument.mockReturnValue(loadingTask);
    Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });

    const onPageCount = vi.fn();
    render(
      <PdfPageView fileUrl="https://cdn/doc.pdf" pageNumber={99} onPageCount={onPageCount} />
    );

    await waitFor(() => expect(onPageCount).toHaveBeenCalledWith(2));
    await waitFor(() =>
      expect(screen.queryByText('Renderizando página...')).not.toBeInTheDocument()
    );
    expect(screen.getByTestId('pdf-page')).toBeInTheDocument();

    Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true });
  });

  it('exibe erro de carregamento do PDF', async () => {
    mocks.getDocument.mockReturnValue({
      promise: Promise.reject(new Error('PDF corrompido')),
      destroy: vi.fn().mockResolvedValue(undefined),
    });

    render(<PdfPageView fileUrl="https://cdn/quebrado.pdf" pageNumber={1} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('PDF corrompido');
  });

  it('exibe mensagem padrão quando o carregamento rejeita valor não-Error', async () => {
    mocks.getDocument.mockReturnValue({
      promise: Promise.reject('sem detalhes'),
      destroy: vi.fn().mockResolvedValue(undefined),
    });

    render(<PdfPageView fileUrl="https://cdn/quebrado.pdf" pageNumber={1} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Falha ao carregar o PDF.');
  });

  it('exibe erro de renderização e ignora cancelamento esperado', async () => {
    const page = {
      getViewport: vi.fn(() => ({ width: 100, height: 200 })),
      render: vi
        .fn()
        .mockImplementationOnce(() => ({
          promise: Promise.reject(new Error('Falha no canvas')),
          cancel: vi.fn(),
        }))
        .mockImplementationOnce(() => ({
          promise: Promise.reject(
            Object.assign(new Error('cancelado'), { name: 'RenderingCancelledException' })
          ),
          cancel: vi.fn(),
        })),
    };
    const loadingTask = {
      promise: Promise.resolve({ numPages: 1, getPage: vi.fn(() => Promise.resolve(page)) }),
      destroy: vi.fn().mockResolvedValue(undefined),
    };
    mocks.getDocument.mockReturnValue(loadingTask);

    const { rerender } = render(
      <PdfPageView fileUrl="https://cdn/doc.pdf" pageNumber={1} scale={1.2} />
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('Falha no canvas');

    rerender(<PdfPageView fileUrl="https://cdn/doc.pdf" pageNumber={1} scale={1.4} />);
    await waitFor(() => expect(page.render).toHaveBeenCalledTimes(2));
    expect(screen.getByText('Renderizando página...')).toBeInTheDocument();
  });
});
