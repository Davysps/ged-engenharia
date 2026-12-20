import type { DocumentTypeField } from '../types/documentType.types';
import type { MetadataFormValues } from '../lib/metadata';

interface DynamicMetadataFieldsProps {
  fields: DocumentTypeField[];
  values: MetadataFormValues;
  errors?: Record<string, string>;
  onChange: (key: string, value: string | boolean) => void;
  idPrefix?: string;
}

/**
 * Renderiza inputs dinâmicos conforme os `DocumentTypeField` do tipo de
 * documento selecionado (Fase 3.5 — integração no upload R0).
 */
export function DynamicMetadataFields({
  fields,
  values,
  errors = {},
  onChange,
  idPrefix = 'metadata',
}: DynamicMetadataFieldsProps) {
  if (fields.length === 0) return null;

  return (
    <div className="space-y-4">
      {fields.map((field) => {
        const inputId = `${idPrefix}-${field.key}`;
        const errorId = `${inputId}-error`;
        const error = errors[field.key];
        const commonClasses = `w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-600 outline-none ${
          error ? 'border-red-400' : 'border-gray-300'
        }`;

        return (
          <div key={field.key}>
            {field.tipo === 'boolean' ? (
              <label htmlFor={inputId} className="inline-flex items-center gap-2 text-sm font-medium text-gray-700">
                <input
                  id={inputId}
                  type="checkbox"
                  checked={values[field.key] === true}
                  onChange={(e) => onChange(field.key, e.target.checked)}
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? errorId : undefined}
                  className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                />
                {field.nome}
                {field.obrigatorio && (
                  <span className="text-red-500" aria-hidden="true">*</span>
                )}
              </label>
            ) : (
              <>
                <label htmlFor={inputId} className="block text-sm font-medium text-gray-700 mb-1">
                  {field.nome}
                  {field.obrigatorio && (
                    <span className="text-red-500 ml-0.5" aria-hidden="true">*</span>
                  )}
                </label>

                {field.tipo === 'enum' ? (
                  <select
                    id={inputId}
                    value={typeof values[field.key] === 'string' ? (values[field.key] as string) : ''}
                    onChange={(e) => onChange(field.key, e.target.value)}
                    aria-invalid={Boolean(error)}
                    aria-describedby={error ? errorId : undefined}
                    className={`${commonClasses} bg-white`}
                  >
                    <option value="">Selecione...</option>
                    {(field.opcoes ?? []).map((opcao) => (
                      <option key={opcao} value={opcao}>
                        {opcao}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    id={inputId}
                    type={field.tipo === 'number' ? 'number' : field.tipo === 'date' ? 'date' : 'text'}
                    step={field.tipo === 'number' ? 'any' : undefined}
                    value={typeof values[field.key] === 'string' ? (values[field.key] as string) : ''}
                    onChange={(e) => onChange(field.key, e.target.value)}
                    aria-invalid={Boolean(error)}
                    aria-describedby={error ? errorId : undefined}
                    className={commonClasses}
                  />
                )}
              </>
            )}

            {error && (
              <p id={errorId} className="text-xs text-red-500 mt-1">
                {error}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}
