/**
 * MDR 2.0 — Master Document Register (Fase 3.6).
 *
 * Helpers puros (sem React/DOM) para:
 *  - Exportação: montar linhas/colunas do MDR (incluindo tipo e metadados
 *    dinâmicos) para gerar XLSX no browser via `write-excel-file`.
 *  - Importação: detectar cabeçalhos (PT-BR/EN, tolerante a acentos/caixa),
 *    mapear colunas para campos do documento e validar cada linha espelhando
 *    as regras do backend (`uploadDocumentSchema` + `validateDocumentMetadata`).
 *
 * A importação cria documentos "casca" (metadados sem arquivo físico), usando
 * o mesmo contrato de `documentService.createDocument`.
 */

import {
  DOCUMENT_FORMATS,
  type DocumentFormat,
  type DocumentType,
  type DocumentTypeField,
} from '../../../documentTypes/types/documentType.types';

// ─────────────────────────────────────────────────────────────────────────────
// Campos e rótulos do MDR
// ─────────────────────────────────────────────────────────────────────────────

export const MDR_CORE_FIELDS = [
  'codigoDocumento',
  'titulo',
  'disciplina',
  'pacote',
  'tipoDocumento',
  'formato',
  'revisaoAtual',
  'status',
  'dataUltimaRevisao',
] as const;

export type MdrCoreField = (typeof MDR_CORE_FIELDS)[number];

export const MDR_CORE_FIELD_LABELS: Record<MdrCoreField, string> = {
  codigoDocumento: 'Código do Documento',
  titulo: 'Título',
  disciplina: 'Disciplina',
  pacote: 'Pacote',
  tipoDocumento: 'Tipo de Documento',
  formato: 'Formato',
  revisaoAtual: 'Revisão Atual',
  status: 'Status do Workflow',
  dataUltimaRevisao: 'Data da Última Revisão',
};

/** Campos aceitos na importação de documentos casca (revisão/status são derivados). */
export const MDR_IMPORT_CORE_FIELDS: MdrCoreField[] = [
  'codigoDocumento',
  'titulo',
  'disciplina',
  'pacote',
  'tipoDocumento',
  'formato',
];

const CORE_HEADER_ALIASES: Record<MdrCoreField, string[]> = {
  codigoDocumento: [
    'codigo do documento',
    'codigo documento',
    'codigo doc',
    'cod documento',
    'cod doc',
    'codigo',
    'document code',
    'doc code',
    'document number',
    'numero do documento',
    'numero documento',
  ],
  titulo: [
    'titulo',
    'titulo do documento',
    'titulo documento',
    'title',
    'document title',
    'descricao',
  ],
  disciplina: ['disciplina', 'discipline', 'disciplina tecnica', 'area'],
  pacote: [
    'pacote',
    'pacote de trabalho',
    'pacote trabalho',
    'work package',
    'package',
  ],
  tipoDocumento: [
    'tipo de documento',
    'tipo documento',
    'tipo doc',
    'tipo',
    'document type',
    'type',
  ],
  formato: ['formato', 'format', 'formato da revisao', 'formato revisao', 'formato folha'],
  revisaoAtual: [
    'revisao atual',
    'revisao',
    'rev atual',
    'rev',
    'revision',
    'versao',
    'version',
  ],
  status: [
    'status do workflow',
    'status workflow',
    'workflow status',
    'status',
    'situacao',
  ],
  dataUltimaRevisao: [
    'data da ultima revisao',
    'data ultima revisao',
    'ultima revisao',
    'ultima atualizacao',
    'data revisao',
    'data',
  ],
};

const ALIAS_TO_CORE = new Map<string, MdrCoreField>();
for (const field of MDR_CORE_FIELDS) {
  for (const alias of CORE_HEADER_ALIASES[field]) {
    const normalized = normalizeMdrKey(alias);
    if (!ALIAS_TO_CORE.has(normalized)) ALIAS_TO_CORE.set(normalized, field);
  }
}

/** Normaliza cabeçalhos/valores para comparação: sem acentos, minúsculo, sem pontuação. */
export function normalizeMdrKey(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function normalizeLookup(value: string): string {
  return normalizeMdrKey(value);
}

/** Converte célula de planilha em texto canônico (ISO para datas, Sim/Não para booleanos). */
export function mdrCellToString(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return '';
    return formatIsoDate(value);
  }
  if (typeof value === 'boolean') return value ? 'Sim' : 'Não';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  return String(value).trim();
}

function formatIsoDate(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Mapeamento de colunas
// ─────────────────────────────────────────────────────────────────────────────

export type MdrColumnTarget =
  | { kind: 'ignore' }
  | { kind: 'core'; field: MdrCoreField }
  | { kind: 'metadata'; key: string; label: string };

export type MdrColumnMapping = MdrColumnTarget[];

export interface MdrMetadataFieldOption {
  key: string;
  nome: string;
}

/** Lista única de campos de metadados dinâmicos (por `key`) disponíveis nos tipos. */
export function collectMetadataFieldOptions(
  documentTypes: DocumentType[]
): MdrMetadataFieldOption[] {
  const map = new Map<string, MdrMetadataFieldOption>();
  for (const documentType of documentTypes) {
    for (const field of documentType.fields ?? []) {
      if (!map.has(field.key)) {
        map.set(field.key, { key: field.key, nome: field.nome });
      }
    }
  }
  return [...map.values()].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

/** Detecta automaticamente o alvo de cada coluna pelos cabeçalhos. */
export function detectMdrColumnTargets(
  headers: string[],
  metadataFields: MdrMetadataFieldOption[] = []
): MdrColumnMapping {
  const metadataByKey = new Map<string, MdrMetadataFieldOption>();
  for (const option of metadataFields) {
    metadataByKey.set(normalizeMdrKey(option.key), option);
    if (option.nome) metadataByKey.set(normalizeMdrKey(option.nome), option);
  }

  return headers.map((header): MdrColumnTarget => {
    const normalized = normalizeMdrKey(header);
    if (!normalized) return { kind: 'ignore' };

    const coreField = ALIAS_TO_CORE.get(normalized);
    if (coreField) return { kind: 'core', field: coreField };

    const metadata = metadataByKey.get(normalized);
    if (metadata) return { kind: 'metadata', key: metadata.key, label: metadata.nome };
    return { kind: 'ignore' };
  });
}

export function columnTargetToValue(target: MdrColumnTarget): string {
  if (target.kind === 'core') return `core:${target.field}`;
  if (target.kind === 'metadata') return `metadata:${target.key}`;
  return 'ignore';
}

export function columnTargetFromValue(
  value: string,
  metadataFields: MdrMetadataFieldOption[] = []
): MdrColumnTarget {
  if (value.startsWith('core:')) {
    const field = value.slice('core:'.length) as MdrCoreField;
    if (MDR_CORE_FIELDS.includes(field)) return { kind: 'core', field };
    return { kind: 'ignore' };
  }
  if (value.startsWith('metadata:')) {
    const key = value.slice('metadata:'.length);
    const option = metadataFields.find((item) => item.key === key);
    return { kind: 'metadata', key, label: option?.nome ?? key };
  }
  return { kind: 'ignore' };
}

// ─────────────────────────────────────────────────────────────────────────────
// Resolução de catálogo (tipos, disciplinas, pacotes)
// ─────────────────────────────────────────────────────────────────────────────

export interface MdrDisciplineRef {
  id: number;
  nome: string;
  codigo: string;
}

export interface MdrWorkPackageRef {
  id: number;
  nome: string;
}

export interface MdrCatalog {
  documentTypes: DocumentType[];
  disciplines: MdrDisciplineRef[];
  workPackages: MdrWorkPackageRef[];
  existingCodes?: string[];
}

function findDocumentType(
  documentTypes: DocumentType[],
  text: string
): DocumentType | null {
  const target = normalizeLookup(text);
  if (!target) return null;
  return (
    documentTypes.find(
      (documentType) =>
        normalizeLookup(documentType.codigo) === target ||
        normalizeLookup(documentType.nome) === target
    ) ?? null
  );
}

function findDiscipline(
  disciplines: MdrDisciplineRef[],
  text: string
): MdrDisciplineRef | null {
  const target = normalizeLookup(text);
  if (!target) return null;
  return (
    disciplines.find(
      (discipline) =>
        normalizeLookup(discipline.nome) === target ||
        normalizeLookup(discipline.codigo) === target
    ) ?? null
  );
}

function findWorkPackage(
  workPackages: MdrWorkPackageRef[],
  text: string
): MdrWorkPackageRef | null {
  const target = normalizeLookup(text);
  if (!target) return null;
  return workPackages.find((workPackage) => normalizeLookup(workPackage.nome) === target) ?? null;
}

/** Interpreta formato de folha (A0..A4, A1_EQ, OUTRO) de forma tolerante. */
export function parseDocumentFormat(text: string): DocumentFormat | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const normalized = trimmed
    .toUpperCase()
    .replace(/\s+EQ\.?$/i, '_EQ')
    .replace(/\s+/g, '_');
  const direct = DOCUMENT_FORMATS.find((format) => format === normalized);
  if (direct) return direct;

  // Rótulos por extenso: "A4 (210 — 297 mm)", "A1 equivalente"
  const uppercase = trimmed.toUpperCase();
  if (uppercase.startsWith('A1') && uppercase.includes('EQUIVALENTE')) return 'A1_EQ';
  for (const format of [...DOCUMENT_FORMATS].sort((a, b) => b.length - a.length)) {
    if (uppercase.startsWith(format) && /^[\s(—–-]/.test(uppercase.slice(format.length))) {
      return format;
    }
  }
  return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Conversão de metadados dinâmicos
// ─────────────────────────────────────────────────────────────────────────────

export interface MetadataConversionResult {
  ok: boolean;
  value?: unknown;
  error?: string;
}

function isValidDateString(value: string): boolean {
  return value.trim() !== '' && !Number.isNaN(Date.parse(value));
}

function parseDateCell(raw: unknown): string | null {
  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) return null;
    return formatIsoDate(raw);
  }
  const text = mdrCellToString(raw);
  if (!text) return null;

  const brMatch = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (brMatch) {
    const day = brMatch[1]?.padStart(2, '0') ?? '';
    const month = brMatch[2]?.padStart(2, '0') ?? '';
    const year = brMatch[3] ?? '';
    const iso = `${year}-${month}-${day}`;
    const parsed = new Date(`${iso}T00:00:00`);
    if (
      Number.isNaN(parsed.getTime()) ||
      parsed.getMonth() + 1 !== Number(month) ||
      parsed.getDate() !== Number(day)
    ) {
      return null;
    }
    return iso;
  }

  if (/^\d{4}-\d{2}-\d{2}/.test(text) && isValidDateString(text)) {
    return text.slice(0, 10);
  }

  if (isValidDateString(text)) return text;
  return null;
}

function parseBooleanCell(raw: unknown): boolean | null {
  if (typeof raw === 'boolean') return raw;
  const text = mdrCellToString(raw);
  if (!text) return null;
  const normalized = normalizeMdrKey(text);
  if (['sim', 's', 'true', '1', 'x', 'yes', 'verdadeiro'].includes(normalized)) return true;
  if (['nao', 'n', 'false', '0', 'no', 'falso'].includes(normalized)) return false;
  return null;
}

/** Converte o valor bruto de uma coluna para o tipo JSON esperado pelo backend. */
export function convertMetadataCell(
  field: Pick<DocumentTypeField, 'nome' | 'tipo' | 'obrigatorio' | 'opcoes'>,
  raw: unknown
): MetadataConversionResult {
  const isEmpty =
    raw === undefined ||
    raw === null ||
    (typeof raw === 'string' && raw.trim() === '');

  if (isEmpty) {
    if (!field.obrigatorio) return { ok: true, value: undefined };
    if (field.tipo === 'boolean') return { ok: true, value: false };
    return { ok: false, error: `O campo "${field.nome}" é obrigatório.` };
  }

  switch (field.tipo) {
    case 'boolean': {
      const parsed = parseBooleanCell(raw);
      return parsed === null
        ? { ok: false, error: `O campo "${field.nome}" deve ser booleano (Sim/Não).` }
        : { ok: true, value: parsed };
    }
    case 'number': {
      const numeric =
        typeof raw === 'number'
          ? raw
          : Number(mdrCellToString(raw).replace(',', '.'));
      return Number.isFinite(numeric)
        ? { ok: true, value: numeric }
        : { ok: false, error: `O campo "${field.nome}" deve ser um número.` };
    }
    case 'date': {
      const parsed = parseDateCell(raw);
      return parsed === null
        ? { ok: false, error: `O campo "${field.nome}" deve ser uma data válida.` }
        : { ok: true, value: parsed };
    }
    case 'enum': {
      const opcoes = field.opcoes ?? [];
      const text = mdrCellToString(raw);
      const exact = opcoes.find((option) => option === text);
      const tolerant =
        exact ??
        opcoes.find((option) => normalizeLookup(option) === normalizeLookup(text));
      return tolerant !== undefined
        ? { ok: true, value: tolerant }
        : {
            ok: false,
            error: `O campo "${field.nome}" deve ser uma das opções: ${opcoes.join(', ')}.`,
          };
    }
    default:
      return { ok: true, value: mdrCellToString(raw) };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Importação
// ─────────────────────────────────────────────────────────────────────────────

export interface MdrImportRowValues {
  codigoDocumento: string | null;
  titulo: string;
  documentTypeId: number | null;
  documentTypeLabel: string | null;
  contractDisciplineId: number | null;
  contractDisciplineLabel: string | null;
  workPackageId: number | null;
  workPackageLabel: string | null;
  format: DocumentFormat;
  metadata: Record<string, unknown>;
}

export interface MdrImportRow {
  line: number;
  raw: Record<string, string>;
  values: MdrImportRowValues;
  errors: string[];
  valid: boolean;
}

export interface MdrParseResult {
  headers: string[];
  mapping: MdrColumnMapping;
  rows: MdrImportRow[];
  validCount: number;
  invalidCount: number;
}

/**
 * Faz o parse/validação das linhas da planilha (incluindo a linha de cabeçalho).
 * Linhas totalmente vazias são ignoradas. Erros são acumulados por linha para
 * exibição no preview antes de importar.
 */
export function parseMdrSheet(
  sheetRows: unknown[][],
  mapping: MdrColumnMapping,
  catalog: MdrCatalog
): MdrParseResult {
  const headerRow = sheetRows[0] ?? [];
  const headers = headerRow.map((cell) => mdrCellToString(cell));
  const existingCodes = new Set(
    (catalog.existingCodes ?? []).map((code) => code.trim().toLowerCase())
  );
  const seenCodes = new Map<string, number>();
  const rows: MdrImportRow[] = [];

  for (let rowIndex = 1; rowIndex < sheetRows.length; rowIndex += 1) {
    const cells = sheetRows[rowIndex] ?? [];
    const line = rowIndex + 1;
    const isBlank = cells.every((cell) => mdrCellToString(cell) === '');
    if (isBlank) continue;

    const raw: Record<string, string> = {};
    const metadataRaw = new Map<string, string>();
    let codigoText = '';
    let tituloText = '';
    let tipoText = '';
    let disciplinaText = '';
    let pacoteText = '';
    let formatoText = '';

    mapping.forEach((target, columnIndex) => {
      if (target.kind === 'ignore') return;
      const text = mdrCellToString(cells[columnIndex]);
      if (target.kind === 'core') {
        raw[target.field] = text;
        switch (target.field) {
          case 'codigoDocumento':
            codigoText = text;
            break;
          case 'titulo':
            tituloText = text;
            break;
          case 'tipoDocumento':
            tipoText = text;
            break;
          case 'disciplina':
            disciplinaText = text;
            break;
          case 'pacote':
            pacoteText = text;
            break;
          case 'formato':
            formatoText = text;
            break;
          default:
            break;
        }
      } else {
        raw[`metadata.${target.key}`] = text;
        metadataRaw.set(target.key, text);
      }
    });

    const errors: string[] = [];

    let documentType: DocumentType | null = null;
    if (tipoText) {
      documentType = findDocumentType(catalog.documentTypes, tipoText);
      if (!documentType) {
        errors.push(`Tipo de documento "${tipoText}" não encontrado neste contrato.`);
      } else if (!documentType.isActive) {
        errors.push(`Tipo de documento "${tipoText}" está inativo.`);
        documentType = null;
      }
    }

    let discipline: MdrDisciplineRef | null = null;
    if (disciplinaText) {
      discipline = findDiscipline(catalog.disciplines, disciplinaText);
      if (!discipline) {
        errors.push(`Disciplina "${disciplinaText}" não encontrada neste contrato.`);
      }
    }

    let workPackage: MdrWorkPackageRef | null = null;
    if (pacoteText) {
      workPackage = findWorkPackage(catalog.workPackages, pacoteText);
      if (!workPackage) {
        errors.push(`Pacote de trabalho "${pacoteText}" não encontrado neste contrato.`);
      }
    }

    let format: DocumentFormat = documentType?.format ?? 'A4';
    if (formatoText) {
      const parsedFormat = parseDocumentFormat(formatoText);
      if (!parsedFormat) {
        errors.push(
          `Formato "${formatoText}" inválido (use ${DOCUMENT_FORMATS.join(', ')}).`
        );
      } else {
        format = parsedFormat;
      }
    }

    const codigoDocumento = codigoText || null;
    if (!tituloText) errors.push('Título é obrigatório.');
    if (!codigoDocumento && !documentType) {
      errors.push(
        'Código do documento é obrigatório quando não há tipo de documento (numeração automática).'
      );
    }
    if (codigoDocumento) {
      const codeKey = codigoDocumento.toLowerCase();
      if (existingCodes.has(codeKey)) {
        errors.push(`Já existe um documento com o código "${codigoDocumento}" neste contrato.`);
      } else if (seenCodes.has(codeKey)) {
        errors.push(
          `Código "${codigoDocumento}" duplicado na planilha (já usado na linha ${seenCodes.get(codeKey)}).`
        );
      } else {
        seenCodes.set(codeKey, line);
      }
    }

    const metadata: Record<string, unknown> = {};
    if (documentType) {
      const knownKeys = new Set((documentType.fields ?? []).map((field) => field.key));
      for (const field of documentType.fields ?? []) {
        const rawValue = metadataRaw.get(field.key);
        const conversion = convertMetadataCell(field, rawValue);
        if (!conversion.ok) {
          if (conversion.error) errors.push(conversion.error);
        } else if (conversion.value !== undefined) {
          metadata[field.key] = conversion.value;
        }
      }
      for (const [key, value] of metadataRaw.entries()) {
        if (value !== '' && !knownKeys.has(key)) {
          errors.push(`O campo de metadado "${key}" não está definido no tipo "${documentType.nome}".`);
        }
      }
    } else {
      for (const [key, value] of metadataRaw.entries()) {
        if (value !== '') {
          errors.push(
            `A coluna de metadado "${key}" exige um tipo de documento válido na linha.`
          );
        }
      }
    }

    rows.push({
      line,
      raw,
      values: {
        codigoDocumento,
        titulo: tituloText,
        documentTypeId: documentType?.id ?? null,
        documentTypeLabel: documentType ? `${documentType.codigo} — ${documentType.nome}` : null,
        contractDisciplineId: discipline?.id ?? null,
        contractDisciplineLabel: discipline?.nome ?? null,
        workPackageId: workPackage?.id ?? null,
        workPackageLabel: workPackage?.nome ?? null,
        format,
        metadata,
      },
      errors,
      valid: errors.length === 0,
    });
  }

  const validCount = rows.filter((row) => row.valid).length;
  return {
    headers,
    mapping,
    rows,
    validCount,
    invalidCount: rows.length - validCount,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Exportação
// ─────────────────────────────────────────────────────────────────────────────

export interface MdrExportRevision {
  versionLabel?: string;
  status?: string | null;
  createdAt?: string;
  approvalWorkflows?: Array<{ status?: string | null }>;
}

export interface MdrExportDocument {
  codigoDocumento: string;
  titulo: string;
  contractDiscipline?: { nome: string } | null;
  workPackage?: { nome: string } | null;
  documentType?: { codigo: string; nome: string; format?: string | null } | null;
  format?: string | null;
  metadata?: Record<string, unknown> | null;
  revisions?: MdrExportRevision[];
}

export interface MdrExportOptions {
  columns: MdrCoreField[];
  metadataFields?: MdrMetadataFieldOption[];
}

export type MdrExportCell = string | number | boolean;

/** Status do workflow da revisão atual (mesma regra do exportMDR do backend). */
export function resolveMdrWorkflowStatus(doc: MdrExportDocument): string {
  const revisions = doc.revisions ?? [];
  const currentRevision = revisions.length > 0 ? revisions[revisions.length - 1] : null;
  if (!currentRevision) return 'SEM FLUXO';
  const approvals = currentRevision.approvalWorkflows ?? [];
  if (approvals.length > 0) {
    return approvals[approvals.length - 1]?.status ?? 'SEM FLUXO';
  }
  return currentRevision.status ?? 'SEM FLUXO';
}

/** Formata data para pt-BR (DD/MM/AAAA), com fallback "—". */
export function formatMdrDate(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  return `${day}/${month}/${date.getFullYear()}`;
}

function metadataValueToCell(value: unknown): MdrExportCell {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'boolean') return value ? 'Sim' : 'Não';
  if (value instanceof Date) return formatMdrDate(value);
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
}

/** Rótulos das colunas na ordem solicitada (core + metadados). */
export function buildMdrExportHeaders(options: MdrExportOptions): string[] {
  const metadataFields = options.metadataFields ?? [];
  return [
    ...options.columns.map((column) => MDR_CORE_FIELD_LABELS[column]),
    ...metadataFields.map((field) => field.nome || field.key),
  ];
}

/** Linha de dados de um documento para as colunas selecionadas. */
export function buildMdrExportRow(
  doc: MdrExportDocument,
  options: MdrExportOptions
): MdrExportCell[] {
  const revisions = doc.revisions ?? [];
  const currentRevision = revisions.length > 0 ? revisions[revisions.length - 1] : null;
  const metadata = doc.metadata ?? {};

  const coreValues: Record<MdrCoreField, MdrExportCell> = {
    codigoDocumento: doc.codigoDocumento,
    titulo: doc.titulo,
    disciplina: doc.contractDiscipline?.nome ?? '—',
    pacote: doc.workPackage?.nome ?? '—',
    tipoDocumento: doc.documentType
      ? `${doc.documentType.codigo} — ${doc.documentType.nome}`
      : '—',
    formato: doc.format ?? doc.documentType?.format ?? '—',
    revisaoAtual: currentRevision?.versionLabel ?? '—',
    status: resolveMdrWorkflowStatus(doc),
    dataUltimaRevisao: currentRevision?.createdAt
      ? formatMdrDate(currentRevision.createdAt)
      : '—',
  };

  return [
    ...options.columns.map((column) => coreValues[column]),
    ...(options.metadataFields ?? []).map((field) =>
      metadataValueToCell(metadata[field.key])
    ),
  ];
}

/** Planilha completa: primeira linha = cabeçalhos, seguida das linhas de dados. */
export function buildMdrExportRows(
  documents: MdrExportDocument[],
  options: MdrExportOptions
): MdrExportCell[][] {
  const headers = buildMdrExportHeaders(options);
  const rows = documents.map((doc) => buildMdrExportRow(doc, options));
  return [headers, ...rows];
}
