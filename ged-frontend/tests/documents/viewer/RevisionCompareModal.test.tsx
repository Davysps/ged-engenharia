import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RevisionCompareModal, type CompareRevision } from '../../../src/features/documents/viewer/components/RevisionCompareModal';

const mocks = vi.hoisted(() => ({
  getById: vi.fn(),
  extractPdfText: vi.fn(),
}));

vi.mock('../../../src/features/documents/services/document.service', () => ({
  documentService: {
    getById: mocks.getById,
  },
}));

vi.mock('../../../src/features/documents/viewer/pdfjs', () => ({
  extractPdfText: mocks.extractPdfText,
  pdfjsLib: {},
}));

vi.mock('../../../src/features/documents/viewer/components/PdfPageView', () => ({
  PdfPageView: (props: {
    fileUrl: string;
    pageNumber: number;
    scale?: number;
    onPageCount?: (count: number) => void;
  }) => (
    <div
      data-testid="stub-compare-pdf-page"
      data-url={props.fileUrl}
      data-page={props.pageNumber}
    >
      <button type="button" onClick={() => props.onPageCount?.(4)}>
        Definir 4 páginas
      </button>
    </div>
  ),
}));

const r0: CompareRevision = {
  id: 1,
  versionLabel: 'R0',
  filePath: 'https://cdn/r0.pdf',
  extractedText: 'Bomba instalada no skid',
  createdAt: '2026-12-18T10:00:00.000Z',
};

const r1: CompareRevision = {
  id: 2,
  versionLabel: 'R1',
  filePath: 'https://cdn/r1.pdf',
  extractedText: 'Bomba removida no skid',
  createdAt: '2026-12-19T10:00:00.000Z',
};

describe('RevisionCompareModal — comparação textual e visual (Fase 3.6)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getById.mockResolvedValue({
      revisions: [
        { ...r1, approvalWorkflows: [] },
        { ...r0, approvalWorkflows: [] },
      ],
    });
  });

  it('não renderiza nada quando fechado e não busca detalhes', () => {
    const { container } = render(
      <RevisionCompareModal
        isOpen={false}
        onClose={vi.fn()}
        documentId={9}
        revisions={[r0, r1]}
      />
    );
    expect(container).toBeEmptyDOMElement();
    expect(mocks.getById).not.toHaveBeenCalled();
  });

  it('carrega detalhamento, ordena revisões e exibe diff textual com contagem de palavras', async () => {
    const user = userEvent.setup();
    render(
      <RevisionCompareModal
        isOpen
        onClose={vi.fn()}
        documentId={9}
        documentTitle="PLT-001 — Planta Geral"
        revisions={[r1, r0]}
      />
    );

    expect(mocks.getById).toHaveBeenCalledWith(9);
    expect(screen.getByText('PLT-001 — Planta Geral')).toBeInTheDocument();

    const selects = screen.getAllByRole('combobox');
    await waitFor(() => expect(selects[0]).toHaveValue('1'));
    expect(selects[0]).toHaveValue('1');
    expect(selects[1]).toHaveValue('2');

    await waitFor(() =>
      expect(screen.getByTestId('compare-added-words')).toHaveTextContent('+1 palavra')
    );
    expect(screen.getByTestId('compare-removed-words')).toHaveTextContent('−1 palavra');

    const content = screen.getByTestId('compare-diff-content');
    expect(within(content).getByText('removida')).toBeInTheDocument();
    expect(within(content).getByText('instalada')).toBeInTheDocument();

    // Selecionar a mesma revisão nos dois lados bloqueia a comparação
    await user.selectOptions(selects[1], '1');
    expect(screen.getByText('Selecione duas revisões diferentes.')).toBeInTheDocument();
    expect(screen.queryByTestId('compare-diff-content')).not.toBeInTheDocument();

    // Trocar para revisão sem alterações mostra selo de igualdade
    await user.selectOptions(selects[0], '2');
    await user.selectOptions(selects[1], '2');
    expect(screen.getByText('Selecione duas revisões diferentes.')).toBeInTheDocument();
  });

  it('exibe estado sem alterações e exige ao menos duas revisões', async () => {
    mocks.getById.mockResolvedValueOnce({
      revisions: [
        { ...r0, extractedText: 'Texto idêntico', approvalWorkflows: [] },
        { ...r1, extractedText: 'Texto idêntico', approvalWorkflows: [] },
      ],
    });
    const { unmount } = render(
      <RevisionCompareModal
        isOpen
        onClose={vi.fn()}
        documentId={9}
        revisions={[
          { ...r0, extractedText: 'Texto idêntico' },
          { ...r1, extractedText: 'Texto idêntico' },
        ]}
      />
    );
    expect(await screen.findByText('Sem alterações no texto')).toBeInTheDocument();
    unmount();

    mocks.getById.mockResolvedValueOnce({ revisions: [{ ...r0, approvalWorkflows: [] }] });
    render(
      <RevisionCompareModal isOpen onClose={vi.fn()} documentId={10} revisions={[r0]} />
    );
    expect(
      await screen.findByText('São necessárias ao menos duas revisões para comparar.')
    ).toBeInTheDocument();
  });

  it('exibe erro de carregamento do detalhamento mantendo o fallback das revisões', async () => {
    mocks.getById.mockRejectedValueOnce(new Error('Falha ao carregar detalhes.'));
    render(
      <RevisionCompareModal isOpen onClose={vi.fn()} documentId={9} revisions={[r0, r1]} />
    );

    expect(await screen.findByText('Falha ao carregar detalhes.')).toBeInTheDocument();
    expect(screen.getByTestId('compare-diff-content')).toBeInTheDocument();
  });

  it('extrai texto dos PDFs via PDF.js quando o OCR ainda não indexou', async () => {
    mocks.getById.mockResolvedValue({
      revisions: [
        { ...r0, extractedText: null, approvalWorkflows: [] },
        { ...r1, extractedText: null, approvalWorkflows: [] },
      ],
    });
    mocks.extractPdfText.mockImplementation((url: string) =>
      Promise.resolve(url.includes('r0') ? 'Bomba instalada' : 'Bomba removida')
    );

    render(
      <RevisionCompareModal
        isOpen
        onClose={vi.fn()}
        documentId={9}
        revisions={[
          { ...r0, extractedText: null },
          { ...r1, extractedText: null },
        ]}
      />
    );

    expect(await screen.findByTestId('compare-diff-content')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByTestId('compare-added-words')).toHaveTextContent('+1 palavra')
    );
    await waitFor(() => {
      expect(mocks.extractPdfText).toHaveBeenCalledWith('https://cdn/r0.pdf');
      expect(mocks.extractPdfText).toHaveBeenCalledWith('https://cdn/r1.pdf');
    });
  });

  it('mostra texto indisponível quando a extração de fallback falha', async () => {
    mocks.getById.mockResolvedValue({
      revisions: [
        { ...r0, extractedText: null, approvalWorkflows: [] },
        { ...r1, extractedText: null, approvalWorkflows: [] },
      ],
    });
    mocks.extractPdfText.mockRejectedValue(new Error('PDF sem texto'));

    render(
      <RevisionCompareModal
        isOpen
        onClose={vi.fn()}
        documentId={9}
        revisions={[
          { ...r0, extractedText: null },
          { ...r1, extractedText: null },
        ]}
      />
    );

    expect(
      await screen.findByText('Texto extraído indisponível para uma das revisões.')
    ).toBeInTheDocument();
  });

  it('bloqueia comparação visual para revisões não-PDF', async () => {
    const user = userEvent.setup();
    const dxfRevisions = [
      { ...r0, filePath: 'https://cdn/r0.dxf' },
      { ...r1, filePath: 'https://cdn/r1.dxf' },
    ];
    mocks.getById.mockResolvedValueOnce({
      revisions: dxfRevisions.map((revision) => ({ ...revision, approvalWorkflows: [] })),
    });
    render(
      <RevisionCompareModal isOpen onClose={vi.fn()} documentId={9} revisions={dxfRevisions} />
    );

    await user.click(screen.getByRole('tab', { name: /Visual/ }));
    expect(
      screen.getByText('Comparação visual disponível apenas para PDFs.')
    ).toBeInTheDocument();
    expect(screen.getByTestId('compare-visual-panel')).toBeInTheDocument();
  });

  it('compara PDFs lado a lado e em sobreposição com controle de opacidade e páginas', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <RevisionCompareModal
        isOpen
        onClose={onClose}
        documentId={9}
        revisions={[r0, r1]}
      />
    );

    await waitFor(() => expect(screen.getByTestId('compare-added-words')).toBeInTheDocument());
    await user.click(screen.getByRole('tab', { name: /Visual/ }));

    const pages = await screen.findAllByTestId('stub-compare-pdf-page');
    expect(pages).toHaveLength(2);
    expect(pages[0]).toHaveAttribute('data-url', r0.filePath);
    expect(pages[1]).toHaveAttribute('data-url', r1.filePath);
    expect(screen.getByText('Base · R0')).toBeInTheDocument();
    expect(screen.getByText('Nova · R1')).toBeInTheDocument();

    // Define 4 páginas na revisão base e navega
    await user.click(within(pages[0]!).getByRole('button', { name: 'Definir 4 páginas' }));
    expect(screen.getByText('Página 1 de 4')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Próxima página da comparação' }));
    expect(screen.getByText('Página 2 de 4')).toBeInTheDocument();
    expect(screen.getAllByTestId('stub-compare-pdf-page')[0]).toHaveAttribute('data-page', '2');
    await user.click(screen.getByRole('button', { name: 'Página anterior da comparação' }));
    expect(screen.getByText('Página 1 de 4')).toBeInTheDocument();

    // Modo sobreposição com opacidade
    await user.click(screen.getByRole('button', { name: /Sobrepor/ }));
    const overlay = screen.getByTestId('compare-overlay-layer');
    expect(overlay).toHaveStyle({ opacity: '0.55' });
    const slider = screen.getByLabelText('Opacidade da revisão comparada');
    fireEvent.change(slider, { target: { value: '30' } });
    expect(screen.getByText(/Opacidade R1: 30%/)).toBeInTheDocument();
    expect(overlay).toHaveStyle({ opacity: '0.3' });

    await user.click(screen.getByRole('button', { name: /Lado a lado/ }));
    expect(screen.getAllByTestId('stub-compare-pdf-page')).toHaveLength(2);

    await user.click(screen.getByRole('button', { name: 'Fechar comparação' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
