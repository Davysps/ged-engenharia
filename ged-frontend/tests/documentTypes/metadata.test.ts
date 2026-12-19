import { describe, expect, it } from 'vitest';
import {
  convertMetadataValues,
  validateMetadataForm,
} from '../../src/features/documentTypes/lib/metadata';
import type { DocumentTypeField } from '../../src/features/documentTypes/types/documentType.types';

const field = (
  key: string,
  tipo: DocumentTypeField['tipo'],
  overrides: Partial<DocumentTypeField> = {}
): DocumentTypeField => ({
  id: 1,
  documentTypeId: 1,
  nome: key.toUpperCase(),
  key,
  tipo,
  obrigatorio: false,
  opcoes: [],
  ordem: 0,
  ...overrides,
});

describe('metadata — validação e conversão (Fase 3.5)', () => {
  const fields: DocumentTypeField[] = [
    field('sistema', 'string', { obrigatorio: true }),
    field('densidade', 'number'),
    field('critico', 'boolean'),
    field('classe', 'enum', { obrigatorio: true, opcoes: ['A', 'B'] }),
    field('prazo', 'date'),
  ];

  it('valida formulário completo sem erros', () => {
    const errors = validateMetadataForm(fields, {
      sistema: 'Hidráulica',
      densidade: '12.5',
      critico: false,
      classe: 'B',
      prazo: '2026-12-31',
    });
    expect(errors).toEqual({});
  });

  it('aponta obrigatórios vazios e valores inválidos', () => {
    const errors = validateMetadataForm(fields, {
      sistema: '   ',
      densidade: 'abc',
      classe: 'C',
      prazo: 'não-é-data',
    });

    expect(errors.sistema).toBe('O campo "SISTEMA" é obrigatório.');
    expect(errors.densidade).toBe('O campo "DENSIDADE" deve ser um número.');
    expect(errors.classe).toBe('O campo "CLASSE" deve ser uma das opções: A, B.');
    expect(errors.prazo).toBe('O campo "PRAZO" deve ser uma data válida.');
  });

  it('enum sem opções informadas acusa erro', () => {
    const errors = validateMetadataForm(
      [field('tipo', 'enum', { obrigatorio: true })],
      { tipo: 'X' }
    );
    expect(errors.tipo).toContain('deve ser uma das opções');
  });

  it('converte valores para os tipos JSON e omite opcionais vazios', () => {
    const metadata = convertMetadataValues(fields, {
      sistema: ' Hidráulica ',
      densidade: ' 12.5 ',
      critico: true,
      classe: 'A',
      prazo: '',
    });

    expect(metadata).toEqual({
      sistema: 'Hidráulica',
      densidade: 12.5,
      critico: true,
      classe: 'A',
    });
    expect('prazo' in metadata).toBe(false);
  });

  it('envia booleanos como false quando não marcados', () => {
    const metadata = convertMetadataValues([field('critico', 'boolean')], {});
    expect(metadata).toEqual({ critico: false });
  });
});
