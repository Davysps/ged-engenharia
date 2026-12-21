import { Plus, Trash2, UserPlus } from 'lucide-react';
import { EMPTY_RECIPIENT_DRAFT, type RecipientDraft } from '../lib/grd';

interface RecipientEditorProps {
  value: RecipientDraft[];
  onChange: (next: RecipientDraft[]) => void;
}

/**
 * Editor de múltiplos destinatários da GRD (internos/externos).
 * Controlado pelo formulário pai — sem estado interno.
 */
export function RecipientEditor({ value, onChange }: RecipientEditorProps) {
  const updateAt = (index: number, patch: Partial<RecipientDraft>) => {
    onChange(value.map((row, idx) => (idx === index ? { ...row, ...patch } : row)));
  };

  const removeAt = (index: number) => {
    onChange(value.filter((_, idx) => idx !== index));
  };

  const add = () => {
    onChange([...value, { ...EMPTY_RECIPIENT_DRAFT }]);
  };

  return (
    <div className="space-y-2" data-testid="recipient-editor">
      <div className="flex items-center justify-between">
        <label className="block text-sm font-medium text-slate-700">
          Destinatários (Para:)
        </label>
        <button
          type="button"
          onClick={add}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 hover:text-blue-900"
        >
          <Plus className="w-3.5 h-3.5" />
          Adicionar destinatário
        </button>
      </div>

      {value.length === 0 && (
        <p className="text-xs text-slate-500 flex items-center gap-1.5">
          <UserPlus className="w-3.5 h-3.5" />
          Nenhum destinatário informado. Sem destinatários não há link de acknowledgment.
        </p>
      )}

      {value.map((recipient, index) => (
        <div
          key={`recipient-${index}`}
          className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
              Destinatário {index + 1}
            </span>
            <button
              type="button"
              onClick={() => removeAt(index)}
              aria-label={`Remover destinatário ${index + 1}`}
              className="text-slate-400 hover:text-red-600 transition-colors"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              type="text"
              aria-label={`Nome do destinatário ${index + 1}`}
              placeholder="Nome *"
              value={recipient.nome}
              onChange={(e) => updateAt(index, { nome: e.target.value })}
              className="w-full border border-slate-300 rounded-md px-2.5 py-1.5 text-sm focus:ring-2 focus:ring-blue-600 focus:border-blue-600 outline-none bg-white"
            />
            <input
              type="email"
              aria-label={`E-mail do destinatário ${index + 1}`}
              placeholder="E-mail"
              value={recipient.email}
              onChange={(e) => updateAt(index, { email: e.target.value })}
              className="w-full border border-slate-300 rounded-md px-2.5 py-1.5 text-sm focus:ring-2 focus:ring-blue-600 focus:border-blue-600 outline-none bg-white"
            />
            <input
              type="text"
              aria-label={`Organização do destinatário ${index + 1}`}
              placeholder="Organização"
              value={recipient.organizacao}
              onChange={(e) => updateAt(index, { organizacao: e.target.value })}
              className="w-full border border-slate-300 rounded-md px-2.5 py-1.5 text-sm focus:ring-2 focus:ring-blue-600 focus:border-blue-600 outline-none bg-white"
            />
            <select
              aria-label={`Tipo do destinatário ${index + 1}`}
              value={recipient.tipo}
              onChange={(e) =>
                updateAt(index, { tipo: e.target.value as RecipientDraft['tipo'] })
              }
              className="w-full border border-slate-300 rounded-md px-2.5 py-1.5 text-sm focus:ring-2 focus:ring-blue-600 focus:border-blue-600 outline-none bg-white"
            >
              <option value="EXTERNO">Externo</option>
              <option value="INTERNO">Interno</option>
            </select>
          </div>
        </div>
      ))}
    </div>
  );
}
