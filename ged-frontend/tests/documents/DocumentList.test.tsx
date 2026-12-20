import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { DocumentList } from '../../src/features/documents/components/DocumentList';
import type { DocumentListItem } from '../../src/features/documents/types/document.types';

const state = vi.hoisted(() => ({
  documents: [] as DocumentListItem[],
  filters: { busca: '', disciplinaId: '', pacoteId: '' },
  contractId: 0,
}));

const mocks = vi.hoisted(() => ({
  refetch: vi.fn(),
  fetchWorkPackages: vi.fn(),
  fetchDisciplines: vi.fn(),
  useDocumentsQuery: vi.fn(),
}));

vi.mock('../../src/contexts/ContractContext', () => ({
  useContract: () => ({
    contract: { id: '42', name: 'Contrato 42', status: 'Ativo' },
    role: 'GESTOR',
    isLoading: false,
    error: null,
  }),
}));

vi.mock('../../src/hooks/usePermissions', () => ({
  usePermissions: () => ({
    canCreateDocument: true,
    canUploadRevision: true,
    canEmitTransmittal: true,
  }),
}));

vi.mock('../../src/features/planning/hooks/usePlanning', () => ({
  usePlanning: () => ({
    workPackages: [{ id: 7, nome: 'PAC-01' }],
    fetchWorkPackages: mocks.fetchWorkPackages,
  }),
}));

vi.mock('../../src/features/management/hooks/useDisciplines', () => ({
  useDisciplines: () => ({
    disciplines: [{ id: 5, nome: 'Civil', codigo: 'CIV' }],
    fetchDisciplines: mocks.fetchDisciplines,
  }),
}));

vi.mock('../../src/features/documents/hooks/useDocumentsQuery', () => ({
  useDocumentsQuery: (contractId: number, filters: typeof state.filters) => {
    state.contractId = contractId;
    state.filters = filters;
    return mocks.useDocumentsQuery(contractId, filters);
  },
}));

vi.mock('../../src/features/documents/components/UploadForm', () => ({
  UploadForm: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div data-testid="stub-upload-form" /> : null,
}));

vi.mock('../../src/features/documents/components/DocumentViewer', () => ({
  DocumentViewer: ({ isOpen, fileName }: { isOpen: boolean; fileName: string }) =>
    isOpen ? <div data-testid="stub-document-viewer">{fileName}</div> : null,
}));

vi.mock('../../src/features/documents/components/RevisionUploadForm', () => ({
  RevisionUploadForm: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div data-testid="stub-revision-upload" /> : null,
}));

vi.mock('../../src/features/documents/components/RevisionHistoryModal', () => ({
  RevisionHistoryModal: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div data-testid="stub-history-modal" /> : null,
}));

vi.mock('../../src/features/transmittals/components/EmitirGrdModal', () => ({
  EmitirGrdModal: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div data-testid="stub-grd-modal" /> : null,
}));

vi.mock('../../src/features/documents/mdr/components/MdrModal', () => ({
  MdrModal: (props: {
    contractId: number;
    documents: DocumentListItem[];
    disciplines: Array<{ id: number; nome: string; codigo: string }>;
    workPackages: Array<{ id: number; nome: string }>;
    onClose: () => void;
    onImported?: () => void;
  }) => (
    <div data-testid="stub-mdr-modal" data-contract={props.contractId} data-count={props.documents.length}>
      <span>{props.disciplines.map((item) => item.nome).join(',')}</span>
      <span>{props.workPackages.map((item) => item.nome).join(',')}</span>
      <button type="button" onClick={props.onImported}>
        Simular importação
      </button>
      <button type="button" onClick={props.onClose}>
        Fechar MDR stub
      </button>
    </div>
  ),
}));

const documentsFixture: DocumentListItem[] = [
  {
    id: 1,
    codigoDocumento: 'ACAO-001',
    titulo: 'Ação de Controle',
    contractDiscipline: { id: 5, nome: 'Civil', codigo: 'CIV' },
    workPackage: { id: 7, nome: 'PAC-01' },
    documentType: { id: 1, codigo: 'PLT', nome: 'Planta', format: 'A2' },
    revisions: [
      {
        id: 11,
        versionLabel: 'R0',
        filePath: 'https://cdn/acao.pdf',
        createdAt: '2026-12-18T10:00:00.000Z',
        status: 'APROVADO',
      },
    ],
  },
  {
    id: 2,
    codigoDocumento: 'PLT-002',
    titulo: 'Planta baixa',
    contractDiscipline: null,
    workPackage: null,
    revisions: [],
  },
];

describe('DocumentList — busca full-text, destaque e MDR 2.0 (Fase 3.6)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.documents = documentsFixture;
    state.filters = { busca: '', disciplinaId: '', pacoteId: '' };
    state.contractId = 0;
    mocks.useDocumentsQuery.mockReturnValue({
      data: state.documents,
      isLoading: false,
      isFetching: false,
      refetch: mocks.refetch,
    });
  });

  it('aplica debounce na busca, exibe banner e destaca ocorrências tolerantes a acentos', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <DocumentList />
      </MemoryRouter>
    );

    expect(mocks.fetchWorkPackages).toHaveBeenCalledTimes(1);
    expect(mocks.fetchDisciplines).toHaveBeenCalledTimes(1);
    expect(screen.getByText('2 documentos')).toBeInTheDocument();
    expect(screen.getByText('Aprovado')).toBeInTheDocument();
    expect(screen.getByText('Sem arquivo')).toBeInTheDocument();
    expect(screen.queryByTestId('search-mode-banner')).not.toBeInTheDocument();

    await user.type(screen.getByLabelText('Buscar documentos'), 'acao');

    await waitFor(() =>
      expect(screen.getByTestId('search-mode-banner')).toHaveTextContent(
        /Busca full-text ativa para .acao./
      )
    );
    expect(state.filters).toEqual({ busca: 'acao', disciplinaId: '', pacoteId: '' });
    expect(mocks.useDocumentsQuery).toHaveBeenLastCalledWith(42, {
      busca: 'acao',
      disciplinaId: '',
      pacoteId: '',
    });

    const marks = screen.getAllByTestId('search-highlight');
    expect(marks).toHaveLength(2);
    expect(marks.map((mark) => mark.textContent)).toEqual(['ACAO', 'Ação']);
    expect(screen.getByTestId('search-mode-banner')).toHaveTextContent('2 resultados');

    // Limpar filtros volta ao estado inicial e remove o banner após o debounce
    await user.click(screen.getByRole('button', { name: 'Limpar' }));
    await waitFor(() => expect(screen.queryByTestId('search-mode-banner')).not.toBeInTheDocument());
    await waitFor(() => expect(state.filters.busca).toBe(''));
    expect(screen.queryAllByTestId('search-highlight')).toHaveLength(0);
    expect(screen.getByLabelText('Buscar documentos')).toHaveValue('');
  });

  it('combina filtros de disciplina e pacote com a busca e mostra estado vazio', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <DocumentList />
      </MemoryRouter>
    );

    await user.selectOptions(screen.getByDisplayValue('Todas as disciplinas'), '5');
    await user.selectOptions(screen.getByDisplayValue('Todos os pacotes'), '7');
    expect(state.filters).toEqual({ busca: '', disciplinaId: '5', pacoteId: '7' });
    expect(screen.getByRole('button', { name: 'Limpar' })).toBeInTheDocument();

    state.documents = [];
    mocks.useDocumentsQuery.mockReturnValue({
      data: [],
      isLoading: false,
      isFetching: true,
      refetch: mocks.refetch,
    });

    // Força re-render com uma nova digitação (o componente assina os filtros)
    await user.type(screen.getByLabelText('Buscar documentos'), 'x');
    await waitFor(() =>
      expect(screen.getByText('Nenhum resultado encontrado')).toBeInTheDocument()
    );
    expect(screen.getByText('Sincronizando...')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByTestId('search-mode-banner')).toHaveTextContent('0 resultados')
    );
  });

  it('abre o modal MDR 2.0 com o contexto do contrato e atualiza o acervo ao importar', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <DocumentList />
      </MemoryRouter>
    );

    const mdrButton = screen.getByRole('button', { name: /MDR 2\.0/ });
    await user.click(mdrButton);

    const modal = screen.getByTestId('stub-mdr-modal');
    expect(modal).toHaveAttribute('data-contract', '42');
    expect(modal).toHaveAttribute('data-count', '2');
    expect(within(modal).getByText('Civil')).toBeInTheDocument();
    expect(within(modal).getByText('PAC-01')).toBeInTheDocument();

    await user.click(within(modal).getByRole('button', { name: 'Simular importação' }));
    expect(mocks.refetch).toHaveBeenCalledTimes(1);

    await user.click(within(modal).getByRole('button', { name: 'Fechar MDR stub' }));
    expect(screen.queryByTestId('stub-mdr-modal')).not.toBeInTheDocument();
  });

  it('abre ações da linha: visualizador, histórico, detalhes e nova revisão', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <DocumentList />
      </MemoryRouter>
    );

    const rowButtons = screen.getAllByTitle('Mais ações');
    expect(rowButtons).toHaveLength(2);

    await user.click(rowButtons[0]!);
    expect(screen.getByRole('button', { name: /Visualizar Documento/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Histórico de Versões/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Subir Nova Rev/ })).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'ACAO-001' })
    ).toHaveAttribute('href', '/contracts/42/documents/1');

    await user.click(screen.getByRole('button', { name: /Visualizar Documento/ }));
    expect(screen.getByTestId('stub-document-viewer')).toHaveTextContent('ACAO-001 - R0');

    await user.click(screen.getAllByTitle('Mais ações')[0]!);
    await user.click(screen.getByRole('button', { name: /Histórico de Versões/ }));
    expect(screen.getByTestId('stub-history-modal')).toBeInTheDocument();

    await user.click(screen.getAllByTitle('Mais ações')[0]!);
    await user.click(screen.getByRole('button', { name: /Subir Nova Rev/ }));
    expect(screen.getByTestId('stub-revision-upload')).toBeInTheDocument();

    await user.click(screen.getAllByTitle('Mais ações')[0]!);
    await user.click(screen.getByRole('button', { name: /Detalhes \(Single Source of Truth\)/ }));
    expect(screen.queryByRole('button', { name: /Subir Nova Rev/ })).not.toBeInTheDocument();
  });

  it('seleciona linhas para ações em lote e abre a emissão de GRD', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <DocumentList />
      </MemoryRouter>
    );

    const rowCheckboxes = screen.getAllByRole('checkbox');
    await user.click(rowCheckboxes[1]!);
    expect(screen.getByText('1 documento selecionado')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Emitir GRD/ }));
    expect(screen.getByTestId('stub-grd-modal')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Limpar seleção' }));
    expect(screen.queryByText('1 documento selecionado')).not.toBeInTheDocument();
  });

  it('abre o formulário de upload de documento pelo botão Novo Documento', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <DocumentList />
      </MemoryRouter>
    );

    await user.click(screen.getByRole('button', { name: /Novo Documento \(R0\)/ }));
    expect(screen.getByTestId('stub-upload-form')).toBeInTheDocument();
  });
});
