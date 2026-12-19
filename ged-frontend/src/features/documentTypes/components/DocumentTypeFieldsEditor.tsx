import { Plus, Trash2 } from 'lucide-react';
import {
  DOCUMENT_TYPE_FIELD_TIPOS,
  DOCUMENT_TYPE_FIELD_TIPO_LABELS,
} from '../types/documentType.types';
import type {
  DocumentTypeFieldDraft,
  DocumentTypeFieldTipo,
} from '../types/documentType.types';
import { createFieldDraft, parseEnumOptions } from '../lib/documentTypeForm';

interface DocumentTypeFieldsEditorProps {
  drafts: DocumentTypeFieldDraft[];
  errors?: string[];
  onChange: (drafts: DocumentTypeFieldDraft[]) => void;
}

/**
 * Editor de campos de metadados dinâmicos (DocumentTypeField) de um tipo de
 * documento. Cada linha define nome, chave, tipo, obrigatoriedade e opções
 * (quando enum).
 */
export function DocumentTypeFieldsEditor({
  drafts,
  errors = [],
  onChange,
}: DocumentTypeFieldsEditorProps) {
  const updateDraft = (localId: number, patch: Partial<DocumentTypeFieldDraft>) => {
    onChange(
      drafts.map((draft) => (draft.localId === localId ? { ...draft, ...patch } : draft))
    );
  };

  const removeDraft = (localId: number) => {
    onChange(drafts.filter((draft) => draft.localId !== localId));
  };

  const addDraft = () => {
    onChange([...drafts, createFieldDraft()]);
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-sm font-semibold text-gray-800">Campos de Metadados Dinâmicos</h3>
          <p className="text-xs text-gray-500">
            Defina os campos validados no upload de documentos deste tipo.
          </p>
        </div>
        <button
          type="button"
          onClick={addDraft}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors"
        >
          <Plus className="w-4 h-4" />
          Adicionar Campo
        </button>
      </div>

      {drafts.length === 0 && (
        <p className="text-xs text-gray-400 italic bg-gray-50 border border-dashed border-gray-200 rounded-lg p-3">
          Nenhum campo dinâmico definido. O documento deste tipo aceitará metadados vazios.
        </p>
      )}

      {drafts.map((draft, index) => {
        const position = index + 1;
        const idBase = `field-${draft.localId}`;
        return (
          <div
            key={draft.localId}
            role="group"
            aria-label={`Campo ${position}`}
            className="border border-gray-200 rounded-lg p-4 bg-gray-50/40 space-y-3"
          >
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                Campo {position}
              </p>
              <button
                type="button"
                onClick={() => removeDraft(draft.localId)}
                aria-label={`Remover campo ${position}`}
                className="inline-flex items-center gap-1 text-xs font-medium text-red-600 hover:text-red-800"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Remover
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor={`${idBase}-nome`} className="block text-xs font-medium text-gray-600 mb-1">
                  Nome
                </label>
                <input
                  id={`${idBase}-nome`}
                  type="text"
                  value={draft.nome}
                  onChange={(e) => updateDraft(draft.localId, { nome: e.target.value })}
                  placeholder="Ex: Área"
                  className="w-full px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-600 outline-none"
                />
              </div>

              <div>
                <label htmlFor={`${idBase}-key`} className="block text-xs font-medium text-gray-600 mb-1">
                  Chave (key)
                </label>
                <input
                  id={`${idBase}-key`}
                  type="text"
                  value={draft.key}
                  onChange={(e) => updateDraft(draft.localId, { key: e.target.value })}
                  placeholder="Ex: area"
                  className="w-full px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-600 outline-none"
                />
              </div>

              <div>
                <label htmlFor={`${idBase}-tipo`} className="block text-xs font-medium text-gray-600 mb-1">
                  Tipo
                </label>
                <select
                  id={`${idBase}-tipo`}
                  value={draft.tipo}
                  onChange={(e) =>
                    updateDraft(draft.localId, { tipo: e.target.value as DocumentTypeFieldTipo })
                  }
                  className="w-full px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-600 outline-none bg-white"
                >
                  {DOCUMENT_TYPE_FIELD_TIPOS.map((tipo) => (
                    <option key={tipo} value={tipo}>
                      {DOCUMENT_TYPE_FIELD_TIPO_LABELS[tipo]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-end pb-1">
                <label htmlFor={`${idBase}-obrigatorio`} className="inline-flex items-center gap-2 text-sm text-gray-700">
                  <input
                    id={`${idBase}-obrigatorio`}
                    type="checkbox"
                    checked={draft.obrigatorio}
                    onChange={(e) => updateDraft(draft.localId, { obrigatorio: e.target.checked })}
                    className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                  />
                  Obrigatório
                </label>
              </div>
            </div>

            {draft.tipo === 'enum' && (
              <div>
                <label htmlFor={`${idBase}-opcoes`} className="block text-xs font-medium text-gray-600 mb-1">
                  Opções (separadas por vírgula)
                </label>
                <input
                  id={`${idBase}-opcoes`}
                  type="text"
                  value={draft.opcoesText}
                  onChange={(e) => updateDraft(draft.localId, { opcoesText: e.target.value })}
                  placeholder="Ex: Público, Restrito, Confidencial"
                  className="w-full px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-600 outline-none"
                />
                <p className="text-[11px] text-gray-400 mt-1">
                  {parseEnumOptions(draft.opcoesText).length} opção(ões) reconhecida(s)
                </p>
              </div>
            )}
          </div>
        );
      })}

      {errors.length > 0 && (
        <ul role="alert" className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg p-3 space-y-1 list-disc list-inside">
          {errors.map((message) => (
            <li key={message}>{message}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
