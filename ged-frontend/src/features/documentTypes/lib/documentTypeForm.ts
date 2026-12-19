import type {
  DocumentTypeField,
  DocumentTypeFieldDraft,
  DocumentTypeFieldInput,
  DocumentTypeFieldTipo,
} from '../types/documentType.types';

/**
 * Helpers puros do editor de Tipos de Documento (Fase 3.5).
 * Isolam conversão rascunho ⇄ payload e validação client-side dos campos
 * dinâmicos, mantendo o componente de formulário fino e testável.
 */

let draftSequence = 0;

export function createFieldDraft(tipo: DocumentTypeFieldTipo = 'string'): DocumentTypeFieldDraft {
  draftSequence += 1;
  return {
    localId: draftSequence,
    nome: '',
    key: '',
    tipo,
    obrigatorio: false,
    opcoesText: '',
  };
}

export function fieldsToDrafts(fields: DocumentTypeField[]): DocumentTypeFieldDraft[] {
  return fields
    .slice()
    .sort((a, b) => a.ordem - b.ordem || a.id - b.id)
    .map((field) => {
      draftSequence += 1;
      return {
        localId: draftSequence,
        nome: field.nome,
        key: field.key,
        tipo: field.tipo,
        obrigatorio: field.obrigatorio,
        opcoesText: (field.opcoes ?? []).join(', '),
      };
    });
}

export function parseEnumOptions(opcoesText: string): string[] {
  return opcoesText
    .split(',')
    .map((option) => option.trim())
    .filter((option) => option.length > 0);
}

export function draftsToFieldInputs(drafts: DocumentTypeFieldDraft[]): DocumentTypeFieldInput[] {
  return drafts.map((draft, index) => {
    const input: DocumentTypeFieldInput = {
      nome: draft.nome.trim(),
      key: draft.key.trim(),
      tipo: draft.tipo,
      obrigatorio: draft.obrigatorio,
      ordem: index,
    };
    if (draft.tipo === 'enum') {
      input.opcoes = parseEnumOptions(draft.opcoesText);
    }
    return input;
  });
}

const FIELD_KEY_RE = /^[A-Za-z][A-Za-z0-9_]*$/;

/** Valida os rascunhos de campos (mesmas regras do backend). */
export function validateFieldDrafts(drafts: DocumentTypeFieldDraft[]): string[] {
  const errors: string[] = [];
  const seenKeys = new Map<string, number>();

  drafts.forEach((draft, index) => {
    const position = index + 1;
    const nome = draft.nome.trim();
    const key = draft.key.trim();

    if (!nome) {
      errors.push(`Campo ${position}: o nome do campo é obrigatório.`);
    } else if (nome.length > 255) {
      errors.push(`Campo ${position}: o nome deve ter no máximo 255 caracteres.`);
    }

    if (!key) {
      errors.push(`Campo ${position}: a chave (key) é obrigatória.`);
    } else if (key.length > 100) {
      errors.push(`Campo ${position}: a chave deve ter no máximo 100 caracteres.`);
    } else if (!FIELD_KEY_RE.test(key)) {
      errors.push(
        `Campo ${position}: a chave deve começar com letra e conter apenas letras, números e sublinhado.`
      );
    } else {
      const previous = seenKeys.get(key);
      if (previous !== undefined) {
        errors.push(
          `Campo ${position}: chave duplicada "${key}" (já usada no campo ${previous}).`
        );
      } else {
        seenKeys.set(key, position);
      }
    }

    if (draft.tipo === 'enum') {
      const options = parseEnumOptions(draft.opcoesText);
      if (options.length === 0) {
        errors.push(`Campo ${position}: campos do tipo enum exigem ao menos uma opção.`);
      } else if (new Set(options).size !== options.length) {
        errors.push(`Campo ${position}: as opções do campo enum não podem ser duplicadas.`);
      }
    }
  });

  return errors;
}

/** Converte o texto do editor de `metadataSchema` em objeto JSON ou erro. */
export function parseMetadataSchemaText(
  text: string
): { value: Record<string, unknown> | null; error: string | null } {
  const trimmed = text.trim();
  if (trimmed === '') {
    return { value: null, error: null };
  }

  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { value: null, error: 'O schema de metadados deve ser um objeto JSON.' };
    }
    return { value: parsed as Record<string, unknown>, error: null };
  } catch {
    return { value: null, error: 'O schema de metadados contém JSON inválido.' };
  }
}
