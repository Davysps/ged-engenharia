/**
 * Validação dinâmica de metadados de Document contra os campos definidos em
 * `DocumentTypeField` (Fase 3.3 — Document Control 2.0).
 */

export interface MetadataFieldDefinition {
  key: string;
  nome: string;
  tipo: string;
  obrigatorio: boolean;
  opcoes: string[];
}

export interface MetadataValidationIssue {
  key: string;
  message: string;
}

function isMissing(value: unknown): boolean {
  return value === undefined || value === null;
}

function isValidDate(value: unknown): boolean {
  return typeof value === 'string' && value.trim() !== '' && !Number.isNaN(Date.parse(value));
}

function validateValue(field: MetadataFieldDefinition, value: unknown): string | null {
  switch (field.tipo) {
    case 'string':
      return typeof value === 'string' ? null : 'deve ser um texto.';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
        ? null
        : 'deve ser um número.';
    case 'boolean':
      return typeof value === 'boolean' ? null : 'deve ser booleano (true/false).';
    case 'date':
      return isValidDate(value) ? null : 'deve ser uma data válida (ISO 8601).';
    case 'enum':
      return typeof value === 'string' && field.opcoes.includes(value)
        ? null
        : `deve ser uma das opções: ${field.opcoes.join(', ')}.`;
    default:
      return 'possui tipo desconhecido na definição do tipo de documento.';
  }
}

/**
 * Valida o objeto `metadata` contra a lista de campos do tipo de documento.
 * Retorna a lista de problemas (vazia quando válido). Chaves não declaradas
 * são rejeitadas para evitar metadados fora do schema do contrato.
 */
export function validateDocumentMetadata(
  fields: MetadataFieldDefinition[],
  metadata: Record<string, unknown> | null | undefined
): MetadataValidationIssue[] {
  const issues: MetadataValidationIssue[] = [];
  const values = metadata ?? {};
  const knownKeys = new Set(fields.map((field) => field.key));

  for (const field of fields) {
    const value = values[field.key];
    if (isMissing(value)) {
      if (field.obrigatorio) {
        issues.push({
          key: field.key,
          message: `O campo "${field.nome}" é obrigatório.`,
        });
      }
      continue;
    }

    const problem = validateValue(field, value);
    if (problem) {
      issues.push({
        key: field.key,
        message: `O campo "${field.nome}" ${problem}`,
      });
    }
  }

  for (const key of Object.keys(values)) {
    if (!knownKeys.has(key)) {
      issues.push({
        key,
        message: `O campo "${key}" não está definido no tipo de documento.`,
      });
    }
  }

  return issues;
}
