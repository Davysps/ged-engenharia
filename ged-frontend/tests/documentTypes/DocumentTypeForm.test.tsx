import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DocumentTypeForm } from '../../src/features/documentTypes/components/DocumentTypeForm';
import type {
  DocumentType,
  DocumentTypeInput,
} from '../../src/features/documentTypes/types/documentType.types';

const existingType: DocumentType = {
  id: 5,
  contractId: 1,
  nome: 'Planta',
  codigo: 'PLT',
  descricao: 'Plantas gerais',
  numberingPattern: '{DISC}-{PROJ}-{TIPO}-{SEQ:04d}',
  format: 'A2',
  metadataSchema: { type: 'object' },
  isActive: true,
  createdAt: '2026-12-19T00:00:00.000Z',
  updatedAt: '2026-12-19T00:00:00.000Z',
  fields: [
    {
      id: 10,
      documentTypeId: 5,
      nome: 'Área',
      key: 'area',
      tipo: 'string',
      obrigatorio: true,
      opcoes: [],
      ordem: 0,
    },
  ],
};

describe('DocumentTypeForm — editor de tipos de documento (Fase 3.5)', () => {
  it('cria tipo com preview de numeração, formato e campos dinâmicos', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);

    render(<DocumentTypeForm onSave={onSave} />);

    expect(screen.getByTestId('numbering-preview')).toHaveTextContent('CIV-PROJ-TIPO-0001');

    await user.type(screen.getByLabelText('Nome'), 'Isométrico');
    await user.type(screen.getByLabelText('Código'), 'iso');
    expect(screen.getByLabelText('Código')).toHaveValue('ISO');
    expect(screen.getByTestId('numbering-preview')).toHaveTextContent('CIV-PROJ-ISO-0001');

    fireEvent.change(screen.getByLabelText('Padrão de Numeração'), {
      target: { value: '{DISC}-{TIPO}-{SEQ:03d}' },
    });
    expect(screen.getByTestId('numbering-preview')).toHaveTextContent('CIV-ISO-001');

    await user.selectOptions(screen.getByLabelText('Formato Padrão'), 'A1');
    await user.type(screen.getByLabelText('Descrição'), 'Desenhos isométricos de tubulação');

    await user.click(screen.getByRole('button', { name: 'Adicionar Campo' }));
    const group = screen.getByRole('group', { name: 'Campo 1' });
    await user.type(within(group).getByLabelText('Nome'), 'Classe');
    await user.type(within(group).getByLabelText('Chave (key)'), 'classe');
    await user.selectOptions(within(group).getByLabelText('Tipo'), 'enum');
    await user.type(
      within(group).getByLabelText('Opções (separadas por vírgula)'),
      'Público, Restrito'
    );
    await user.click(within(group).getByLabelText('Obrigatório'));

    await user.click(screen.getByRole('button', { name: 'Criar Tipo de Documento' }));

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    const payload = onSave.mock.calls[0]?.[0] as DocumentTypeInput;
    expect(payload).toEqual({
      nome: 'Isométrico',
      codigo: 'ISO',
      descricao: 'Desenhos isométricos de tubulação',
      numberingPattern: '{DISC}-{TIPO}-{SEQ:03d}',
      format: 'A1',
      isActive: true,
      metadataSchema: null,
      fields: [
        {
          nome: 'Classe',
          key: 'classe',
          tipo: 'enum',
          obrigatorio: true,
          ordem: 0,
          opcoes: ['Público', 'Restrito'],
        },
      ],
    });
  });

  it('bloqueia submissão com erros de validação e exibe alertas', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);

    render(<DocumentTypeForm onSave={onSave} />);

    fireEvent.change(screen.getByLabelText('Padrão de Numeração'), {
      target: { value: '{TIPO}' },
    });
    fireEvent.change(screen.getByLabelText('Schema de Metadados (JSON — opcional)'), {
      target: { value: '{ inválido' },
    });

    await user.click(screen.getByRole('button', { name: 'Adicionar Campo' }));
    const group = screen.getByRole('group', { name: 'Campo 1' });
    await user.type(within(group).getByLabelText('Nome'), 'Classe');
    await user.type(within(group).getByLabelText('Chave (key)'), 'classe');
    await user.selectOptions(within(group).getByLabelText('Tipo'), 'enum');

    await user.click(screen.getByRole('button', { name: 'Criar Tipo de Documento' }));

    expect(await screen.findByText('O nome do tipo de documento é obrigatório.')).toBeInTheDocument();
    expect(screen.getByText('O código do tipo de documento é obrigatório.')).toBeInTheDocument();
    expect(
      screen.getByText(
        'O padrão de numeração deve conter exatamente um token de sequência ({SEQ} ou {SEQ:0Nd}).'
      )
    ).toBeInTheDocument();
    expect(screen.getByText('O schema de metadados contém JSON inválido.')).toBeInTheDocument();
    expect(
      screen.getByText('Campo 1: campos do tipo enum exigem ao menos uma opção.')
    ).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('valida código com caracteres inválidos e chaves duplicadas', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();

    render(<DocumentTypeForm onSave={onSave} />);
    await user.type(screen.getByLabelText('Nome'), 'Planta');
    await user.type(screen.getByLabelText('Código'), 'PL T');

    await user.click(screen.getByRole('button', { name: 'Adicionar Campo' }));
    await user.click(screen.getByRole('button', { name: 'Adicionar Campo' }));

    for (const position of [1, 2]) {
      const group = screen.getByRole('group', { name: `Campo ${position}` });
      await user.type(within(group).getByLabelText('Nome'), `Campo ${position}`);
      fireEvent.change(within(group).getByLabelText('Chave (key)'), {
        target: { value: '1invalida' },
      });
    }

    await user.click(screen.getByRole('button', { name: 'Criar Tipo de Documento' }));

    expect(
      screen.getByText('O código deve conter apenas letras, números, hífen ou sublinhado.')
    ).toBeInTheDocument();
    expect(
      screen.getAllByText(
        'Campo 1: a chave deve começar com letra e conter apenas letras, números e sublinhado.'
      ).length
    ).toBeGreaterThan(0);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('edita tipo existente, permite remover campos e cancelar', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    const onCancel = vi.fn();

    render(<DocumentTypeForm documentType={existingType} onSave={onSave} onCancel={onCancel} />);

    expect(screen.getByLabelText('Nome', { selector: '#document-type-nome' })).toHaveValue('Planta');
    expect(screen.getByLabelText('Código')).toHaveValue('PLT');
    expect(screen.getByLabelText('Formato Padrão')).toHaveValue('A2');
    expect(screen.getByLabelText('Schema de Metadados (JSON — opcional)')).toHaveValue(
      JSON.stringify({ type: 'object' }, null, 2)
    );
    expect(screen.getByRole('group', { name: 'Campo 1' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Remover campo 1' }));
    expect(screen.queryByRole('group', { name: 'Campo 1' })).not.toBeInTheDocument();

    await user.clear(screen.getByLabelText('Nome', { selector: '#document-type-nome' }));
    await user.type(screen.getByLabelText('Nome', { selector: '#document-type-nome' }), 'Planta Atualizada');
    await user.click(screen.getByLabelText('Tipo ativo (disponível para novos documentos)'));

    await user.click(screen.getByRole('button', { name: 'Salvar Alterações' }));

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        nome: 'Planta Atualizada',
        codigo: 'PLT',
        format: 'A2',
        isActive: false,
        metadataSchema: { type: 'object' },
        fields: [],
      })
    );

    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('exibe erro retornado por onSave', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockRejectedValue(new Error('Já existe um tipo com este código.'));

    render(<DocumentTypeForm documentType={existingType} onSave={onSave} />);
    await user.click(screen.getByRole('button', { name: 'Salvar Alterações' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Já existe um tipo com este código.'
    );
  });
});
