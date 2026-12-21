import { useState } from 'react';
import { Check, Copy, Link2 } from 'lucide-react';
import type { AcknowledgmentLink } from '../services/transmittal.service';

interface AcknowledgmentLinksPanelProps {
  links: AcknowledgmentLink[];
}

/**
 * Exibe os links públicos de acknowledgment gerados na emissão da GRD.
 * O token cru só existe neste momento (o backend persiste apenas o hash),
 * por isso o painel alerta para copiar/guardar os links agora.
 */
export function AcknowledgmentLinksPanel({ links }: AcknowledgmentLinksPanelProps) {
  const [copiedId, setCopiedId] = useState<number | null>(null);

  if (links.length === 0) return null;

  const copy = async (link: AcknowledgmentLink) => {
    try {
      await navigator.clipboard?.writeText(link.url);
      setCopiedId(link.recipientId);
      setTimeout(() => setCopiedId((current) => (current === link.recipientId ? null : current)), 2000);
    } catch {
      // Clipboard indisponível (ex.: contexto não seguro) — o link continua visível.
    }
  };

  return (
    <div
      data-testid="acknowledgment-links"
      className="rounded-lg border border-blue-200 bg-blue-50 p-4 space-y-2"
    >
      <div className="flex items-center gap-2 text-sm font-bold text-blue-900">
        <Link2 className="w-4 h-4" />
        Links de acknowledgment (uso único)
      </div>
      <p className="text-xs text-blue-800">
        Guarde e envie cada link ao respectivo destinatário. Por segurança, o token não é
        armazenado em texto puro e não poderá ser exibido novamente.
      </p>
      <ul className="space-y-2">
        {links.map((link) => (
          <li
            key={link.recipientId}
            className="rounded-md border border-blue-200 bg-white px-3 py-2 space-y-1"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-800 truncate">{link.nome}</p>
                {link.email && <p className="text-[11px] text-slate-500 truncate">{link.email}</p>}
              </div>
              <button
                type="button"
                onClick={() => void copy(link)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:text-blue-900 shrink-0"
              >
                {copiedId === link.recipientId ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    Copiado
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copiar
                  </>
                )}
              </button>
            </div>
            <input
              type="text"
              readOnly
              aria-label={`Link de acknowledgment de ${link.nome}`}
              value={link.url}
              onFocus={(e) => e.currentTarget.select()}
              className="w-full rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-mono text-slate-700"
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
