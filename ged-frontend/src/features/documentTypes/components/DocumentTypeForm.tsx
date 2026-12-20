import { useMemo, useState } from 'react';
import { Loader2, Save } from 'lucide-react';
import { getApiErrorMessage } from '../../../lib/errors';
import {
  DOCUMENT_FORMATS,
  DOCUMENT_FORMAT_LABELS,
} from '../types/documentType.types';
import type {
  DocumentFormat,
  DocumentType,
  DocumentTypeFieldDraft,
  DocumentTypeInput,
} from '../types/documentType.types';
import {
  draftsToFieldInputs,
  fieldsToDrafts,
  parseMetadataSchemaText,
  validateFieldDrafts,
} from '../lib/documentTypeForm';
import {
  getNumberingPatternIssues,
  previewNumberingPattern,
} from '../lib/numberingPattern';
import { DocumentTypeFieldsEditor } from './DocumentTypeFieldsEditor';

interface DocumentTypeFormProps {
  documentType?: DocumentType | null;
  onSave: (input: DocumentTypeInput) => Promise<void>;
  onCancel?: () => void;
}

interface FormValidationErrors {
  nome?: string;
  codigo?: string;
  pattern: string[];
  schema?: string;
  fields: string[];
}

const CODE_RE = /^[A-Za-z0-9_-]+$/;

/**
 * Formulário de criação/edição de Tipo de Documento (Fase 3.5).
 * Inclui editor de `numberingPattern` com preview em tempo real, formato
 * padrão, campos dinâmicos e schema JSON opcional.
 */
export function DocumentTypeForm({ documentType, onSave, onCancel }: DocumentTypeFormProps) {
  const isEdit = Boolean(documentType);

  const [nome, setNome] = useState(documentType?.nome ?? '');
  const [codigo, setCodigo] = useState(documentType?.codigo ?? '');
  const [descricao, setDescricao] = useState(documentType?.descricao ?? '');
  const [numberingPattern, setNumberingPattern] = useState(
    documentType?.numberingPattern ?? '{DISC}-{PROJ}-{TIPO}-{SEQ:04d}'
  );
  const [format, setFormat] = useState<DocumentFormat>(documentType?.format ?? 'A4');
  const [isActive, setIsActive] = useState(documentType?.isActive ?? true);
  const [metadataSchemaText, setMetadataSchemaText] = useState(() =>
    documentType?.metadataSchema ? JSON.stringify(documentType.metadataSchema, null, 2) : ''
  );
  const [drafts, setDrafts] = useState<DocumentTypeFieldDraft[]>(() =>
    fieldsToDrafts(documentType?.fields ?? [])
  );

  const [validation, setValidation] = useState<FormValidationErrors>({
    pattern: [],
    fields: [],
  });
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const trimmedPattern = numberingPattern.trim();
  const livePatternIssues = useMemo(() => {
    if (!trimmedPattern) return [];
    return getNumberingPatternIssues(trimmedPattern);
  }, [trimmedPattern]);

  const previewCode = useMemo(
    () =>
      previewNumberingPattern(
        trimmedPattern,
        {
          disciplina: 'CIV',
          projeto: 'PROJ',
          tipo: codigo.trim().toUpperCase() || 'TIPO',
        },
        1
      ),
    [trimmedPattern, codigo]
  );

  const displayedPatternIssues = trimmedPattern
    ? livePatternIssues
    : validation.pattern;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitError(null);

    const issues: FormValidationErrors = { pattern: [], fields: [] };

    const trimmedNome = nome.trim();
    if (!trimmedNome) {
      issues.nome = 'O nome do tipo de documento é obrigatório.';
    } else if (trimmedNome.length > 255) {
      issues.nome = 'O nome do tipo de documento deve ter no máximo 255 caracteres.';
    }

    const trimmedCodigo = codigo.trim();
    if (!trimmedCodigo) {
      issues.codigo = 'O código do tipo de documento é obrigatório.';
    } else if (trimmedCodigo.length > 30) {
      issues.codigo = 'O código do tipo de documento deve ter no máximo 30 caracteres.';
    } else if (!CODE_RE.test(trimmedCodigo)) {
      issues.codigo = 'O código deve conter apenas letras, números, hífen ou sublinhado.';
    }

    issues.pattern = getNumberingPatternIssues(trimmedPattern);

    const schemaResult = parseMetadataSchemaText(metadataSchemaText);
    if (schemaResult.error) {
      issues.schema = schemaResult.error;
    }

    issues.fields = validateFieldDrafts(drafts);

    setValidation(issues);

    const hasErrors =
      Boolean(issues.nome) ||
      Boolean(issues.codigo) ||
      issues.pattern.length > 0 ||
      Boolean(issues.schema) ||
      issues.fields.length > 0;
    if (hasErrors) return;

    const payload: DocumentTypeInput = {
      nome: trimmedNome,
      codigo: trimmedCodigo.toUpperCase(),
      descricao: descricao.trim() || null,
      numberingPattern: trimmedPattern,
      format,
      isActive,
      metadataSchema: schemaResult.value,
      fields: draftsToFieldInputs(drafts),
    };

    setIsSaving(true);
    try {
      await onSave(payload);
    } catch (error: unknown) {
      setSubmitError(getApiErrorMessage(error, 'Erro ao salvar tipo de documento.'));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6" noValidate>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="document-type-nome" className="block text-sm font-medium text-gray-700 mb-1">
            Nome
          </label>
          <input
            id="document-type-nome"
            type="text"
            value={nome}
            onChange={(e) => setNome(e.target.value)}
            placeholder="Ex: Planta"
            className={`w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-600 outline-none ${
              validation.nome ? 'border-red-400' : 'border-gray-300'
            }`}
          />
          {validation.nome && (
            <p className="text-xs text-red-500 mt-1">{validation.nome}</p>
          )}
        </div>

        <div>
          <label htmlFor="document-type-codigo" className="block text-sm font-medium text-gray-700 mb-1">
            Código
          </label>
          <input
            id="document-type-codigo"
            type="text"
            value={codigo}
            onChange={(e) => setCodigo(e.target.value.toUpperCase())}
            placeholder="Ex: PLT"
            maxLength={30}
            className={`w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-600 outline-none uppercase ${
              validation.codigo ? 'border-red-400' : 'border-gray-300'
            }`}
          />
          {validation.codigo && (
            <p className="text-xs text-red-500 mt-1">{validation.codigo}</p>
          )}
        </div>
      </div>

      <div>
        <label htmlFor="document-type-descricao" className="block text-sm font-medium text-gray-700 mb-1">
          Descrição
        </label>
        <textarea
          id="document-type-descricao"
          value={descricao}
          onChange={(e) => setDescricao(e.target.value)}
          rows={2}
          maxLength={1000}
          placeholder="Descreva quando este tipo de documento deve ser utilizado."
          className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-600 outline-none"
        />
      </div>

      <div>
        <label htmlFor="document-type-pattern" className="block text-sm font-medium text-gray-700 mb-1">
          Padrão de Numeração
        </label>
        <input
          id="document-type-pattern"
          type="text"
          value={numberingPattern}
          onChange={(e) => setNumberingPattern(e.target.value)}
          maxLength={100}
          placeholder="{DISC}-{PROJ}-{TIPO}-{SEQ:04d}"
          className={`w-full px-3 py-2 border rounded-lg font-mono focus:ring-2 focus:ring-blue-600 outline-none ${
            displayedPatternIssues.length > 0 ? 'border-red-400' : 'border-gray-300'
          }`}
        />
        <p className="text-xs text-gray-500 mt-1">
          Tokens: <code>{'{DISC}'}</code>, <code>{'{PROJ}'}</code>, <code>{'{TIPO}'}</code> e
          exatamente um <code>{'{SEQ}'}</code> ou <code>{'{SEQ:04d}'}</code>.
        </p>
        {displayedPatternIssues.length > 0 && (
          <ul role="alert" className="text-xs text-red-600 mt-1 space-y-0.5 list-disc list-inside">
            {displayedPatternIssues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        )}
        <div className="mt-2 flex items-center gap-2 text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
          <span className="text-slate-500">Prévia do código:</span>
          <code data-testid="numbering-preview" className="font-mono font-semibold text-slate-800">
            {previewCode || '—'}
          </code>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="document-type-format" className="block text-sm font-medium text-gray-700 mb-1">
            Formato Padrão
          </label>
          <select
            id="document-type-format"
            value={format}
            onChange={(e) => setFormat(e.target.value as DocumentFormat)}
            className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-600 outline-none bg-white"
          >
            {DOCUMENT_FORMATS.map((value) => (
              <option key={value} value={value}>
                {DOCUMENT_FORMAT_LABELS[value]}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-end pb-2">
          <label htmlFor="document-type-active" className="inline-flex items-center gap-2 text-sm font-medium text-gray-700">
            <input
              id="document-type-active"
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
            />
            Tipo ativo (disponível para novos documentos)
          </label>
        </div>
      </div>

      <DocumentTypeFieldsEditor
        drafts={drafts}
        errors={validation.fields}
        onChange={setDrafts}
      />

      <div>
        <label htmlFor="document-type-schema" className="block text-sm font-medium text-gray-700 mb-1">
          Schema de Metadados (JSON — opcional)
        </label>
        <textarea
          id="document-type-schema"
          value={metadataSchemaText}
          onChange={(e) => setMetadataSchemaText(e.target.value)}
          rows={4}
          placeholder='{ "type": "object" }'
          className={`w-full px-3 py-2 border rounded-lg font-mono text-xs focus:ring-2 focus:ring-blue-600 outline-none ${
            validation.schema ? 'border-red-400' : 'border-gray-300'
          }`}
        />
        <p className="text-xs text-gray-500 mt-1">
          Documentação/JSON Schema livre armazenado no tipo. A validação efetiva usa os campos dinâmicos acima.
        </p>
        {validation.schema && (
          <p className="text-xs text-red-500 mt-1">{validation.schema}</p>
        )}
      </div>

      {submitError && (
        <div role="alert" className="p-3 text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg">
          {submitError}
        </div>
      )}

      <div className="flex justify-end gap-3 pt-4 border-t border-gray-100">
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            disabled={isSaving}
            className="px-4 py-2 text-sm font-medium text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-lg transition-colors disabled:opacity-60"
          >
            Cancelar
          </button>
        )}
        <button
          type="submit"
          disabled={isSaving}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors disabled:opacity-60"
        >
          {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          {isSaving ? 'Salvando...' : isEdit ? 'Salvar Alterações' : 'Criar Tipo de Documento'}
        </button>
      </div>
    </form>
  );
}
