import { Clock, FileText, History, ShieldCheck, Users } from 'lucide-react';
import type { Transmittal } from '../services/transmittal.service';
import {
  distributionActionLabel,
  formatGrdDateTime,
  recipientStatusLabel,
  shortSnapshotHash,
  summarizeRecipients,
} from '../lib/grd';

interface GrdDetailPanelProps {
  detail: Transmittal;
}

const STATUS_BADGE: Record<string, string> = {
  PENDENTE: 'bg-amber-100 text-amber-800',
  CONFIRMADO: 'bg-emerald-100 text-emerald-800',
  EXPIRADO: 'bg-red-100 text-red-800',
  REVOGADO: 'bg-slate-200 text-slate-700',
};

export function GrdDetailPanel({ detail }: GrdDetailPanelProps) {
  const summary = summarizeRecipients(detail.destinatarios);
  const items = detail.items ?? [];
  const logs = detail.distributionLogs ?? [];

  return (
    <div data-testid="grd-detail-panel" className="p-5 bg-slate-50 space-y-5">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-600">
        <span className="inline-flex items-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
          Snapshot:
          <span className="font-mono" title={detail.snapshotHash ?? undefined}>
            {shortSnapshotHash(detail.snapshotHash)}
          </span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Clock className="w-3.5 h-3.5 text-slate-500" />
          Prazo de acknowledgment: {formatGrdDateTime(detail.acknowledgmentDueAt)}
        </span>
        {detail.supersedesTransmittal && (
          <span className="font-semibold text-amber-700">
            Substitui {detail.supersedesTransmittal.codigo} — {detail.supersedesTransmittal.assunto}
          </span>
        )}
        {detail.supersededByTransmittals && detail.supersededByTransmittals.length > 0 && (
          <span className="font-semibold text-slate-500">
            Substituída por {detail.supersededByTransmittals.map((t) => t.codigo).join(', ')}
          </span>
        )}
      </div>

      <section>
        <h4 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-600 mb-2">
          <FileText className="w-3.5 h-3.5" />
          Itens do snapshot ({items.length})
        </h4>
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-100 text-slate-500 uppercase text-left">
              <tr>
                <th className="px-3 py-2">Código</th>
                <th className="px-3 py-2">Título</th>
                <th className="px-3 py-2">Disciplina</th>
                <th className="px-3 py-2">Rev.</th>
                <th className="px-3 py-2">Substitui</th>
                <th className="px-3 py-2">Hash</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((item) => (
                <tr key={item.id}>
                  <td className="px-3 py-2 font-semibold text-slate-800">{item.codigoDocumento ?? '—'}</td>
                  <td className="px-3 py-2 text-slate-600">{item.titulo ?? '—'}</td>
                  <td className="px-3 py-2 text-slate-500">{item.disciplina ?? '—'}</td>
                  <td className="px-3 py-2 font-bold text-slate-700">{item.versionLabel ?? '—'}</td>
                  <td className="px-3 py-2 text-amber-700">
                    {item.supersededRevision?.versionLabel ?? (item.supersededRevisionId ? `#${item.supersededRevisionId}` : '—')}
                  </td>
                  <td className="px-3 py-2 font-mono text-slate-500" title={item.fileHash ?? undefined}>
                    {shortSnapshotHash(item.fileHash)}
                  </td>
                </tr>
              ))}
              {items.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-4 text-center text-slate-400">
                    Sem itens registrados.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h4 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-600 mb-2">
          <Users className="w-3.5 h-3.5" />
          Destinatários ({summary.confirmado}/{summary.total} confirmados)
        </h4>
        <div className="space-y-1.5">
          {(detail.destinatarios ?? []).map((recipient) => (
            <div
              key={recipient.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
            >
              <div className="min-w-0">
                <p className="font-semibold text-slate-800">
                  {recipient.nome}
                  <span className="ml-1.5 font-normal text-slate-400">
                    {recipient.tipo === 'INTERNO' ? 'Interno' : 'Externo'}
                  </span>
                </p>
                <p className="text-slate-500 truncate">
                  {[recipient.email, recipient.organizacao].filter(Boolean).join(' · ') || 'Sem contato informado'}
                </p>
                {recipient.status === 'CONFIRMADO' && (
                  <p className="text-emerald-700 mt-0.5">
                    Confirmado por {recipient.acknowledgmentName ?? recipient.nome} em{' '}
                    {formatGrdDateTime(recipient.acknowledgedAt)}
                    {recipient.acknowledgmentNote ? ` — “${recipient.acknowledgmentNote}”` : ''}
                  </p>
                )}
              </div>
              <span
                className={`px-2 py-0.5 rounded-full font-bold whitespace-nowrap ${
                  STATUS_BADGE[recipient.status] ?? 'bg-slate-100 text-slate-600'
                }`}
              >
                {recipientStatusLabel(recipient.status)}
              </span>
            </div>
          ))}
          {(detail.destinatarios ?? []).length === 0 && (
            <p className="text-xs text-slate-400">Nenhum destinatário registrado.</p>
          )}
        </div>
      </section>

      <section>
        <h4 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-600 mb-2">
          <History className="w-3.5 h-3.5" />
          Log de distribuição ({logs.length})
        </h4>
        <ol className="space-y-1.5">
          {logs.map((log) => (
            <li
              key={log.id}
              className="flex flex-wrap items-baseline justify-between gap-2 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs"
            >
              <span className="font-semibold text-slate-700">
                {distributionActionLabel(log.action)}
                {log.recipient && (
                  <span className="ml-1.5 font-normal text-slate-500">→ {log.recipient.nome}</span>
                )}
                {log.user && (
                  <span className="ml-1.5 font-normal text-slate-400">por {log.user.nome}</span>
                )}
              </span>
              <span className="text-slate-400">{formatGrdDateTime(log.createdAt)}</span>
            </li>
          ))}
          {logs.length === 0 && <li className="text-xs text-slate-400">Sem eventos registrados.</li>}
        </ol>
      </section>
    </div>
  );
}
