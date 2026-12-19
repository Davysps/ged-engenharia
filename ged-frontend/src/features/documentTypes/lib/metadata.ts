import type { DocumentTypeField } from '../types/documentType.types';

/**
 * Helpers de metadados dinâmicos (Fase 3.5).
 *
 * Espelham a validação do backend (`documentType.metadata.ts`): os campos
 * definidos no `DocumentType` determinam obrigatoriedade, tipos e opções de
 * enum permitidas. A conversão final transforma os valores do formulário nos
 * tipos JSON aceitos pela API.
 */

export type MetadataFormValues = Record<string, string | boolean>;

/** Valida os valores do formulário e retorna erros indexados pela chave do campo. */
export function validateMetadataForm(
  fields: DocumentTypeField[],
  values: MetadataFormValues
): Record<string, string> {
  const errors: Record<string, string> = {};

  for (const field of fields) {
    if (field.tipo === 'boolean') {
      // Checkbox sempre possui valor booleano (false é um valor presente e válido).
      continue;
    }

    const raw = values[field.key];
    const text = typeof raw === 'string' ? raw.trim() : '';

    if (text === '') {
      if (field.obrigatorio) {
        errors[field.key] = `O campo "${field.nome}" é obrigatório.`;
      }
      continue;
    }

    if (field.tipo === 'number') {
      if (!Number.isFinite(Number(text))) {
        errors[field.key] = `O campo "${field.nome}" deve ser um número.`;
      }
    } else if (field.tipo === 'date') {
      if (Number.isNaN(Date.parse(text))) {
        errors[field.key] = `O campo "${field.nome}" deve ser uma data válida.`;
      }
    } else if (field.tipo === 'enum') {
      const opcoes = field.opcoes ?? [];
      if (!opcoes.includes(text)) {
        errors[field.key] = `O campo "${field.nome}" deve ser uma das opções: ${opcoes.join(', ')}.`;
      }
    }
  }

  return errors;
}

/**
 * Converte os valores do formulário no objeto `metadata` enviado à API.
 * Campos opcionais vazios são omitidos; booleanos são sempre enviados.
 */
export function convertMetadataValues(
  fields: DocumentTypeField[],
  values: MetadataFormValues
): Record<string, unknown> {
  const metadata: Record<string, unknown> = {};

  for (const field of fields) {
    const raw = values[field.key];

    if (field.tipo === 'boolean') {
      metadata[field.key] = raw === true;
      continue;
    }

    const text = typeof raw === 'string' ? raw.trim() : '';
    if (text === '') continue;

    if (field.tipo === 'number') {
      metadata[field.key] = Number(text);
    } else {
      metadata[field.key] = text;
    }
  }

  return metadata;
}
