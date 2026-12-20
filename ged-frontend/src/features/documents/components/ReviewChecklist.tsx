import { CheckCircle2 } from 'lucide-react';
import type { ApprovalChecklistItem } from '../types/document.types';

interface ReviewChecklistProps {
  items?: ApprovalChecklistItem[] | null;
  /** Quando true, renderiza caixas de seleção editáveis. */
  interactive?: boolean;
  disabled?: boolean;
  onToggle?: (label: string, checked: boolean) => void;
}

/**
 * Checklist de revisão (FASE 4.2). Em modo leitura exibe o estado persistido
 * no carimbo; em modo interativo permite ao revisor marcar os itens antes de
 * assinar o parecer.
 */
export function ReviewChecklist({
  items,
  interactive = false,
  disabled = false,
  onToggle,
}: ReviewChecklistProps) {
  if (!items || items.length === 0) return null;

  return (
    <ul className="space-y-1.5" aria-label="Checklist de revisão">
      {items.map((item) => (
        <li key={item.label} className="flex items-start gap-2 text-xs">
          {interactive ? (
            <input
              type="checkbox"
              checked={item.checked}
              disabled={disabled}
              onChange={(event) => onToggle?.(item.label, event.target.checked)}
              aria-label={item.label}
              className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500"
            />
          ) : item.checked ? (
            <CheckCircle2
              className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-emerald-600"
              aria-label="Concluído"
            />
          ) : (
            <span
              className="mt-0.5 inline-block h-3.5 w-3.5 flex-shrink-0 rounded-full border border-gray-300 bg-white"
              aria-label="Pendente"
            />
          )}
          <span className={item.checked ? 'text-gray-800' : 'text-gray-500'}>{item.label}</span>
        </li>
      ))}
    </ul>
  );
}
