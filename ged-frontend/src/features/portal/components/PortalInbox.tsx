import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  FileText,
  Inbox,
  Loader2,
  MessageSquare,
  PackageCheck,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { getApiErrorMessage } from '../../../lib/errors';
import {
  portalService,
  type PortalDecisionStatus,
  type PortalInboxApprovalItem,
  type PortalInboxGrdItem,
  type PortalInboxItem,
  type PortalInboxResult,
} from '../services/portal.service';
import type { ApprovalChecklistItem } from '../../documents/types/document.types';

interface PortalInboxProps {
  inbox: PortalInboxResult | null;
  isLoading: boolean;
  onRefresh: () => Promise<void> | void;
}

function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleDateString('pt-BR');
}

export function PortalInbox({ inbox, isLoading, onRefresh }: PortalInboxProps) {
  const [activeItemId, setActiveItemId] = useState<string | null>(null);
  const [actionKind, setActionKind] = useState<'DECISION' | 'ACK' | null>(null);
  const [decisionStatus, setDecisionStatus] = useState<PortalDecisionStatus>('APROVADO');
  const [comments, setComments] = useState('');
  const [checklist, setChecklist] = useState<ApprovalChecklistItem[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [ackNome, setAckNome] = useState('');
  const [ackNote, setAckNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const closeAction = () => {
    setActiveItemId(null);
    setActionKind(null);
    setActionError(null);
    setComments('');
    setChecklist([]);
    setFile(null);
    setAckNome('');
    setAckNote('');
  };

  const openDecision = (item: PortalInboxApprovalItem) => {
    setFeedback(null);
    setActionError(null);
    setActiveItemId(item.id);
    setActionKind('DECISION');
    setDecisionStatus('APROVADO');
    setComments('');
    setChecklist(item.checklist.map((entry) => ({ ...entry })));
    setFile(null);
  };

  const openAck = (item: PortalInboxGrdItem) => {
    setFeedback(null);
    setActionError(null);
    setActiveItemId(item.id);
    setActionKind('ACK');
    setAckNome(item.recipientName);
    setAckNote('');
  };

  const toggleChecklist = (index: number) => {
    setChecklist((previous) =>
      previous.map((entry, entryIndex) =>
        entryIndex === index ? { ...entry, checked: !entry.checked } : entry
      )
    );
  };

  const submitDecision = async (item: PortalInboxApprovalItem) => {
    setActionError(null);
    if (decisionStatus !== 'APROVADO' && !comments.trim()) {
      setActionError('Informe os comentários/justificativa para este parecer.');
      return;
    }
    setSubmitting(true);
    try {
      const result = await portalService.decideApproval(
        item.approvalId,
        decisionStatus,
        comments,
        file,
        checklist
      );
      setFeedback(result.message || 'Parecer registrado com sucesso.');
      closeAction();
      await onRefresh();
    } catch (error) {
      setActionError(getApiErrorMessage(error, 'Não foi possível registrar o parecer.'));
    } finally {
      setSubmitting(false);
    }
  };

  const submitAck = async (item: PortalInboxGrdItem) => {
    setActionError(null);
    setSubmitting(true);
    try {
      const result = await portalService.acknowledgeGrd(item.recipientId, {
        nome: ackNome.trim() || undefined,
        note: ackNote.trim() || undefined,
      });
      setFeedback(result.message || 'Recebimento confirmado com sucesso.');
      closeAction();
      await onRefresh();
    } catch (error) {
      setActionError(getApiErrorMessage(error, 'Não foi possível confirmar o recebimento.'));
    } finally {
      setSubmitting(false);
    }
  };

  const renderItem = (item: PortalInboxItem) => {
    const isActive = activeItemId === item.id;

    if (item.type === 'CLIENT_APPROVAL') {
      return (
        <div
          key={item.id}
          className="border border-gray-200 rounded-xl p-4 bg-white"
          data-testid={`inbox-item-${item.id}`}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="p-2 bg-amber-50 rounded-lg">
                <FileText className="w-5 h-5 text-amber-600" />
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-amber-700">
                  Análise do cliente
                </p>
                <Link
                  to={`/portal/documentos/${item.documentId}`}
                  className="font-semibold text-gray-800 hover:text-blue-600"
                >
                  {item.codigoDocumento} — {item.titulo}
                </Link>
                <p className="text-xs text-gray-500 mt-1">
                  {item.contractCodigo} · {item.contractNome} · Revisão {item.versionLabel}
                  {item.disciplina ? ` · ${item.disciplina}` : ''}
                </p>
                <p className="text-xs text-gray-400 mt-1 flex items-center gap-1">
                  <Clock3 className="w-3 h-3" />
                  Solicitado em {formatDate(item.requestedAt)}
                  {item.dueAt ? ` · Prazo ${formatDate(item.dueAt)}` : ''}
                </p>
              </div>
            </div>

            {item.canDecide ? (
              <button
                type="button"
                onClick={() => (isActive ? closeAction() : openDecision(item))}
                className="inline-flex items-center gap-2 px-3 py-2 text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 rounded-lg transition"
              >
                <MessageSquare className="w-4 h-4" />
                Registrar parecer
              </button>
            ) : (
              <span className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium bg-gray-100 text-gray-600 rounded-lg">
                <ShieldCheck className="w-3.5 h-3.5" />
                Somente leitura
              </span>
            )}
          </div>

          {isActive && actionKind === 'DECISION' && (
            <div className="mt-4 border-t border-gray-100 pt-4 space-y-3">
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ['APROVADO', 'Aprovar', 'bg-emerald-600 hover:bg-emerald-700'],
                    [
                      'APROVADO_COM_COMENTARIOS',
                      'Aprovar com comentários',
                      'bg-amber-600 hover:bg-amber-700',
                    ],
                    ['REPROVADO', 'Reprovar', 'bg-red-600 hover:bg-red-700'],
                  ] as const
                ).map(([value, label, classes]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setDecisionStatus(value)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition ${
                      decisionStatus === value
                        ? `${classes} text-white`
                        : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {checklist.length > 0 && (
                <div className="space-y-1.5 bg-gray-50 rounded-lg p-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                    Checklist de análise
                  </p>
                  {checklist.map((entry, index) => (
                    <label key={entry.label} className="flex items-center gap-2 text-sm text-gray-700">
                      <input
                        type="checkbox"
                        checked={entry.checked}
                        onChange={() => toggleChecklist(index)}
                        className="rounded border-gray-300"
                      />
                      {entry.label}
                    </label>
                  ))}
                </div>
              )}

              <textarea
                value={comments}
                onChange={(event) => setComments(event.target.value)}
                rows={3}
                placeholder="Comentários ou justificativa do parecer"
                className="w-full border border-gray-300 rounded-lg p-3 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />

              <div className="flex flex-wrap items-center gap-3">
                <input
                  type="file"
                  accept="application/pdf"
                  onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                  className="text-xs text-gray-600"
                  aria-label="Anexar PDF comentado"
                />
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void submitDecision(item)}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-60 rounded-lg transition"
                >
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4" />
                  )}
                  Enviar parecer
                </button>
                <button
                  type="button"
                  onClick={closeAction}
                  className="text-sm text-gray-500 hover:text-gray-700"
                >
                  Cancelar
                </button>
              </div>

              {actionError && (
                <p className="text-sm text-red-600 flex items-center gap-1">
                  <AlertTriangle className="w-4 h-4" />
                  {actionError}
                </p>
              )}
            </div>
          )}
        </div>
      );
    }

    return (
      <div
        key={item.id}
        className="border border-gray-200 rounded-xl p-4 bg-white"
        data-testid={`inbox-item-${item.id}`}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="p-2 bg-indigo-50 rounded-lg">
              <PackageCheck className="w-5 h-5 text-indigo-600" />
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-indigo-700">
                Ciência de GRD
              </p>
              <p className="font-semibold text-gray-800">
                {item.codigo} — {item.assunto}
              </p>
              <p className="text-xs text-gray-500 mt-1">
                {item.contractCodigo} · {item.contractNome}
                {item.acknowledgmentDueAt
                  ? ` · Prazo para confirmação ${formatDate(item.acknowledgmentDueAt)}`
                  : ''}
              </p>
              {item.documents.length > 0 && (
                <ul className="mt-2 text-xs text-gray-600 space-y-0.5">
                  {item.documents.map((doc, index) => (
                    <li key={`${doc.codigoDocumento}-${index}`}>
                      {doc.codigoDocumento} — {doc.titulo} ({doc.versionLabel})
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {item.canAcknowledge ? (
            <button
              type="button"
              onClick={() => (isActive ? closeAction() : openAck(item))}
              className="inline-flex items-center gap-2 px-3 py-2 text-sm font-medium bg-indigo-600 text-white hover:bg-indigo-700 rounded-lg transition"
            >
              <CheckCircle2 className="w-4 h-4" />
              Confirmar recebimento
            </button>
          ) : (
            <span className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium bg-gray-100 text-gray-600 rounded-lg">
              <ShieldCheck className="w-3.5 h-3.5" />
              Somente leitura
            </span>
          )}
        </div>

        {isActive && actionKind === 'ACK' && (
          <div className="mt-4 border-t border-gray-100 pt-4 space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm">
                <span className="block text-xs font-medium text-gray-600 mb-1">Nome de quem confirma</span>
                <input
                  type="text"
                  value={ackNome}
                  onChange={(event) => setAckNome(event.target.value)}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </label>
              <label className="text-sm">
                <span className="block text-xs font-medium text-gray-600 mb-1">Observação (opcional)</span>
                <input
                  type="text"
                  value={ackNote}
                  onChange={(event) => setAckNote(event.target.value)}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={submitting}
                onClick={() => void submitAck(item)}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-60 rounded-lg transition"
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-4 h-4" />
                )}
                Confirmar
              </button>
              <button
                type="button"
                onClick={closeAction}
                className="text-sm text-gray-500 hover:text-gray-700"
              >
                Cancelar
              </button>
            </div>

            {actionError && (
              <p className="text-sm text-red-600 flex items-center gap-1">
                <AlertTriangle className="w-4 h-4" />
                {actionError}
              </p>
            )}
          </div>
        )}
      </div>
    );
  };

  const items = inbox?.items ?? [];

  return (
    <section className="mb-10" aria-label="Caixa de entrada do portal">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div className="flex items-center gap-2">
          <Inbox className="w-5 h-5 text-blue-600" />
          <h2 className="text-lg font-bold text-gray-800">Caixa de entrada</h2>
        </div>
        {inbox && (
          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
            <span className="px-2 py-1 rounded bg-amber-100 text-amber-800">
              {inbox.summary.pendingApprovals} aguardando análise
            </span>
            <span className="px-2 py-1 rounded bg-indigo-100 text-indigo-800">
              {inbox.summary.pendingGrdAcknowledgments} GRD(s) para ciência
            </span>
          </div>
        )}
      </div>

      {feedback && (
        <div className="mb-3 flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-700">
          <CheckCircle2 className="w-4 h-4" />
          {feedback}
        </div>
      )}

      {isLoading && !inbox && (
        <div className="flex items-center gap-2 text-sm text-gray-500">
          <Loader2 className="w-4 h-4 animate-spin" />
          Carregando pendências...
        </div>
      )}

      {!isLoading && items.length === 0 && (
        <div className="bg-white border border-dashed border-gray-300 rounded-xl p-6 text-sm text-gray-500 flex items-center gap-2">
          <XCircle className="w-4 h-4 text-gray-400" />
          Nenhuma pendência no momento.
        </div>
      )}

      {items.length > 0 && <div className="space-y-3">{items.map(renderItem)}</div>}
    </section>
  );
}
