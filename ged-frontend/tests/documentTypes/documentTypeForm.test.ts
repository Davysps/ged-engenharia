import { describe, expect, it } from 'vitest';
import {
  createFieldDraft,
  draftsToFieldInputs,
  fieldsToDrafts,
  parseEnumOptions,
  parseMetadataSchemaText,
  validateFieldDrafts,
} from '../../src/features/documentTypes/lib/documentTypeForm';
import type { DocumentTypeField } from '../../src/features/documentTypes/types/documentType.types';

const existingFields: DocumentTypeField[] = [
  {
    id: 2,
    documentTypeId: 1,
    nome: 'Classe',
    key: 'classe',
    tipo: 'enum',
    obrigatorio: true,
    opcoes: ['A', 'B'],
    ordem: 1,
  },
  {
    id: 1,
    documentTypeId: 1,
    nome: 'Sistema',
    key: 'sistema',
    tipo: 'string',
    obrigatorio: false,
    opcoes: [],
    ordem: 0,
  },
];

describe('documentTypeForm — helpers do editor (Fase 3.5)', () => {
  it('cria rascunho de campo com valores padrão', () => {
    const draft = createFieldDraft();
    expect(draft.nome).toBe('');
    expect(draft.key).toBe('');
    expect(draft.tipo).toBe('string');
    expect(draft.obrigatorio).toBe(false);
    expect(draft.opcoesText).toBe('');
    expect(draft.localId).toBeGreaterThan(0);
  });

  it('converte campos persistidos em rascunhos ordenados', () => {
    const drafts = fieldsToDrafts(existingFields);
    expect(drafts.map((draft) => draft.key)).toEqual(['sistema', 'classe']);
    expect(drafts[1]?.opcoesText).toBe('A, B');
    expect(drafts[1]?.obrigatorio).toBe(true);
  });

  it('faz parse das opções enum removendo vazios e espaços', () => {
    expect(parseEnumOptions(' A, B ,, C ')).toEqual(['A', 'B', 'C']);
    expect(parseEnumOptions('')).toEqual([]);
  });

  it('converte rascunhos em payload ordenado (enum inclui opções)', () => {
    const drafts = fieldsToDrafts(existingFields).map((draft, index) =>
      index === 0 ? { ...draft, opcoesText: 'ignorado' } : draft
    );
    const inputs = draftsToFieldInputs(drafts);

    expect(inputs).toEqual([
      {
        nome: 'Sistema',
        key: 'sistema',
        tipo: 'string',
        obrigatorio: false,
        ordem: 0,
      },
      {
        nome: 'Classe',
        key: 'classe',
        tipo: 'enum',
        obrigatorio: true,
        ordem: 1,
        opcoes: ['A', 'B'],
      },
    ]);
    expect('opcoes' in inputs[0]).toBe(false);
  });

  it('valida campos: obrigatórios, chave inválida, duplicada e enum', () => {
    const base = createFieldDraft();
    const errors = validateFieldDrafts([
      { ...base, localId: 1, nome: '', key: '' },
      { ...base, localId: 2, nome: 'Área', key: '1area' },
      { ...base, localId: 3, nome: 'Área', key: 'area' },
      { ...base, localId: 4, nome: 'Outra', key: 'area' },
      { ...base, localId: 5, nome: 'Classe', key: 'classe', tipo: 'enum', opcoesText: '' },
      { ...base, localId: 6, nome: 'Classe 2', key: 'classe2', tipo: 'enum', opcoesText: 'A, A' },
    ]);

    expect(errors).toContain('Campo 1: o nome do campo é obrigatório.');
    expect(errors).toContain('Campo 1: a chave (key) é obrigatória.');
    expect(errors.some((message) => message.includes('Campo 2: a chave deve começar com letra'))).toBe(true);
    expect(errors.some((message) => message.includes('Campo 4: chave duplicada "area"'))).toBe(true);
    expect(errors).toContain('Campo 5: campos do tipo enum exigem ao menos uma opção.');
    expect(errors).toContain('Campo 6: as opções do campo enum não podem ser duplicadas.');
  });

  it('valida limites de tamanho de nome e chave', () => {
    const base = createFieldDraft();
    const errors = validateFieldDrafts([
      {
        ...base,
        localId: 1,
        nome: 'N'.repeat(256),
        key: 'K'.repeat(101),
      },
    ]);
    expect(errors).toContain('Campo 1: o nome deve ter no máximo 255 caracteres.');
    expect(errors).toContain('Campo 1: a chave deve ter no máximo 100 caracteres.');
  });

  it('faz parse do schema JSON (objeto, vazio, inválido, array e primitivo)', () => {
    expect(parseMetadataSchemaText('')).toEqual({ value: null, error: null });
    expect(parseMetadataSchemaText('{"type":"object"}')).toEqual({
      value: { type: 'object' },
      error: null,
    });
    expect(parseMetadataSchemaText('{ invalid')).toEqual({
      value: null,
      error: 'O schema de metadados contém JSON inválido.',
    });
    expect(parseMetadataSchemaText('[1,2]')).toEqual({
      value: null,
      error: 'O schema de metadados deve ser um objeto JSON.',
    });
    expect(parseMetadataSchemaText('null')).toEqual({
      value: null,
      error: 'O schema de metadados deve ser um objeto JSON.',
    });
    expect(parseMetadataSchemaText('42')).toEqual({
      value: null,
      error: 'O schema de metadados deve ser um objeto JSON.',
    });
  });
});
