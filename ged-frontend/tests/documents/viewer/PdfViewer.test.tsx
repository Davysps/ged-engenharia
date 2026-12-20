import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PdfViewer } from '../../../src/features/documents/viewer/components/PdfViewer';
import {
  loadAnnotations,
  saveAnnotations,
  type MarkupAnnotation,
} from '../../../src/features/documents/viewer/lib/markup';

vi.mock('../../../src/features/documents/viewer/components/PdfPageView', () => ({
  PdfPageView: (props: {
    fileUrl: string;
    pageNumber: number;
    scale?: number;
    onPageCount?: (count: number) => void;
    className?: string;
    children?: React.ReactNode;
  }) => (
    <div
      data-testid="stub-pdf-page"
      data-url={props.fileUrl}
      data-page={props.pageNumber}
      data-scale={props.scale}
    >
      <button
        type="button"
        data-testid="stub-set-page-count"
        onClick={() => props.onPageCount?.(3)}
      >
        Definir 3 páginas
      </button>
      {props.children}
    </div>
  ),
}));

function mockLayerRect(svg: Element): void {
  vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    width: 200,
    height: 100,
    right: 200,
    bottom: 100,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect);
}

describe('PdfViewer — barra de páginas, zoom e markup (Fase 3.6)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('navega entre páginas e controla o zoom', async () => {
    const user = userEvent.setup();
    render(<PdfViewer fileUrl="https://cdn/doc.pdf" fileName="PLT-001.pdf" storageKey="9:22" />);

    expect(screen.getByTestId('stub-pdf-page')).toHaveAttribute('data-url', 'https://cdn/doc.pdf');
    expect(screen.getByTestId('pdf-page-indicator')).toHaveTextContent('Página 1');
    expect(screen.getByRole('button', { name: 'Página anterior' })).toBeDisabled();

    await user.click(screen.getByTestId('stub-set-page-count'));
    expect(screen.getByTestId('pdf-page-indicator')).toHaveTextContent('Página 1 de 3');

    await user.click(screen.getByRole('button', { name: 'Próxima página' }));
    expect(screen.getByTestId('pdf-page-indicator')).toHaveTextContent('Página 2 de 3');
    expect(screen.getByTestId('stub-pdf-page')).toHaveAttribute('data-page', '2');

    await user.click(screen.getByRole('button', { name: 'Próxima página' }));
    expect(screen.getByTestId('pdf-page-indicator')).toHaveTextContent('Página 3 de 3');
    expect(screen.getByRole('button', { name: 'Próxima página' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Página anterior' }));
    expect(screen.getByTestId('pdf-page-indicator')).toHaveTextContent('Página 2 de 3');

    expect(screen.getByTestId('pdf-zoom-value')).toHaveTextContent('120%');
    await user.click(screen.getByRole('button', { name: 'Aumentar zoom' }));
    expect(screen.getByTestId('pdf-zoom-value')).toHaveTextContent('140%');
    expect(screen.getByTestId('stub-pdf-page')).toHaveAttribute('data-scale', '1.4');
    await user.click(screen.getByRole('button', { name: 'Diminuir zoom' }));
    expect(screen.getByTestId('pdf-zoom-value')).toHaveTextContent('120%');
  });

  it('cria, persiste, desfaz e limpa anotações de retângulo, texto e caneta', async () => {
    const user = userEvent.setup();
    render(<PdfViewer fileUrl="https://cdn/doc.pdf" fileName="doc.pdf" storageKey="9:22" />);

    const layer = screen.getByTestId('markup-layer');
    mockLayerRect(layer);
    expect(screen.getByTestId('pdf-annotation-count')).toHaveTextContent('0 anotações');

    // Retângulo com cor personalizada
    await user.click(screen.getByRole('button', { name: 'Retângulo' }));
    expect(screen.getByRole('button', { name: 'Retângulo' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await user.click(screen.getByRole('button', { name: 'Cor #22c55e' }));
    fireEvent.pointerDown(layer, { clientX: 20, clientY: 10, button: 0 });
    fireEvent.pointerMove(layer, { clientX: 100, clientY: 60 });
    expect(screen.getByTestId('markup-draft-rect')).toBeInTheDocument();
    fireEvent.pointerUp(layer);

    expect(screen.getByTestId('pdf-annotation-count')).toHaveTextContent('1 anotação');
    const rect = screen.getByTestId('markup-rect');
    expect(rect).toHaveAttribute('stroke', '#22c55e');
    expect(Number(rect.getAttribute('x'))).toBeCloseTo(0.1, 5);
    expect(Number(rect.getAttribute('width'))).toBeCloseTo(0.4, 5);
    expect(loadAnnotations('9:22')).toHaveLength(1);
    expect(loadAnnotations('9:22')[0]).toMatchObject({
      type: 'rect',
      page: 1,
      color: '#22c55e',
    });

    // Nota de texto
    await user.click(screen.getByRole('button', { name: 'Texto' }));
    await user.type(screen.getByLabelText('Texto da anotação'), 'Ajustar cotas');
    fireEvent.pointerDown(layer, { clientX: 100, clientY: 50, button: 0 });
    expect(screen.getByTestId('pdf-annotation-count')).toHaveTextContent('2 anotações');
    expect(screen.getByTestId('markup-text')).toHaveTextContent('Ajustar cotas');
    expect(loadAnnotations('9:22')[1]).toMatchObject({
      type: 'text',
      text: 'Ajustar cotas',
    });

    // Traço livre (caneta)
    await user.click(screen.getByRole('button', { name: 'Caneta' }));
    fireEvent.pointerDown(layer, { clientX: 20, clientY: 20, button: 0 });
    fireEvent.pointerMove(layer, { clientX: 60, clientY: 40 });
    fireEvent.pointerMove(layer, { clientX: 100, clientY: 80 });
    fireEvent.pointerUp(layer);
    expect(screen.getByTestId('pdf-annotation-count')).toHaveTextContent('3 anotações');
    expect(screen.getByTestId('markup-pen')).toBeInTheDocument();
    expect(loadAnnotations('9:22')[2]).toMatchObject({ type: 'pen', page: 1 });

    // Desfazer remove a última
    await user.click(screen.getByRole('button', { name: /Desfazer/ }));
    expect(screen.getByTestId('pdf-annotation-count')).toHaveTextContent('2 anotações');
    expect(screen.queryByTestId('markup-pen')).not.toBeInTheDocument();
    expect(loadAnnotations('9:22')).toHaveLength(2);

    // Limpar remove todas e limpa o storage
    await user.click(screen.getByRole('button', { name: /Limpar/ }));
    expect(screen.getByTestId('pdf-annotation-count')).toHaveTextContent('0 anotações');
    expect(screen.queryByTestId('markup-rect')).not.toBeInTheDocument();
    expect(screen.queryByTestId('markup-text')).not.toBeInTheDocument();
    expect(localStorage.getItem('ged:markup:9:22')).toBeNull();
    expect(screen.getByRole('button', { name: /Desfazer/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Limpar/ })).toBeDisabled();
  });

  it('carrega anotações persistidas previamente para a revisão', () => {
    const persisted: MarkupAnnotation[] = [
      {
        id: 'mk-1',
        type: 'rect',
        page: 1,
        color: '#ef4444',
        x: 0.1,
        y: 0.2,
        w: 0.3,
        h: 0.2,
      },
      {
        id: 'mk-2',
        type: 'text',
        page: 2,
        color: '#3b82f6',
        x: 0.5,
        y: 0.5,
        text: 'Outra página',
      },
    ];
    saveAnnotations('doc-rev', persisted);

    render(<PdfViewer fileUrl="https://cdn/doc.pdf" fileName="doc.pdf" storageKey="doc-rev" />);
    expect(screen.getByTestId('pdf-annotation-count')).toHaveTextContent('2 anotações');
    expect(screen.getAllByTestId('markup-rect')).toHaveLength(1);
    expect(screen.queryByText('Outra página')).not.toBeInTheDocument();
  });
});
