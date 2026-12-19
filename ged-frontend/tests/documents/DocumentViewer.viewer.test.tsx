import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DocumentViewer, type ViewerRevision } from '../../src/features/documents/components/DocumentViewer';

interface StubProps {
  fileUrl: string;
  fileName: string;
  storageKey?: string;
}

vi.mock('../../src/features/documents/viewer/components/PdfViewer', () => ({
  default: (props: StubProps) => (
    <div
      data-testid="stub-pdf-viewer"
      data-url={props.fileUrl}
      data-name={props.fileName}
      data-storage-key={props.storageKey}
    />
  ),
}));

vi.mock('../../src/features/documents/viewer/components/DxfViewer', () => ({
  default: (props: StubProps) => (
    <div
      data-testid="stub-dxf-viewer"
      data-url={props.fileUrl}
      data-name={props.fileName}
    />
  ),
}));

vi.mock('../../src/features/documents/viewer/components/RevisionCompareModal', () => ({
  RevisionCompareModal: (props: {
    isOpen: boolean;
    onClose: () => void;
    documentId: number;
    documentTitle?: string;
    revisions: unknown[];
  }) =>
    props.isOpen ? (
      <div
        data-testid="stub-compare-modal"
        data-document-id={props.documentId}
        data-title={props.documentTitle}
        data-count={props.revisions.length}
      >
        <button type="button" onClick={props.onClose}>
          Fechar comparação stub
        </button>
      </div>
    ) : null,
}));

const r0: ViewerRevision = {
  id: 21,
  versionLabel: 'R0',
  filePath: 'https://cdn/r0.pdf',
  fileHash: 'hash-r0',
  status: 'REJEITADO',
  createdAt: '2026-12-18T10:00:00.000Z',
  extractedText: 'texto r0',
};

const r1: ViewerRevision = {
  id: 22,
  versionLabel: 'R1',
  filePath: 'https://cdn/r1.pdf',
  fileHash: 'hash-r1',
  status: 'APROVADO',
  createdAt: '2026-12-19T10:00:00.000Z',
  extractedText: 'texto r1',
};

const document = {
  id: 9,
  contractId: 5,
  codigoDocumento: 'PLT-001',
  titulo: 'Planta Geral',
  disciplina: 'Civil',
  workPackage: 'PAC-01',
  tipoDocumento: 'PLT — Planta',
};

describe('DocumentViewer — integração do viewer nativo e dock (Fase 3.6)', () => {
  it('renderiza PDF via PDF.js lazy, metadados, histórico e abre comparação de revisões', async () => {
    const user = userEvent.setup();
    const onSelectRevision = vi.fn();
    render(
      <DocumentViewer
        isOpen
        onClose={vi.fn()}
        fileUrl={r1.filePath}
        fileName="PLT-001 - R1"
        document={document}
        currentRevision={r1}
        allRevisions={[r0, r1]}
        onSelectRevision={onSelectRevision}
      />
    );

    const pdfViewer = await screen.findByTestId('stub-pdf-viewer');
    expect(pdfViewer).toHaveAttribute('data-url', r1.filePath);
    expect(pdfViewer).toHaveAttribute('data-name', 'PLT-001 - R1');
    expect(pdfViewer).toHaveAttribute('data-storage-key', '9:22');

    expect(screen.getAllByText('Planta Geral')).toHaveLength(2);
    expect(screen.getByText('Civil')).toBeInTheDocument();
    expect(screen.getByText('PAC-01')).toBeInTheDocument();
    expect(screen.getByText('PLT — Planta')).toBeInTheDocument();
    expect(screen.getByText('hash-r1')).toBeInTheDocument();
    expect(screen.getByText('Aprovado')).toBeInTheDocument();

    const detailLink = screen.getByRole('link', { name: /Ver ficha completa do documento/ });
    expect(detailLink).toHaveAttribute('href', '/contracts/5/documents/9');

    await user.click(screen.getByTestId('open-revision-compare'));
    const compareModal = screen.getByTestId('stub-compare-modal');
    expect(compareModal).toHaveAttribute('data-document-id', '9');
    expect(compareModal).toHaveAttribute('data-count', '2');
    expect(compareModal).toHaveAttribute('data-title', 'PLT-001 — Planta Geral');

    await user.click(within(compareModal).getByRole('button', { name: 'Fechar comparação stub' }));
    expect(screen.queryByTestId('stub-compare-modal')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Revisões/ }));
    expect(screen.getByText('▶ Visualizando agora')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /R0/ }));
    expect(onSelectRevision).toHaveBeenCalledWith(r0);
  });

  it('renderiza DXF via three.js lazy e oculta a comparação quando não há duas revisões', async () => {
    const onClose = vi.fn();
    render(
      <DocumentViewer
        isOpen
        onClose={onClose}
        fileUrl="https://cdn/desenho.dxf"
        fileName="DESENHO.dxf"
        document={{ id: 10, codigoDocumento: 'DXF-1', titulo: 'Desenho' }}
        currentRevision={{ ...r1, filePath: 'https://cdn/desenho.dxf' }}
        allRevisions={[{ ...r1, filePath: 'https://cdn/desenho.dxf' }]}
      />
    );

    const dxfViewer = await screen.findByTestId('stub-dxf-viewer');
    expect(dxfViewer).toHaveAttribute('data-url', 'https://cdn/desenho.dxf');
    expect(dxfViewer).toHaveAttribute('data-name', 'DESENHO.dxf');
    expect(screen.queryByTestId('stub-pdf-viewer')).not.toBeInTheDocument();
    expect(screen.queryByTestId('open-revision-compare')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Ver ficha completa/ })).toHaveAttribute(
      'href',
      '/documentos/10'
    );

    await userEvent.setup().click(screen.getByRole('button', { name: /Fechar/ }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('usa iframe como fallback para formatos não suportados pelo viewer nativo', async () => {
    render(
      <DocumentViewer
        isOpen
        onClose={vi.fn()}
        fileUrl="https://cdn/contrato.docx"
        fileName="contrato.docx"
      />
    );

    const iframe = screen.getByTitle('Visualizando contrato.docx');
    expect(iframe).toHaveAttribute(
      'src',
      'https://cdn/contrato.docx#toolbar=0&navpanes=0&scrollbar=1'
    );
    expect(screen.queryByTestId('stub-pdf-viewer')).not.toBeInTheDocument();
    expect(screen.queryByTestId('stub-dxf-viewer')).not.toBeInTheDocument();
    expect(screen.getByTestId('viewer-area-other')).toBeInTheDocument();
  });

  it('retorna vazio quando fechado ou sem URL', () => {
    const { container, rerender } = render(
      <DocumentViewer isOpen={false} onClose={vi.fn()} fileUrl={r1.filePath} fileName="R1" />
    );
    expect(container).toBeEmptyDOMElement();

    rerender(<DocumentViewer isOpen onClose={vi.fn()} fileUrl={null} fileName="R1" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('permite recolher e expandir o dock lateral', async () => {
    const user = userEvent.setup();
    render(
      <DocumentViewer
        isOpen
        onClose={vi.fn()}
        fileUrl="https://cdn/contrato.docx"
        fileName="contrato.docx"
        document={document}
        allRevisions={[r0, r1]}
      />
    );

    expect(screen.getByText('PLT — Planta')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Recolher/ }));
    expect(screen.queryByText('PLT — Planta')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Expandir/ }));
    expect(screen.getByText('PLT — Planta')).toBeInTheDocument();
  });
});
