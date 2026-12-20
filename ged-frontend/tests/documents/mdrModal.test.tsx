import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MdrModal } from '../../src/features/documents/mdr/components/MdrModal';
import { MDR_CORE_FIELD_LABELS } from '../../src/features/documents/mdr/lib/mdr';
import type { DocumentType } from '../../src/features/documentTypes/types/documentType.types';
import type {
  DocumentDetail,
  DocumentListItem,
} from '../../src/features/documents/types/document.types';

const mocks = vi.hoisted(() => ({
  writeXlsxFile: vi.fn(),
  toFile: vi.fn(),
  readSheet: vi.fn(),
  listByContract: vi.fn(),
  getById: vi.fn(),
  createDocument: vi.fn(),
  fetchDocumentTypes: vi.fn(),
  documentTypes: [] as DocumentType[],
}));

vi.mock('write-excel-file/browser', () => ({
  default: mocks.writeXlsxFile,
}));

vi.mock('read-excel-file/browser', () => ({
  readSheet: mocks.readSheet,
}));

vi.mock('../../src/features/documents/services/document.service', () => ({
  documentService: {
    listByContract: mocks.listByContract,
    getById: mocks.getById,
    createDocument: mocks.createDocument,
  },
}));

vi.mock('../../src/features/documentTypes/hooks/useDocumentTypes', () => ({
  useDocumentTypes: () => ({
    documentTypes: mocks.documentTypes,
    isLoading: false,
    error: null,
    fetchDocumentTypes: mocks.fetchDocumentTypes,
    createDocumentType: vi.fn(),
    updateDocumentType: vi.fn(),
    deleteDocumentType: vi.fn(),
  }),
}));

const plantaType: DocumentType = {
  id: 1,
  contractId: 10,
  nome: 'Planta',
  codigo: 'PLT',
  descricao: null,
  numberingPattern: '{DISC}-{TIPO}-{SEQ:04d}',
  format: 'A2',
  metadataSchema: null,
  isActive: true,
  createdAt: '2026-12-19T00:00:00.000Z',
  updatedAt: '2026-12-19T00:00:00.000Z',
  fields: [
    {
      id: 11,
      documentTypeId: 1,
      nome: 'Sistema',
      key: 'sistema',
      tipo: 'string',
      obrigatorio: true,
      opcoes: [],
      ordem: 0,
    },
    {
      id: 12,
      documentTypeId: 1,
      nome: 'Pressão',
      key: 'pressao',
      tipo: 'number',
      obrigatorio: false,
      opcoes: [],
      ordem: 1,
    },
  ],
};

const disciplines = [
  { id: 5, nome: 'Civil', codigo: 'CIV' },
  { id: 6, nome: 'Elétrica', codigo: 'ELE' },
];
const workPackages = [{ id: 7, nome: 'PAC-01' }];

const listDoc1: DocumentListItem = {
  id: 1,
  codigoDocumento: 'PLT-001',
  titulo: 'Planta Geral',
  contractDiscipline: { id: 5, nome: 'Civil', codigo: 'CIV' },
  workPackage: { id: 7, nome: 'PAC-01' },
  documentType: { id: 1, codigo: 'PLT', nome: 'Planta', format: 'A2' },
  revisions: [
    {
      id: 11,
      versionLabel: 'R0',
      filePath: 'https://cdn/planta.pdf',
      createdAt: '2026-12-18T10:00:00.000Z',
      status: 'EM_REVISAO',
    },
  ],
};

const listDoc2: DocumentListItem = {
  ...listDoc1,
  id: 2,
  codigoDocumento: 'PLT-002',
  titulo: 'Planta de fallback',
  revisions: [],
};

const detailDoc1: DocumentDetail = {
  id: 1,
  codigoDocumento: 'PLT-001',
  titulo: 'Planta Geral',
  contractDiscipline: { id: 5, nome: 'Civil', codigo: 'CIV' },
  workPackage: { id: 7, nome: 'PAC-01' },
  documentType: plantaType,
  metadata: { sistema: 'Vapor', pressao: 12.5 },
  createdAt: '2026-12-18T10:00:00.000Z',
  contract: {
    id: 10,
    codigo: 'CT-10',
    nome: 'Contrato 10',
    client: { id: 3, nome: 'Cliente' },
  },
  createdBy: { nome: 'Engenheiro' },
  userRole: 'GESTOR',
  revisions: [
    {
      id: 11,
      documentId: 1,
      versionLabel: 'R1',
      filePath: 'https://cdn/planta.pdf',
      fileHash: 'hash',
      status: 'EM_REVISAO',
      createdAt: '2026-12-19T10:00:00.000Z',
      format: 'A3',
      approvalWorkflows: [{ status: 'APROVADO' } as never],
      transmittalItems: [],
    },
  ],
};

function renderModal(overrides?: {
  documents?: DocumentListItem[];
  onClose?: () => void;
  onImported?: () => void;
  contractId?: number;
}) {
  const onClose = overrides?.onClose ?? vi.fn();
  const onImported = overrides?.onImported ?? vi.fn();
  const utils = render(
    <MdrModal
      contractId={overrides?.contractId ?? 10}
      documents={overrides?.documents ?? []}
      disciplines={disciplines}
      workPackages={workPackages}
      onClose={onClose}
      onImported={onImported}
    />
  );
  return { ...utils, onClose, onImported };
}

async function waitForDocumentsLoaded() {
  await waitFor(() =>
    expect(screen.getByRole('button', { name: /Exportar MDR/ })).toBeEnabled()
  );
}

function xlsxFile(name: string): File {
  return new File(['conteudo'], name, {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

describe('MdrModal — exportação MDR 2.0 (Fase 3.6)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.documentTypes = [plantaType];
    mocks.writeXlsxFile.mockImplementation(() => ({ toFile: mocks.toFile }));
    mocks.toFile.mockResolvedValue(undefined);
    mocks.listByContract.mockResolvedValue([]);
  });

  it('exporta MDR com colunas configuráveis, metadados dinâmicos e fallback parcial', async () => {
    const user = userEvent.setup();
    mocks.listByContract.mockResolvedValue([listDoc1, listDoc2]);
    mocks.getById.mockImplementation((id: number) =>
      id === 1 ? Promise.resolve(detailDoc1) : Promise.reject(new Error('Ficha indisponível.'))
    );

    const { onClose } = renderModal();
    expect(screen.getByTestId('mdr-modal')).toBeInTheDocument();
    expect(mocks.fetchDocumentTypes).toHaveBeenCalledTimes(1);
    await waitForDocumentsLoaded();

    // Desmarca uma coluna e reativa para exercitar a seleção de colunas
    const revisaoCheckbox = screen.getByRole('checkbox', { name: 'Revisão Atual' });
    await user.click(revisaoCheckbox);
    expect(revisaoCheckbox).not.toBeChecked();
    await user.click(revisaoCheckbox);
    expect(revisaoCheckbox).toBeChecked();

    await user.click(
      screen.getByRole('checkbox', {
        name: /Incluir metadados dinâmicos preenchidos/,
      })
    );

    await user.click(screen.getByRole('button', { name: /Exportar MDR \(\.xlsx\)/ }));

    expect(await screen.findByRole('status')).toHaveTextContent(
      'MDR exportado com 2 documento(s) e 11 coluna(s) (1 ficha(s) usaram dados parciais).'
    );

    expect(mocks.listByContract).toHaveBeenCalledWith(10);
    expect(mocks.getById).toHaveBeenCalledWith(1);
    expect(mocks.getById).toHaveBeenCalledWith(2);

    expect(mocks.writeXlsxFile).toHaveBeenCalledTimes(1);
    const [sheetRows, options] = mocks.writeXlsxFile.mock.calls[0] as [
      Array<Array<{ value: string }>>,
      { sheet: string; columns: Array<{ width: number }> },
    ];
    const headers = sheetRows[0]!.map((cell) => cell.value);
    expect(headers).toEqual([
      'Código do Documento',
      'Título',
      'Disciplina',
      'Pacote',
      'Tipo de Documento',
      'Formato',
      'Revisão Atual',
      'Status do Workflow',
      'Data da Última Revisão',
      'Pressão',
      'Sistema',
    ]);
    expect(sheetRows).toHaveLength(3);

    const row1 = sheetRows[1] as unknown as unknown[];
    expect(row1[0]).toBe('PLT-001');
    expect(row1[1]).toBe('Planta Geral');
    expect(row1[2]).toBe('Civil');
    expect(row1[3]).toBe('PAC-01');
    expect(row1[4]).toBe('PLT — Planta');
    expect(row1[5]).toBe('A3');
    expect(row1[6]).toBe('R1');
    expect(row1[7]).toBe('APROVADO');
    expect(row1[9]).toBe(12.5);
    expect(row1[10]).toBe('Vapor');

    const row2 = sheetRows[2] as unknown as unknown[];
    expect(row2[0]).toBe('PLT-002');
    expect(row2[1]).toBe('Planta de fallback');

    expect(options.sheet).toBe('MDR');
    expect(options.columns).toHaveLength(11);
    expect(options.columns[1]).toEqual({ width: 48 });
    expect(mocks.toFile).toHaveBeenCalledWith(
      expect.stringMatching(/^MDR_Contrato_10_\d{4}-\d{2}-\d{2}\.xlsx$/)
    );

    await user.click(screen.getByRole('button', { name: 'Fechar MDR' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('valida ausência de colunas selecionadas e exibe erro da geração', async () => {
    const user = userEvent.setup();
    renderModal();
    await waitForDocumentsLoaded();

    for (const label of Object.values(MDR_CORE_FIELD_LABELS)) {
      await user.click(screen.getByRole('checkbox', { name: label }));
    }
    await user.click(screen.getByRole('button', { name: /Exportar MDR \(\.xlsx\)/ }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Selecione ao menos uma coluna para exportar.'
    );
    expect(mocks.writeXlsxFile).not.toHaveBeenCalled();

    // Reativa todas as colunas e força erro na geração do arquivo
    for (const label of Object.values(MDR_CORE_FIELD_LABELS)) {
      await user.click(screen.getByRole('checkbox', { name: label }));
    }
    mocks.toFile.mockRejectedValueOnce(new Error('Falha ao salvar planilha.'));
    await user.click(screen.getByRole('button', { name: /Exportar MDR \(\.xlsx\)/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Falha ao salvar planilha.');
  });

  it('mostra banner de erro quando a listagem completa falha e usa os documentos recebidos', async () => {
    mocks.listByContract.mockRejectedValueOnce(new Error('Listagem indisponível.'));
    renderModal({ documents: [listDoc1] });

    expect(
      await screen.findByText(/Listagem indisponível\. Exibindo os documentos já carregados/)
    ).toBeInTheDocument();
    expect(screen.getByText(/1 documento\(s\) no contrato/)).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Exportar MDR/ })).toBeEnabled()
    );
  });
});

describe('MdrModal — importação MDR 2.0 (Fase 3.6)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.documentTypes = [plantaType];
    mocks.writeXlsxFile.mockImplementation(() => ({ toFile: mocks.toFile }));
    mocks.toFile.mockResolvedValue(undefined);
    mocks.listByContract.mockResolvedValue([]);
  });

  it('baixa modelo com campos do documento e metadados dinâmicos', async () => {
    const user = userEvent.setup();
    renderModal();
    await waitForDocumentsLoaded();

    await user.click(screen.getByRole('tab', { name: /Importar/ }));
    expect(screen.getByTestId('mdr-import-panel')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Baixar modelo/ }));

    await waitFor(() => expect(mocks.writeXlsxFile).toHaveBeenCalledTimes(1));
    const [rows, options] = mocks.writeXlsxFile.mock.calls[0] as [
      Array<Array<{ value: string; type: unknown }>>,
      { sheet: string },
    ];
    expect(rows[0]!.map((cell) => cell.value)).toEqual([
      'Código do Documento',
      'Título',
      'Disciplina',
      'Pacote',
      'Tipo de Documento',
      'Formato',
      'Pressão',
      'Sistema',
    ]);
    expect(rows[0]![0]!.type).toBe(String);
    expect(options.sheet).toBe('MDR');
    expect(mocks.toFile).toHaveBeenCalledWith(
      expect.stringMatching(/^Modelo_Importacao_MDR_\d{4}-\d{2}-\d{2}\.xlsx$/)
    );

    mocks.toFile.mockRejectedValueOnce(new Error('Sem permissão de download.'));
    await user.click(screen.getByRole('button', { name: /Baixar modelo/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Sem permissão de download.');
  });

  it('lê planilha, detecta mapeamento, valida preview e importa documentos casca', async () => {
    const user = userEvent.setup();
    const onImported = vi.fn();
    mocks.readSheet.mockResolvedValueOnce([
      ['Código do Documento', 'Título', 'Tipo de Documento', 'Sistema', 'Observação'],
      ['PLT-001', 'Planta A', 'Planta', 'Vapor', 'ignorar'],
      ['PLT-002', 'Planta B', 'Planta', 'Água', 'ignorar'],
      ['PLT-003', '', 'Planta', 'Gás', 'linha inválida sem título'],
    ]);
    mocks.createDocument
      .mockResolvedValueOnce({
        id: 101,
        codigoDocumento: 'PLT-001',
        titulo: 'Planta A',
        revisions: [],
      })
      .mockRejectedValueOnce(new Error('Código já utilizado no contrato.'));
    mocks.listByContract.mockResolvedValue([
      { ...listDoc1, codigoDocumento: 'PLT-000', titulo: 'Documento existente' },
    ]);

    renderModal({ onImported });
    await waitForDocumentsLoaded();
    await user.click(screen.getByRole('tab', { name: /Importar/ }));

    fireEvent.change(screen.getByLabelText('Selecionar planilha MDR (.xlsx)'), {
      target: { files: [xlsxFile('mdr.xlsx')] },
    });

    expect(await screen.findByText('Mapeamento de colunas')).toBeInTheDocument();
    expect(mocks.readSheet).toHaveBeenCalledWith(expect.any(File));
    expect(screen.getByText(/Arquivo:/)).toBeInTheDocument();
    expect(screen.getByText('mdr.xlsx')).toBeInTheDocument();
    expect(screen.getByText('2 válida(s)')).toBeInTheDocument();
    expect(screen.getByText('1 com erro(s)')).toBeInTheDocument();

    const validRow = screen.getByTestId('mdr-preview-row-2');
    expect(within(validRow).getByText('PLT-001')).toBeInTheDocument();
    expect(within(validRow).getByText('PLT — Planta')).toBeInTheDocument();
    expect(within(validRow).getByText('Válida')).toBeInTheDocument();

    const invalidRow = screen.getByTestId('mdr-preview-row-4');
    expect(within(invalidRow).getByText('Título é obrigatório.')).toBeInTheDocument();

    // Coluna desconhecida foi ignorada automaticamente
    expect(screen.getByLabelText('Mapear coluna Observação')).toHaveValue('ignore');
    expect(screen.getByLabelText('Mapear coluna Tipo de Documento')).toHaveValue(
      'core:tipoDocumento'
    );
    expect(screen.getByLabelText('Mapear coluna Sistema')).toHaveValue('metadata:sistema');

    await user.click(screen.getByRole('button', { name: 'Importar 2 documento(s)' }));

    expect(await screen.findByText('Resultado da importação')).toBeInTheDocument();
    expect(mocks.createDocument).toHaveBeenCalledTimes(2);
    expect(mocks.createDocument).toHaveBeenNthCalledWith(1, {
      contractId: 10,
      codigoDocumento: 'PLT-001',
      titulo: 'Planta A',
      documentTypeId: 1,
      format: 'A2',
      metadata: { sistema: 'Vapor' },
    });
    expect(mocks.createDocument).toHaveBeenNthCalledWith(2, {
      contractId: 10,
      codigoDocumento: 'PLT-002',
      titulo: 'Planta B',
      documentTypeId: 1,
      format: 'A2',
      metadata: { sistema: 'Água' },
    });

    expect(screen.getByText(/Linha 2 ·/)).toHaveTextContent(
      /Linha 2 · PLT-001 — Documento criado com sucesso\./
    );
    expect(screen.getByText(/Linha 3 ·/)).toHaveTextContent(
      /Linha 3 · PLT-002 — Código já utilizado no contrato\./
    );
    expect(onImported).toHaveBeenCalledTimes(1);
    expect(mocks.listByContract).toHaveBeenCalledTimes(2);
  });

  it('atualiza o preview ao remapear colunas e desabilita importação sem linhas válidas', async () => {
    const user = userEvent.setup();
    mocks.readSheet.mockResolvedValueOnce([
      ['Código', 'Título', 'Tipo de Documento', 'Sistema'],
      ['PLT-010', 'Planta C', 'Planta', 'Vapor'],
    ]);

    renderModal();
    await waitForDocumentsLoaded();
    await user.click(screen.getByRole('tab', { name: /Importar/ }));
    fireEvent.change(screen.getByLabelText('Selecionar planilha MDR (.xlsx)'), {
      target: { files: [xlsxFile('mdr.xlsx')] },
    });

    expect(await screen.findByText('1 válida(s)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Importar 1 documento(s)' })).toBeEnabled();

    await user.selectOptions(screen.getByLabelText('Mapear coluna Sistema'), 'ignore');
    expect(await screen.findByText('0 válida(s)')).toBeInTheDocument();
    expect(
      screen.getByText('O campo "Sistema" é obrigatório.')
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Importar 0 documento(s)' })).toBeDisabled();

    await user.selectOptions(
      screen.getByLabelText('Mapear coluna Sistema'),
      'metadata:sistema'
    );
    expect(await screen.findByText('1 válida(s)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Importar 1 documento(s)' })).toBeEnabled();
  });

  it('mostra erros para planilha vazia, sem cabeçalhos e falha de leitura', async () => {
    const user = userEvent.setup();
    renderModal();
    await waitForDocumentsLoaded();
    await user.click(screen.getByRole('tab', { name: /Importar/ }));
    const input = screen.getByLabelText('Selecionar planilha MDR (.xlsx)');

    mocks.readSheet.mockResolvedValueOnce([]);
    fireEvent.change(input, { target: { files: [xlsxFile('vazia.xlsx')] } });
    expect(await screen.findByRole('alert')).toHaveTextContent('A planilha está vazia.');

    mocks.readSheet.mockResolvedValueOnce([['', '  ']]);
    fireEvent.change(input, { target: { files: [xlsxFile('sem-cabecalho.xlsx')] } });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'A primeira linha da planilha deve conter os cabeçalhos das colunas.'
    );

    mocks.readSheet.mockRejectedValueOnce(new Error('Arquivo corrompido'));
    fireEvent.change(input, { target: { files: [xlsxFile('corrompida.xlsx')] } });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Não foi possível ler a planilha .xlsx (Arquivo corrompido). Verifique o arquivo e tente novamente.'
    );

    mocks.readSheet.mockResolvedValueOnce([['Código', 'Título']]);
    fireEvent.change(input, { target: { files: [xlsxFile('sem-linhas.xlsx')] } });
    expect(await screen.findByText('Nenhuma linha de dados encontrada na planilha.')).toBeInTheDocument();
  });
});
