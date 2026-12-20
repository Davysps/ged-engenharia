import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { UploadForm } from '../../src/features/documents/components/UploadForm';
import type { DocumentType } from '../../src/features/documentTypes/types/documentType.types';

const mocks = vi.hoisted(() => ({
  fetchWorkPackages: vi.fn(),
  fetchDisciplines: vi.fn(),
  fetchDocumentTypes: vi.fn(),
  submitDocument: vi.fn(),
}));

const documentTypes: DocumentType[] = [
  {
    id: 1,
    contractId: 1,
    nome: 'Planta',
    codigo: 'PLT',
    descricao: null,
    numberingPattern: '{DISC}-{PROJ}-{TIPO}-{SEQ:04d}',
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
        nome: 'Classe',
        key: 'classe',
        tipo: 'enum',
        obrigatorio: false,
        opcoes: ['A', 'B'],
        ordem: 1,
      },
      {
        id: 13,
        documentTypeId: 1,
        nome: 'Crítico',
        key: 'critico',
        tipo: 'boolean',
        obrigatorio: false,
        opcoes: [],
        ordem: 2,
      },
    ],
  },
  {
    id: 2,
    contractId: 1,
    nome: 'Isométrico Inativo',
    codigo: 'ISO',
    descricao: null,
    numberingPattern: '{TIPO}-{SEQ}',
    format: 'A1',
    metadataSchema: null,
    isActive: false,
    createdAt: '2026-12-19T00:00:00.000Z',
    updatedAt: '2026-12-19T00:00:00.000Z',
    fields: [],
  },
];

vi.mock('../../src/contexts/ContractContext', () => ({
  useContract: () => ({ contract: { id: '1', name: 'Contrato VALE' } }),
}));
vi.mock('../../src/features/planning/hooks/usePlanning', () => ({
  usePlanning: () => ({ workPackages: [], fetchWorkPackages: mocks.fetchWorkPackages }),
}));
vi.mock('../../src/features/management/hooks/useDisciplines', () => ({
  useDisciplines: () => ({ disciplines: [], fetchDisciplines: mocks.fetchDisciplines }),
}));
vi.mock('../../src/features/documentTypes/hooks/useDocumentTypes', () => ({
  useDocumentTypes: () => ({
    documentTypes,
    fetchDocumentTypes: mocks.fetchDocumentTypes,
  }),
}));
vi.mock('../../src/features/documents/services/document.service', () => ({
  documentService: { submitDocument: mocks.submitDocument },
}));

describe('UploadForm — integração com Tipos de Documento (Fase 3.5)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.submitDocument.mockResolvedValue({ revisions: [] });
  });

  it('lista apenas tipos ativos e herda o formato do tipo selecionado', async () => {
    const user = userEvent.setup();
    render(<UploadForm isOpen onClose={vi.fn()} />);

    const select = screen.getByLabelText('Tipo de Documento');
    expect(screen.getByRole('option', { name: 'PLT — Planta' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Isométrico Inativo/ })).not.toBeInTheDocument();

    await user.selectOptions(select, '1');

    expect(screen.getByText(/Formato herdado do tipo:/)).toBeInTheDocument();
    expect(screen.getByLabelText('Formato da Revisão R0')).toHaveValue('A2');
    expect(screen.getByRole('heading', { name: 'Metadados do Tipo: Planta' })).toBeInTheDocument();
    expect(screen.getByLabelText(/Sistema/)).toBeInTheDocument();
    expect(screen.getByLabelText('Classe')).toBeInTheDocument();
    expect(screen.getByLabelText('Crítico')).toBeInTheDocument();
  });

  it('envia tipo, metadata dinâmica e formato ao registrar documento sem arquivo', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<UploadForm isOpen onClose={onClose} />);

    await user.selectOptions(screen.getByLabelText('Tipo de Documento'), '1');
    await user.type(screen.getByLabelText(/Sistema/), 'Hidráulica');
    await user.selectOptions(screen.getByLabelText('Classe'), 'B');
    await user.click(screen.getByLabelText('Crítico'));
    await user.type(screen.getByLabelText('Título do Arquivo'), 'Planta de tubulação');

    await user.click(screen.getByRole('button', { name: 'Criar Esqueleto (Sem Arquivo)' }));

    await waitFor(() => expect(mocks.submitDocument).toHaveBeenCalledTimes(1));
    expect(mocks.submitDocument).toHaveBeenCalledWith(
      null,
      {
        contractId: 1,
        codigoDocumento: undefined,
        titulo: 'Planta de tubulação',
        workPackageId: null,
        contractDisciplineId: null,
        documentTypeId: 1,
        format: 'A2',
        metadata: { sistema: 'Hidráulica', classe: 'B', critico: true },
      },
      expect.any(Function)
    );
  });

  it('bloqueia envio com metadados obrigatórios ausentes ou inválidos', async () => {
    const user = userEvent.setup();
    render(<UploadForm isOpen onClose={vi.fn()} />);

    await user.selectOptions(screen.getByLabelText('Tipo de Documento'), '1');
    await user.type(screen.getByLabelText('Título do Arquivo'), 'Planta de tubulação');
    await user.click(screen.getByRole('button', { name: 'Criar Esqueleto (Sem Arquivo)' }));

    expect(await screen.findByText('O campo "Sistema" é obrigatório.')).toBeInTheDocument();
    expect(
      screen.getByText('Corrija os metadados destacados antes de enviar.')
    ).toBeInTheDocument();
    expect(mocks.submitDocument).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText(/Sistema/), 'Hidráulica');
    expect(screen.queryByText('O campo "Sistema" é obrigatório.')).not.toBeInTheDocument();
  });

  it('exige código ou tipo quando nenhum tipo é selecionado', async () => {
    const user = userEvent.setup();
    render(<UploadForm isOpen onClose={vi.fn()} />);

    await user.type(screen.getByLabelText('Título do Arquivo'), 'Documento avulso');
    await user.click(screen.getByRole('button', { name: 'Criar Esqueleto (Sem Arquivo)' }));

    expect(
      await screen.findByText(
        'Informe o código do documento ou selecione um tipo para gerar a numeração automaticamente.'
      )
    ).toBeInTheDocument();
    expect(mocks.submitDocument).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText('Cód. Documento'), 'VALE-GERAL-0001');
    await user.click(screen.getByRole('button', { name: 'Criar Esqueleto (Sem Arquivo)' }));

    await waitFor(() => expect(mocks.submitDocument).toHaveBeenCalledTimes(1));
    expect(mocks.submitDocument).toHaveBeenCalledWith(
      null,
      expect.objectContaining({
        codigoDocumento: 'VALE-GERAL-0001',
        documentTypeId: null,
      }),
      expect.any(Function)
    );
  });

  it('limpa metadados e formato ao remover o tipo selecionado', async () => {
    const user = userEvent.setup();
    render(<UploadForm isOpen onClose={vi.fn()} />);

    await user.selectOptions(screen.getByLabelText('Tipo de Documento'), '1');
    await user.type(screen.getByLabelText(/Sistema/), 'Elétrica');
    await user.selectOptions(screen.getByLabelText('Tipo de Documento'), '');

    expect(screen.queryByLabelText(/Sistema/)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Formato da Revisão R0')).toHaveValue('');

    await user.selectOptions(screen.getByLabelText('Tipo de Documento'), '1');
    expect(screen.getByLabelText(/Sistema/)).toHaveValue('');
  });

  it('exibe erro retornado pelo backend no registro', async () => {
    const user = userEvent.setup();
    mocks.submitDocument.mockRejectedValueOnce({
      response: { data: { error: 'Tipo de documento inativo.' } },
    });
    render(<UploadForm isOpen onClose={vi.fn()} />);

    await user.selectOptions(screen.getByLabelText('Tipo de Documento'), '1');
    await user.type(screen.getByLabelText(/Sistema/), 'Civil');
    await user.type(screen.getByLabelText('Título do Arquivo'), 'Planta');
    await user.click(screen.getByRole('button', { name: 'Criar Esqueleto (Sem Arquivo)' }));

    expect(await screen.findByText('Tipo de documento inativo.')).toBeInTheDocument();
  });

  it('envia arquivo selecionado pelo fluxo de upload', async () => {
    const user = userEvent.setup();
    render(<UploadForm isOpen onClose={vi.fn()} />);

    const file = new File(['%PDF-1.7'], 'planta.pdf', { type: 'application/pdf' });
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file] } });

    await user.type(screen.getByLabelText('Cód. Documento'), 'VALE-CIV-0002');
    await user.type(screen.getByLabelText('Título do Arquivo'), 'Planta Baixa');
    await user.selectOptions(screen.getByLabelText('Formato da Revisão R0'), 'A1');

    await user.click(screen.getByRole('button', { name: 'Arquivar no S3' }));

    await waitFor(() => expect(mocks.submitDocument).toHaveBeenCalledTimes(1));
    expect(mocks.submitDocument).toHaveBeenCalledWith(
      file,
      expect.objectContaining({
        codigoDocumento: 'VALE-CIV-0002',
        format: 'A1',
      }),
      expect.any(Function)
    );
  });
});
