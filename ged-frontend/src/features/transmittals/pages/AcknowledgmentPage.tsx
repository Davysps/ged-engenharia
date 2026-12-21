import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  FileText,
  Loader2,
  Send,
  ShieldCheck,
} from 'lucide-react';
import {
  publicTransmittalService,
  type PublicAcknowledgmentPreview,
  type PublicAcknowledgmentResult,
} from '../../transmittals/services/transmittal.service';
import { formatGrdDateTime, shortSnapshotHash } from '../../transmittals/lib/grd';
import { getApiErrorMessage } from '../../../lib/errors';
import { brand } from '../../../lib/brand';

export function AcknowledgmentPage() {
  const { token } = useParams<{ token: string }>();

  const [preview, setPreview] = useState<PublicAcknowledgmentPreview | null>(null);
  const [ackResult, setAckResult] = useState<PublicAcknowledgmentResult | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [nome, setNome] = useState('');
  const [note, setNote] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    let active = true;
    publicTransmittalService
      .preview(token)
      .then((data) => {
        if (!active) return;
        setPreview(data);
        setNome(data.recipient.acknowledgmentName ?? data.recipient.nome ?? '');
      })
      .catch((err: unknown) => {
        if (!active) return;
        setLoadError(
          getApiErrorMessage(err, 'Link de acknowledgment inválido ou expirado.')
        );
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!token || !preview) return;
    setFormError(null);
    const trimmedNome = nome.trim();
    if (trimmedNome.length < 2) {
      setFormError('Informe seu nome completo para confirmar o recebimento.');
      return;
    }
    setIsSubmitting(true);
    try {
      const result = await publicTransmittalService.acknowledge(token, {
        nome: trimmedNome,
        note: note.trim() || null,
      });
      setAckResult(result);
    } catch (err) {
      setFormError(getApiErrorMessage(err, 'Não foi possível confirmar o recebimento da GRD.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!token) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white rounded-xl shadow-lg border border-gray-100 p-8 text-center space-y-4">
          <div className="mx-auto p-3 bg-red-50 rounded-full w-fit">
            <AlertTriangle className="w-7 h-7 text-red-600" />
          </div>
          <h1 className="text-xl font-bold text-slate-800">Link indisponível</h1>
          <p className="text-sm text-slate-600">Link de acknowledgment inválido.</p>
        </div>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="flex flex-col items-center text-slate-500">
          <Loader2 className="w-8 h-8 animate-spin text-blue-600 mb-3" />
          <p className="text-sm">Validando link de acknowledgment...</p>
        </div>
      </div>
    );
  }

  if (loadError || !preview) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white rounded-xl shadow-lg border border-gray-100 p-8 text-center space-y-4">
          <div className="mx-auto p-3 bg-red-50 rounded-full w-fit">
            <AlertTriangle className="w-7 h-7 text-red-600" />
          </div>
          <h1 className="text-xl font-bold text-slate-800">Link indisponível</h1>
          <p className="text-sm text-slate-600">
            {loadError ?? 'Link de acknowledgment inválido ou expirado.'}
          </p>
          <p className="text-[11px] font-semibold uppercase tracking-widest text-slate-400">
            {brand.company} · {brand.productLead}
          </p>
        </div>
      </div>
    );
  }

  const { transmittal, recipient } = preview;
  const isConfirmed = recipient.status === 'CONFIRMADO' || ackResult !== null;
  const acknowledgedAt = ackResult?.recipient.acknowledgedAt ?? recipient.acknowledgedAt;
  const acknowledgmentName =
    ackResult?.recipient.acknowledgmentName ?? recipient.acknowledgmentName ?? recipient.nome;
  const acknowledgmentNote = ackResult?.recipient.acknowledgmentNote ?? recipient.acknowledgmentNote;

  return (
    <div className="min-h-screen bg-slate-50 py-8 px-4">
      <div className="mx-auto w-full max-w-4xl space-y-6">
        <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-widest text-slate-400">
              {brand.company} · {brand.productLead}
            </p>
            <h1 className="text-2xl font-bold text-slate-800">Guia de Remessa de Documentos</h1>
            <p className="text-sm text-slate-500">
              {transmittal.codigo} · {transmittal.contract.nome} ({transmittal.contract.codigo})
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-blue-100 text-blue-800 w-fit">
            <ShieldCheck className="w-3.5 h-3.5" />
            {transmittal.proposito.replace(/_/g, ' ')}
          </span>
        </header>

        <section className="bg-white rounded-xl shadow-sm border border-slate-200 p-6 space-y-4">
          <div>
            <h2 className="text-lg font-bold text-slate-800">{transmittal.assunto}</h2>
            {transmittal.mensagem && (
              <p className="text-sm text-slate-600 mt-1 whitespace-pre-line">{transmittal.mensagem}</p>
            )}
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-slate-500">
            <span>Emitida em {formatGrdDateTime(transmittal.createdAt)}</span>
            <span className="inline-flex items-center gap-1">
              <CalendarClock className="w-3.5 h-3.5" />
              Prazo de acknowledgment: {formatGrdDateTime(transmittal.acknowledgmentDueAt)}
            </span>
            <span className="font-mono" title={transmittal.snapshotHash ?? undefined}>
              Snapshot: {shortSnapshotHash(transmittal.snapshotHash)}
            </span>
          </div>
          {transmittal.supersedes && (
            <p className="text-xs font-semibold text-amber-700">
              Esta GRD substitui {transmittal.supersedes.codigo} — {transmittal.supersedes.assunto}
            </p>
          )}
        </section>

        <section className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex items-center gap-2">
            <FileText className="w-4 h-4 text-slate-500" />
            <h3 className="text-sm font-bold text-slate-700 uppercase tracking-wide">
              Documentos do lote ({transmittal.items.length})
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 text-slate-500 uppercase text-left">
                <tr>
                  <th className="px-4 py-2">Código</th>
                  <th className="px-4 py-2">Título</th>
                  <th className="px-4 py-2">Disciplina</th>
                  <th className="px-4 py-2">Rev.</th>
                  <th className="px-4 py-2">Formato</th>
                  <th className="px-4 py-2">Hash</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {transmittal.items.map((item) => (
                  <tr key={item.id}>
                    <td className="px-4 py-2 font-semibold text-slate-800">{item.codigoDocumento ?? '—'}</td>
                    <td className="px-4 py-2 text-slate-600">{item.titulo ?? '—'}</td>
                    <td className="px-4 py-2 text-slate-500">{item.disciplina ?? '—'}</td>
                    <td className="px-4 py-2 font-bold text-slate-700">{item.versionLabel ?? '—'}</td>
                    <td className="px-4 py-2 text-slate-500">{item.format ?? '—'}</td>
                    <td className="px-4 py-2 font-mono text-slate-500" title={item.fileHash ?? undefined}>
                      {shortSnapshotHash(item.fileHash)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="bg-white rounded-xl shadow-sm border border-slate-200 p-6 space-y-4">
          <div>
            <h3 className="text-sm font-bold text-slate-700 uppercase tracking-wide">Destinatário</h3>
            <p className="text-sm font-semibold text-slate-800 mt-1">{recipient.nome}</p>
            <p className="text-xs text-slate-500">
              {[recipient.email, recipient.organizacao, recipient.tipo === 'INTERNO' ? 'Interno' : 'Externo']
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>

          {isConfirmed ? (
            <div
              data-testid="acknowledgment-confirmed"
              className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 space-y-2"
            >
              <div className="flex items-center gap-2 text-emerald-800 font-bold text-sm">
                <CheckCircle2 className="w-5 h-5" />
                Recebimento confirmado
              </div>
              <p className="text-xs text-emerald-900">
                Confirmado por <span className="font-semibold">{acknowledgmentName}</span> em{' '}
                {formatGrdDateTime(acknowledgedAt)}.
              </p>
              {acknowledgmentNote && (
                <p className="text-xs text-emerald-900">Observação: “{acknowledgmentNote}”</p>
              )}
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {formError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {formError}
                </div>
              )}
              <div>
                <label htmlFor="ack-nome" className="block text-sm font-medium text-slate-700 mb-1">
                  Seu nome *
                </label>
                <input
                  id="ack-nome"
                  type="text"
                  required
                  value={nome}
                  onChange={(e) => setNome(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-600 focus:border-blue-600 outline-none"
                />
              </div>
              <div>
                <label htmlFor="ack-note" className="block text-sm font-medium text-slate-700 mb-1">
                  Observação (opcional)
                </label>
                <textarea
                  id="ack-note"
                  rows={3}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Ex: Recebido e conferido."
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-600 focus:border-blue-600 outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={isSubmitting}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-bold text-white bg-blue-800 hover:bg-blue-900 rounded-lg disabled:opacity-50"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Confirmando...
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    Confirmar recebimento
                  </>
                )}
              </button>
            </form>
          )}
        </section>
      </div>
    </div>
  );
}
