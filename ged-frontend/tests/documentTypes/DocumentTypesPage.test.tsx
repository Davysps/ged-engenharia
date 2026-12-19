import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DocumentTypesPage } from '../../src/features/documentTypes/pages/DocumentTypesPage';
import type { DocumentType } from '../../src/features/documentTypes/types/documentType.types';

const state = vi.hoisted(() => ({
  role: 'GESTOR',
  contract: { id: '1', name: 'Contrato Teste', status: 'Ativo' },
}));

const apiMock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));

vi.mock('../../src/contexts/ContractContext', () => ({
  useContract: () => ({
    contract: state.contract,
    role: state.role,
    isLoading: false,
    error: null,
  }),
}));

vi.mock('../../src/lib/axios', () => ({ api: apiMock }));

const pltType: DocumentType = {
  id: 1,
  contractId: 1,
  nome: 'Planta',
  codigo: 'PLT',
  descricao: 'Plantas gerais de engenharia',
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
      nome: 'Área',
      key: 'area',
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
  ],
};

const isoType: DocumentType = {
  ...pltType,
  id: 2,
  nome: 'Isométrico',
  codigo: 'ISO',
  descricao: null,
  numberingPattern: '{TIPO}-{SEQ}',
  format: 'A1',
  isActive: false,
  fields: [],
};

describe('DocumentTypesPage — gestão de tipos de documento (Fase 3.5)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.role = 'GESTOR';
    apiMock.get.mockResolvedValue({ data: { documentTypes: [pltType, isoType] } });
  });

  it('carrega e lista os tipos do contrato com numeração, formato e status', async () => {
    render(<DocumentTypesPage />);

    expect(await screen.findByText('Planta')).toBeInTheDocument();
    expect(apiMock.get).toHaveBeenCalledWith('/document-types', {
      params: { contractId: 1 },
    });
    expect(screen.getByText('PLT')).toBeInTheDocument();
    expect(screen.getByText('Isométrico')).toBeInTheDocument();
    expect(screen.getByText('ISO')).toBeInTheDocument();
    expect(screen.getByText('2 campos')).toBeInTheDocument();
    expect(screen.getByText('0 campos')).toBeInTheDocument();
    expect(screen.getByText('Ativo')).toBeInTheDocument();
    expect(screen.getByText('Inativo')).toBeInTheDocument();
    expect(screen.getByText(/Ex\.: CIV-PROJ-PLT-0001/)).toBeInTheDocument();
    expect(screen.getByText('A2 (420 × 594 mm)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Novo Tipo de Documento' })).toBeInTheDocument();
  });

  it('exibe estado vazio e erro de carregamento', async () => {
    apiMock.get.mockResolvedValueOnce({ data: { documentTypes: [] } });
    const { unmount } = render(<DocumentTypesPage />);

    expect(
      await screen.findByText('Nenhum tipo de documento cadastrado neste contrato.')
    ).toBeInTheDocument();
    unmount();

    apiMock.get.mockRejectedValueOnce(new Error('Falha ao listar tipos.'));
    render(<DocumentTypesPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Falha ao listar tipos.');
  });

  it('cria um tipo de documento com preview de numeração e campo dinâmico', async () => {
    const user = userEvent.setup();
    const created: DocumentType = {
      ...pltType,
      id: 3,
      nome: 'Especificação',
      codigo: 'ESP',
      descricao: 'Especificações técnicas',
      numberingPattern: '{DISC}-{TIPO}-{SEQ:03d}',
      format: 'A3',
      fields: [],
    };
    apiMock.post.mockResolvedValue({ data: created });

    render(<DocumentTypesPage />);
    await screen.findByText('Planta');

    await user.click(screen.getByRole('button', { name: 'Novo Tipo de Documento' }));
    expect(screen.getByRole('heading', { name: 'Novo Tipo de Documento' })).toBeInTheDocument();

    await user.type(screen.getByLabelText('Nome'), 'Especificação');
    await user.type(screen.getByLabelText('Código'), 'esp');
    await user.type(screen.getByLabelText('Descrição'), 'Especificações técnicas');
    fireEvent.change(screen.getByLabelText('Padrão de Numeração'), {
      target: { value: '{DISC}-{TIPO}-{SEQ:03d}' },
    });
    expect(screen.getByTestId('numbering-preview')).toHaveTextContent('CIV-ESP-001');
    await user.selectOptions(screen.getByLabelText('Formato Padrão'), 'A3');

    await user.click(screen.getByRole('button', { name: 'Adicionar Campo' }));
    const group = screen.getByRole('group', { name: 'Campo 1' });
    await user.type(within(group).getByLabelText('Nome'), 'Classe');
    await user.type(within(group).getByLabelText('Chave (key)'), 'classe');
    await user.selectOptions(within(group).getByLabelText('Tipo'), 'enum');
    await user.type(
      within(group).getByLabelText('Opções (separadas por vírgula)'),
      'Público, Restrito'
    );

    await user.click(screen.getByRole('button', { name: 'Criar Tipo de Documento' }));

    await waitFor(() => expect(apiMock.post).toHaveBeenCalledTimes(1));
    expect(apiMock.post).toHaveBeenCalledWith(
      '/document-types',
      expect.objectContaining({
        nome: 'Especificação',
        codigo: 'ESP',
        descricao: 'Especificações técnicas',
        numberingPattern: '{DISC}-{TIPO}-{SEQ:03d}',
        format: 'A3',
        isActive: true,
        metadataSchema: null,
        fields: [
          {
            nome: 'Classe',
            key: 'classe',
            tipo: 'enum',
            obrigatorio: false,
            ordem: 0,
            opcoes: ['Público', 'Restrito'],
          },
        ],
      }),
      { params: { contractId: 1 } }
    );

    expect(await screen.findByText('Especificação')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Novo Tipo de Documento' })).not.toBeInTheDocument();
  });

  it('edita um tipo existente via PATCH', async () => {
    const user = userEvent.setup();
    const updated = { ...pltType, nome: 'Planta Baixa' };
    apiMock.patch.mockResolvedValue({ data: updated });

    render(<DocumentTypesPage />);
    await screen.findByText('Planta');

    await user.click(screen.getByRole('button', { name: 'Editar tipo PLT' }));
    expect(screen.getByRole('heading', { name: 'Editar Tipo: PLT' })).toBeInTheDocument();
    expect(screen.getByLabelText('Nome', { selector: '#document-type-nome' })).toHaveValue('Planta');

    await user.clear(screen.getByLabelText('Nome', { selector: '#document-type-nome' }));
    await user.type(
      screen.getByLabelText('Nome', { selector: '#document-type-nome' }),
      'Planta Baixa'
    );
    await user.click(screen.getByRole('button', { name: 'Salvar Alterações' }));

    await waitFor(() => expect(apiMock.patch).toHaveBeenCalledTimes(1));
    expect(apiMock.patch).toHaveBeenCalledWith(
      '/document-types/1',
      expect.objectContaining({ nome: 'Planta Baixa', codigo: 'PLT' }),
      { params: { contractId: 1 } }
    );
    expect(await screen.findByText('Planta Baixa')).toBeInTheDocument();
  });

  it('remove um tipo após confirmação e exibe erro 409 quando está em uso', async () => {
    const user = userEvent.setup();
    const confirmSpy = vi.spyOn(window, 'confirm');
    apiMock.delete.mockResolvedValue({ data: pltType });

    render(<DocumentTypesPage />);
    await screen.findByText('Planta');

    confirmSpy.mockReturnValueOnce(false);
    await user.click(screen.getByRole('button', { name: 'Remover tipo PLT' }));
    expect(apiMock.delete).not.toHaveBeenCalled();

    confirmSpy.mockReturnValueOnce(true);
    await user.click(screen.getByRole('button', { name: 'Remover tipo PLT' }));
    await waitFor(() => expect(apiMock.delete).toHaveBeenCalledWith('/document-types/1', { params: { contractId: 1 } }));
    await waitFor(() => expect(screen.queryByText('Planta')).not.toBeInTheDocument());

    apiMock.delete.mockRejectedValueOnce(
      new Error('Este tipo de documento está vinculado a documentos existentes e não pode ser removido.')
    );
    confirmSpy.mockReturnValueOnce(true);
    await user.click(screen.getByRole('button', { name: 'Remover tipo ISO' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Este tipo de documento está vinculado a documentos existentes e não pode ser removido.'
    );
    expect(screen.getByText('Isométrico')).toBeInTheDocument();
    confirmSpy.mockRestore();
  });

  it('exibe erro da API ao tentar criar tipo e mantém o formulário aberto', async () => {
    const user = userEvent.setup();
    apiMock.post.mockRejectedValueOnce(new Error('Já existe um tipo com este código.'));

    render(<DocumentTypesPage />);
    await screen.findByText('Planta');
    await user.click(screen.getByRole('button', { name: 'Novo Tipo de Documento' }));

    await user.type(screen.getByLabelText('Nome'), 'Área');
    await user.type(screen.getByLabelText('Código'), 'AREA');
    await user.click(screen.getByRole('button', { name: 'Criar Tipo de Documento' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Já existe um tipo com este código.'
    );
    expect(screen.getByRole('heading', { name: 'Novo Tipo de Documento' })).toBeInTheDocument();
  });

  it('oculta ações de escrita para LEITOR e libera para DOC_CONTROL', async () => {
    state.role = 'LEITOR';
    const { unmount } = render(<DocumentTypesPage />);
    await screen.findByText('Planta');
    expect(screen.queryByRole('button', { name: 'Novo Tipo de Documento' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Editar tipo PLT' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remover tipo PLT' })).not.toBeInTheDocument();
    unmount();

    state.role = 'DOC_CONTROL';
    render(<DocumentTypesPage />);
    expect(await screen.findByRole('button', { name: 'Novo Tipo de Documento' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Editar tipo PLT' })).toBeInTheDocument();
  });
});
