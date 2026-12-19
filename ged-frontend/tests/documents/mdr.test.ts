import { describe, expect, it } from 'vitest';
import type { DocumentType } from '../../src/features/documentTypes/types/documentType.types';
import {
  MDR_CORE_FIELDS,
  MDR_CORE_FIELD_LABELS,
  MDR_IMPORT_CORE_FIELDS,
  buildMdrExportHeaders,
  buildMdrExportRow,
  buildMdrExportRows,
  collectMetadataFieldOptions,
  columnTargetFromValue,
  columnTargetToValue,
  convertMetadataCell,
  detectMdrColumnTargets,
  formatMdrDate,
  mdrCellToString,
  normalizeMdrKey,
  parseDocumentFormat,
  parseMdrSheet,
  resolveMdrWorkflowStatus,
  type MdrExportDocument,
} from '../../src/features/documents/mdr/lib/mdr';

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
    {
      id: 14,
      documentTypeId: 1,
      nome: 'Classe',
      key: 'classe',
      tipo: 'enum',
      obrigatorio: false,
      opcoes: ['A', 'B'],
      ordem: 3,
    },
    {
      id: 15,
      documentTypeId: 1,
      nome: 'Data Emissão',
      key: 'dataEmissao',
      tipo: 'date',
      obrigatorio: false,
      opcoes: [],
      ordem: 4,
    },
  ],
};

const inativoType: DocumentType = {
  ...plantaType,
  id: 2,
  nome: 'Isométrico',
  codigo: 'ISO',
  format: 'A1',
  isActive: false,
  fields: [
    {
      id: 21,
      documentTypeId: 2,
      nome: 'Sistema Elétrico',
      key: 'sistema',
      tipo: 'string',
      obrigatorio: false,
      opcoes: [],
      ordem: 0,
    },
  ],
};

const catalog = {
  documentTypes: [plantaType, inativoType],
  disciplines: [
    { id: 5, nome: 'Civil', codigo: 'CIV' },
    { id: 6, nome: 'Elétrica', codigo: 'ELE' },
  ],
  workPackages: [{ id: 7, nome: 'PAC-01' }],
  existingCodes: ['EXIST-001'],
};

describe('mdr — normalização, cabeçalhos e utilidades (Fase 3.6)', () => {
  it('normaliza chaves sem acento, pontuação e caixa', () => {
    expect(normalizeMdrKey('  Cód. do Documento!! ')).toBe('cod do documento');
    expect(normalizeMdrKey('PACOTE_DE_TRABALHO')).toBe('pacote de trabalho');
    expect(normalizeMdrKey('')).toBe('');
  });

  it('converte células de planilha em texto canônico', () => {
    expect(mdrCellToString(null)).toBe('');
    expect(mdrCellToString(undefined)).toBe('');
    expect(mdrCellToString('  abc  ')).toBe('abc');
    expect(mdrCellToString(12.5)).toBe('12.5');
    expect(mdrCellToString(true)).toBe('Sim');
    expect(mdrCellToString(false)).toBe('Não');
    expect(mdrCellToString(new Date(2026, 2, 15))).toBe('2026-03-15');
    expect(mdrCellToString(new Date('inválida'))).toBe('');
  });

  it('lista campos de metadados únicos de todos os tipos', () => {
    const options = collectMetadataFieldOptions([plantaType, inativoType]);
    expect(options).toEqual([
      { key: 'classe', nome: 'Classe' },
      { key: 'critico', nome: 'Crítico' },
      { key: 'dataEmissao', nome: 'Data Emissão' },
      { key: 'pressao', nome: 'Pressão' },
      { key: 'sistema', nome: 'Sistema' },
    ]);
  });

  it('formata datas pt-BR e resolve status do workflow da revisão atual', () => {
    expect(formatMdrDate('2026-12-19T12:00:00.000Z')).toMatch(/^19\/12\/2026$/);
    expect(formatMdrDate(new Date(2026, 0, 5))).toBe('05/01/2026');
    expect(formatMdrDate(null)).toBe('—');
    expect(formatMdrDate('inválida')).toBe('—');

    expect(
      resolveMdrWorkflowStatus({
        codigoDocumento: 'D1',
        titulo: 'Doc',
        revisions: [
          { status: 'EM_REVISAO', approvalWorkflows: [{ status: 'REPROVADO' }] },
          { status: 'EM_REVISAO', approvalWorkflows: [{ status: 'APROVADO' }] },
        ],
      })
    ).toBe('APROVADO');
    expect(
      resolveMdrWorkflowStatus({
        codigoDocumento: 'D1',
        titulo: 'Doc',
        revisions: [{ status: 'EM_ELABORACAO', approvalWorkflows: [] }],
      })
    ).toBe('EM_ELABORACAO');
    expect(resolveMdrWorkflowStatus({ codigoDocumento: 'D1', titulo: 'Doc', revisions: [] })).toBe(
      'SEM FLUXO'
    );
  });
});

describe('mdr — mapeamento de colunas e conversão de metadados', () => {
  const metadataFields = collectMetadataFieldOptions([plantaType, inativoType]);

  it('detecta colunas do documento e metadados pelos cabeçalhos com tolerância', () => {
    const headers = [
      'Cód. Documento',
      'Título',
      'Disciplina Técnica',
      'Pacote de Trabalho',
      'Tipo de Documento',
      'Formato',
      'Sistema',
      'Pressão',
      'Classe',
      'Coluna desconhecida',
    ];
    const mapping = detectMdrColumnTargets(headers, metadataFields);
    expect(mapping).toEqual([
      { kind: 'core', field: 'codigoDocumento' },
      { kind: 'core', field: 'titulo' },
      { kind: 'core', field: 'disciplina' },
      { kind: 'core', field: 'pacote' },
      { kind: 'core', field: 'tipoDocumento' },
      { kind: 'core', field: 'formato' },
      { kind: 'metadata', key: 'sistema', label: 'Sistema' },
      { kind: 'metadata', key: 'pressao', label: 'Pressão' },
      { kind: 'metadata', key: 'classe', label: 'Classe' },
      { kind: 'ignore' },
    ]);
  });

  it('serializa e restaura alvos de coluna', () => {
    expect(columnTargetToValue({ kind: 'core', field: 'titulo' })).toBe('core:titulo');
    expect(columnTargetToValue({ kind: 'metadata', key: 'sistema', label: 'Sistema' })).toBe(
      'metadata:sistema'
    );
    expect(columnTargetToValue({ kind: 'ignore' })).toBe('ignore');

    expect(columnTargetFromValue('core:titulo', metadataFields)).toEqual({
      kind: 'core',
      field: 'titulo',
    });
    expect(columnTargetFromValue('metadata:pressao', metadataFields)).toEqual({
      kind: 'metadata',
      key: 'pressao',
      label: 'Pressão',
    });
    expect(columnTargetFromValue('metadata:desconhecido', metadataFields)).toEqual({
      kind: 'metadata',
      key: 'desconhecido',
      label: 'desconhecido',
    });
    expect(columnTargetFromValue('core:inexistente', metadataFields)).toEqual({ kind: 'ignore' });
    expect(columnTargetFromValue('ignore', metadataFields)).toEqual({ kind: 'ignore' });
  });

  it('interpreta formatos de folha de forma tolerante', () => {
    expect(parseDocumentFormat('A4')).toBe('A4');
    expect(parseDocumentFormat(' a1 ')).toBe('A1');
    expect(parseDocumentFormat('A1 EQ.')).toBe('A1_EQ');
    expect(parseDocumentFormat('A1 equivalente')).toBe('A1_EQ');
    expect(parseDocumentFormat('A4 (210 — 297 mm)')).toBe('A4');
    expect(parseDocumentFormat('OUTRO')).toBe('OUTRO');
    expect(parseDocumentFormat('')).toBeNull();
    expect(parseDocumentFormat('B2')).toBeNull();
  });

  it('converte cada tipo de metadado e valida obrigatoriedade', () => {
    const field = plantaType.fields[0]!;
    expect(convertMetadataCell(field, '  ')).toEqual({
      ok: false,
      error: 'O campo "Sistema" é obrigatório.',
    });
    expect(convertMetadataCell(field, 123)).toEqual({ ok: true, value: '123' });

    const optionalField = { ...field, obrigatorio: false };
    expect(convertMetadataCell(optionalField, '')).toEqual({ ok: true, value: undefined });

    const numberField = plantaType.fields[1]!;
    expect(convertMetadataCell(numberField, '12,5')).toEqual({ ok: true, value: 12.5 });
    expect(convertMetadataCell(numberField, 7)).toEqual({ ok: true, value: 7 });
    expect(convertMetadataCell(numberField, 'abc')).toEqual({
      ok: false,
      error: 'O campo "Pressão" deve ser um número.',
    });

    const booleanField = plantaType.fields[2]!;
    expect(convertMetadataCell(booleanField, 'Sim')).toEqual({ ok: true, value: true });
    expect(convertMetadataCell(booleanField, 'não')).toEqual({ ok: true, value: false });
    expect(convertMetadataCell(booleanField, '1')).toEqual({ ok: true, value: true });
    expect(convertMetadataCell(booleanField, 'talvez')).toEqual({
      ok: false,
      error: 'O campo "Crítico" deve ser booleano (Sim/Não).',
    });
    expect(convertMetadataCell({ ...booleanField, obrigatorio: true }, '')).toEqual({
      ok: true,
      value: false,
    });

    const enumField = plantaType.fields[3]!;
    expect(convertMetadataCell(enumField, 'b')).toEqual({ ok: true, value: 'B' });
    expect(convertMetadataCell(enumField, 'C')).toEqual({
      ok: false,
      error: 'O campo "Classe" deve ser uma das opções: A, B.',
    });

    const dateField = plantaType.fields[4]!;
    expect(convertMetadataCell(dateField, '15/03/2026')).toEqual({
      ok: true,
      value: '2026-03-15',
    });
    expect(convertMetadataCell(dateField, new Date(2026, 2, 15))).toEqual({
      ok: true,
      value: '2026-03-15',
    });
    expect(convertMetadataCell(dateField, '2026-03-15T10:00:00.000Z')).toEqual({
      ok: true,
      value: '2026-03-15',
    });
    expect(convertMetadataCell(dateField, '31/02/2026')).toEqual({
      ok: false,
      error: 'O campo "Data Emissão" deve ser uma data válida.',
    });
  });
});

describe('mdr — parse e validação da planilha de importação', () => {
  const metadataFields = collectMetadataFieldOptions([plantaType, inativoType]);
  const headers = [
    'Código do Documento',
    'Título',
    'Disciplina',
    'Pacote',
    'Tipo de Documento',
    'Formato',
    'Sistema',
    'Pressão',
    'Crítico',
    'Classe',
    'Data Emissão',
  ];
  const mapping = detectMdrColumnTargets(headers, metadataFields);

  const row = (values: Partial<Record<number, string>>): string[] =>
    headers.map((_, index) => values[index] ?? '');

  it('valida linhas válidas, erros de catálogo, duplicidade e metadados', () => {
    const sheet: unknown[][] = [
      headers,
      // linha 2: válida com todos os campos e metadados
      row({
        0: 'PLT-001',
        1: 'Planta de vapor',
        2: 'CIV',
        3: 'PAC-01',
        4: 'Planta',
        5: 'A3',
        6: 'Vapor',
        7: '12,5',
        8: 'Sim',
        9: 'b',
        10: '15/03/2026',
      }),
      // linha 3: linha em branco ignorada
      row({}),
      // linha 4: tipo inexistente, título ausente, pacote/formatos inválidos
      row({ 0: 'PLT-002', 2: 'Civil', 3: 'Pacote X', 4: 'Inexistente', 5: 'B2' }),
      // linha 5: código já existente no contrato (case-insensitive)
      row({ 0: 'exist-001', 1: 'Documento existente' }),
      // linha 6: código duplicado na própria planilha
      row({ 0: 'PLT-001', 1: 'Planta duplicada' }),
      // linha 7: código automático com tipo ativo e formato herdado (A2)
      row({ 1: 'Planta automática', 4: 'Planta', 6: 'Água' }),
      // linha 8: tipo inativo
      row({ 0: 'ISO-1', 1: 'Isométrico', 4: 'ISO' }),
      // linha 9: tipo válido com metadados inválidos/obrigatório ausente
      row({
        0: 'PLT-003',
        1: 'Planta inválida',
        4: 'Planta',
        7: 'abc',
        8: 'talvez',
        9: 'C',
        10: '31/02/2026',
      }),
      // linha 10: sem código e sem tipo
      row({ 1: 'Sem código' }),
      // linha 11: metadado sem tipo
      row({ 0: 'PLT-004', 1: 'Com metadado sem tipo', 6: 'Vapor' }),
    ];

    const parsed = parseMdrSheet(sheet, mapping, catalog);
    expect(parsed.headers).toEqual(headers);
    expect(parsed.rows).toHaveLength(9);
    expect(parsed.validCount).toBe(2);
    expect(parsed.invalidCount).toBe(7);

    const valid = parsed.rows[0]!;
    expect(valid.line).toBe(2);
    expect(valid.valid).toBe(true);
    expect(valid.errors).toEqual([]);
    expect(valid.values).toEqual({
      codigoDocumento: 'PLT-001',
      titulo: 'Planta de vapor',
      documentTypeId: 1,
      documentTypeLabel: 'PLT — Planta',
      contractDisciplineId: 5,
      contractDisciplineLabel: 'Civil',
      workPackageId: 7,
      workPackageLabel: 'PAC-01',
      format: 'A3',
      metadata: {
        sistema: 'Vapor',
        pressao: 12.5,
        critico: true,
        classe: 'B',
        dataEmissao: '2026-03-15',
      },
    });

    const missingType = parsed.rows[1]!;
    expect(missingType.line).toBe(4);
    expect(missingType.valid).toBe(false);
    expect(missingType.errors).toEqual(
      expect.arrayContaining([
        'Tipo de documento "Inexistente" não encontrado neste contrato.',
        'Pacote de trabalho "Pacote X" não encontrado neste contrato.',
        'Formato "B2" inválido (use A0, A1, A2, A3, A4, A1_EQ, OUTRO).',
        'Título é obrigatório.',
      ])
    );

    const existing = parsed.rows[2]!;
    expect(existing.errors).toContain(
      'Já existe um documento com o código "exist-001" neste contrato.'
    );

    const duplicated = parsed.rows[3]!;
    expect(duplicated.errors).toContain(
      'Código "PLT-001" duplicado na planilha (já usado na linha 2).'
    );

    const automatic = parsed.rows[4]!;
    expect(automatic.valid).toBe(true);
    expect(automatic.values.codigoDocumento).toBeNull();
    expect(automatic.values.documentTypeId).toBe(1);
    expect(automatic.values.format).toBe('A2');
    expect(automatic.values.metadata).toEqual({ sistema: 'Água' });

    const inactive = parsed.rows[5]!;
    expect(inactive.errors).toContain('Tipo de documento "ISO" está inativo.');
    expect(inactive.values.documentTypeId).toBeNull();

    const invalidMetadata = parsed.rows[6]!;
    expect(invalidMetadata.errors).toEqual(
      expect.arrayContaining([
        'O campo "Sistema" é obrigatório.',
        'O campo "Pressão" deve ser um número.',
        'O campo "Crítico" deve ser booleano (Sim/Não).',
        'O campo "Classe" deve ser uma das opções: A, B.',
        'O campo "Data Emissão" deve ser uma data válida.',
      ])
    );

    const withoutCode = parsed.rows[7]!;
    expect(withoutCode.errors).toContain(
      'Código do documento é obrigatório quando não há tipo de documento (numeração automática).'
    );

    const metadataWithoutType = parsed.rows[8]!;
    expect(metadataWithoutType.errors).toContain(
      'A coluna de metadado "sistema" exige um tipo de documento válido na linha.'
    );
  });

  it('ignora colunas não mapeadas e permite remapeamento manual de metadado desconhecido', () => {
    const manualMapping = [
      { kind: 'core' as const, field: 'codigoDocumento' as const },
      { kind: 'core' as const, field: 'titulo' as const },
      { kind: 'core' as const, field: 'tipoDocumento' as const },
      { kind: 'metadata' as const, key: 'naoExiste', label: 'Inexistente' },
      { kind: 'ignore' as const },
    ];
    const parsed = parseMdrSheet(
      [
        ['Código', 'Título', 'Tipo', 'Inexistente', 'Ignorada'],
        ['PLT-010', 'Planta', 'Planta', 'valor', 'qualquer'],
      ],
      manualMapping,
      { ...catalog, existingCodes: [] }
    );

    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.valid).toBe(false);
    expect(parsed.rows[0]?.errors).toEqual(
      expect.arrayContaining([
        'O campo "Sistema" é obrigatório.',
        'O campo de metadado "naoExiste" não está definido no tipo "Planta".',
      ])
    );
  });
});

describe('mdr — linhas de exportação (colunas configuráveis + metadados)', () => {
  const doc: MdrExportDocument = {
    codigoDocumento: 'PLT-001',
    titulo: 'Planta geral',
    contractDiscipline: { nome: 'Civil' },
    workPackage: { nome: 'PAC-01' },
    documentType: { codigo: 'PLT', nome: 'Planta', format: 'A2' },
    format: 'A3',
    metadata: {
      sistema: 'Vapor',
      pressao: 12.5,
      critico: true,
      dataEmissao: new Date(2026, 2, 15),
      lista: [1, 2],
      vazio: null,
    },
    revisions: [
      {
        versionLabel: 'R0',
        status: 'EM_REVISAO',
        createdAt: '2026-12-18T10:00:00.000Z',
        approvalWorkflows: [{ status: 'REPROVADO' }],
      },
      {
        versionLabel: 'R1',
        status: 'EM_REVISAO',
        createdAt: '2026-12-19T10:00:00.000Z',
        approvalWorkflows: [{ status: 'APROVADO' }],
      },
    ],
  };

  it('monta cabeçalhos e linhas conforme colunas selecionadas', () => {
    const metadataFields = [
      { key: 'sistema', nome: 'Sistema' },
      { key: 'pressao', nome: 'Pressão' },
      { key: 'critico', nome: 'Crítico' },
      { key: 'dataEmissao', nome: 'Data Emissão' },
      { key: 'lista', nome: 'Lista' },
      { key: 'vazio', nome: 'Vazio' },
    ];
    const options = {
      columns: ['codigoDocumento', 'titulo', 'disciplina', 'pacote', 'tipoDocumento', 'formato', 'revisaoAtual', 'status', 'dataUltimaRevisao'] as const,
      metadataFields,
    };
    const headerOptions = {
      columns: [...options.columns],
      metadataFields,
    };

    expect(buildMdrExportHeaders(headerOptions)).toEqual([
      'Código do Documento',
      'Título',
      'Disciplina',
      'Pacote',
      'Tipo de Documento',
      'Formato',
      'Revisão Atual',
      'Status do Workflow',
      'Data da Última Revisão',
      'Sistema',
      'Pressão',
      'Crítico',
      'Data Emissão',
      'Lista',
      'Vazio',
    ]);

    const row = buildMdrExportRow(doc, headerOptions);
    expect(row).toEqual([
      'PLT-001',
      'Planta geral',
      'Civil',
      'PAC-01',
      'PLT — Planta',
      'A3',
      'R1',
      'APROVADO',
      expect.stringMatching(/^19\/12\/2026$/),
      'Vapor',
      12.5,
      'Sim',
      expect.stringMatching(/^15\/03\/2026$/),
      '[1,2]',
      '',
    ]);

    const rows = buildMdrExportRows([doc], headerOptions);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual(buildMdrExportHeaders(headerOptions));
    expect(rows[1]).toEqual(row);

    const subset = buildMdrExportRow(doc, {
      columns: ['codigoDocumento', 'status'],
      metadataFields: [],
    });
    expect(subset).toEqual(['PLT-001', 'APROVADO']);
  });

  it('usa placeholders quando dados opcionais e revisões estão ausentes', () => {
    const row = buildMdrExportRow(
      { codigoDocumento: 'DOC-1', titulo: 'Documento sem revisão' },
      { columns: [...MDR_CORE_FIELDS], metadataFields: [] }
    );
    expect(row).toEqual([
      'DOC-1',
      'Documento sem revisão',
      '—',
      '—',
      '—',
      '—',
      '—',
      'SEM FLUXO',
      '—',
    ]);
    expect(MDR_IMPORT_CORE_FIELDS).not.toContain('revisaoAtual');
    expect(MDR_CORE_FIELD_LABELS.codigoDocumento).toBe('Código do Documento');
  });
});
