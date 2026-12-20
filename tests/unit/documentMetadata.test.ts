import { describe, it, expect } from 'vitest';
import {
  validateDocumentMetadata,
  type MetadataFieldDefinition,
} from '../../src/modules/documentTypes/documentType.metadata';

const fields: MetadataFieldDefinition[] = [
  { key: 'sistema', nome: 'Sistema', tipo: 'enum', obrigatorio: true, opcoes: ['Água', 'Esgoto'] },
  { key: 'area', nome: 'Área', tipo: 'number', obrigatorio: false, opcoes: [] },
  { key: 'revisado', nome: 'Revisado', tipo: 'boolean', obrigatorio: false, opcoes: [] },
  { key: 'emissao', nome: 'Emissão', tipo: 'date', obrigatorio: false, opcoes: [] },
  { key: 'nota', nome: 'Nota', tipo: 'string', obrigatorio: false, opcoes: [] },
];

describe('validateDocumentMetadata (Fase 3.3)', () => {
  it('aceita metadados válidos e campos opcionais ausentes', () => {
    expect(validateDocumentMetadata(fields, { sistema: 'Água' })).toEqual([]);
  });

  it('aceita todos os tipos válidos', () => {
    expect(
      validateDocumentMetadata(fields, {
        sistema: 'Esgoto',
        area: 150.5,
        revisado: true,
        emissao: '2026-12-16',
        nota: 'ok',
      })
    ).toEqual([]);
  });

  it('rejeita campos obrigatórios ausentes', () => {
    const issues = validateDocumentMetadata(fields, {});
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ key: 'sistema' });
    expect(issues[0].message).toContain('obrigatório');

    expect(validateDocumentMetadata(fields, null)[0]?.key).toBe('sistema');
    expect(validateDocumentMetadata(fields, { sistema: null })[0]?.key).toBe('sistema');
  });

  it('rejeita valores com tipo inválido', () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ sistema: 'Óleo' }, 'sistema'],
      [{ sistema: 10 }, 'sistema'],
      [{ sistema: 'Água', area: '100' }, 'area'],
      [{ sistema: 'Água', area: Number.NaN }, 'area'],
      [{ sistema: 'Água', revisado: 'sim' }, 'revisado'],
      [{ sistema: 'Água', emissao: 'não é data' }, 'emissao'],
      [{ sistema: 'Água', emissao: '' }, 'emissao'],
      [{ sistema: 'Água', nota: 123 }, 'nota'],
    ];

    for (const [metadata, key] of cases) {
      const issues = validateDocumentMetadata(fields, metadata);
      expect(issues.map((issue) => issue.key), JSON.stringify(metadata)).toContain(key);
    }
  });

  it('rejeita chaves não declaradas no tipo de documento', () => {
    const issues = validateDocumentMetadata(fields, { sistema: 'Água', extra: 'x' });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ key: 'extra' });
    expect(issues[0].message).toContain('não está definido');
  });

  it('rejeita tipo desconhecido na definição do campo', () => {
    const issues = validateDocumentMetadata(
      [{ key: 'x', nome: 'X', tipo: 'json', obrigatorio: false, opcoes: [] }],
      { x: 'qualquer' }
    );
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toContain('tipo desconhecido');
  });
});
