/**
 * Tipos do domínio de Tipos de Documento (Fase 3.5 — Document Control 2.0).
 *
 * Espelham os contratos da API `/document-types` e os enums do Prisma
 * (`DocumentFormat`, `DocumentTypeField.tipo`).
 */

export const DOCUMENT_FORMATS = [
  'A0',
  'A1',
  'A2',
  'A3',
  'A4',
  'A1_EQ',
  'OUTRO',
] as const;

export type DocumentFormat = (typeof DOCUMENT_FORMATS)[number];

export const DOCUMENT_FORMAT_LABELS: Record<DocumentFormat, string> = {
  A0: 'A0 (841 × 1189 mm)',
  A1: 'A1 (594 × 841 mm)',
  A2: 'A2 (420 × 594 mm)',
  A3: 'A3 (297 × 420 mm)',
  A4: 'A4 (210 × 297 mm)',
  A1_EQ: 'A1 equivalente',
  OUTRO: 'Outro formato',
};

export const DOCUMENT_TYPE_FIELD_TIPOS = [
  'string',
  'number',
  'boolean',
  'enum',
  'date',
] as const;

export type DocumentTypeFieldTipo = (typeof DOCUMENT_TYPE_FIELD_TIPOS)[number];

export const DOCUMENT_TYPE_FIELD_TIPO_LABELS: Record<DocumentTypeFieldTipo, string> = {
  string: 'Texto',
  number: 'Número',
  boolean: 'Booleano (Sim/Não)',
  enum: 'Lista de opções (Enum)',
  date: 'Data',
};

export interface DocumentTypeField {
  id: number;
  documentTypeId: number;
  nome: string;
  key: string;
  tipo: DocumentTypeFieldTipo;
  obrigatorio: boolean;
  opcoes: string[];
  ordem: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface DocumentTypeFieldInput {
  nome: string;
  key: string;
  tipo: DocumentTypeFieldTipo;
  obrigatorio?: boolean;
  opcoes?: string[];
  ordem?: number;
}

export interface DocumentType {
  id: number;
  contractId: number;
  nome: string;
  codigo: string;
  descricao: string | null;
  numberingPattern: string;
  format: DocumentFormat;
  metadataSchema: Record<string, unknown> | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  fields: DocumentTypeField[];
}

export interface DocumentTypeInput {
  nome: string;
  codigo: string;
  descricao?: string | null;
  numberingPattern: string;
  format?: DocumentFormat;
  metadataSchema?: Record<string, unknown> | null;
  isActive?: boolean;
  fields?: DocumentTypeFieldInput[];
}

export type UpdateDocumentTypeInput = Partial<DocumentTypeInput>;

/**
 * Estado local (rascunho) de uma linha do editor de campos de metadados.
 * `opcoesText` mantém as opções como texto separado por vírgula na UI.
 */
export interface DocumentTypeFieldDraft {
  localId: number;
  nome: string;
  key: string;
  tipo: DocumentTypeFieldTipo;
  obrigatorio: boolean;
  opcoesText: string;
}
