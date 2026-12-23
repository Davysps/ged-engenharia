import { useCallback, useEffect, useState } from 'react';
import { MessageSquare, CheckCircle2, RotateCcw, Trash2, Send, Wifi, WifiOff, Loader2 } from 'lucide-react';
import { collaborationService } from '../services/collaboration.service';
import { useCollaborationEvents } from '../hooks/useCollaborationEvents';
import type { CollaborationComment } from '../types/collaboration.types';

interface Props {
  contractId: number;
  documentId: number;
  revisionId?: number | null;
  canWrite: boolean;
  currentUserId?: number;
  isManager?: boolean;
}

export function CollaborationPanel({ contractId, documentId, revisionId, canWrite, currentUserId, isManager }: Props) {
  const [comments, setComments] = useState<CollaborationComment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [body, setBody] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    try {
      setError(null);
      const data = await collaborationService.list(contractId, documentId, revisionId ?? undefined);
      setComments(data);
    } catch (err: unknown) {
      const msg = err && typeof err === 'object' && 'response' in err
        ? (err as { response?: { data?: { error?: string } } }).response?.data?.error
        : null;
      setError(msg || 'Não foi possível carregar os comentários.');
    } finally {
      setLoading(false);
    }
  }, [contractId, documentId, revisionId]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!cancelled) await load();
    })();
    return () => { cancelled = true; };
  }, [load]);

  const { connected, presence } = useCollaborationEvents({
    contractId,
    documentId,
    enabled: !!contractId && !!documentId,
    onEvent: (event, data) => {
      if (!data || typeof data !== 'object') return;
      const payload = data as { comment?: CollaborationComment; commentId?: number };
      if (event === 'comment.created' && payload.comment) {
        const c = payload.comment as CollaborationComment;
        if (revisionId && c.revisionId !== revisionId) return;
        setComments((prev) => prev.some((x) => x.id === c.id) ? prev : [...prev, c]);
      }
      if (event === 'comment.updated' && payload.comment) {
        const c = payload.comment as CollaborationComment;
        if (revisionId && c.revisionId !== revisionId) return;
        setComments((prev) => prev.map((x) => (x.id === c.id ? c : x)));
      }
      if (event === 'comment.deleted' && typeof payload.commentId === 'number') {
        setComments((prev) => prev.filter((x) => x.id !== payload.commentId));
      }
    },
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = body.trim();
    if (!text || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const created = await collaborationService.create(contractId, documentId, text, revisionId ?? null);
      setComments((prev) => prev.some((x) => x.id === created.id) ? prev : [...prev, created]);
      setBody('');
    } catch (err: unknown) {
      const msg = err && typeof err === 'object' && 'response' in err
        ? (err as { response?: { data?: { error?: string } } }).response?.data?.error
        : null;
      setError(msg || 'Falha ao enviar comentário.');
    } finally {
      setSubmitting(false);
    }
  };

  const canManage = (c: CollaborationComment) => isManager || c.author.id === currentUserId;

  const toggleResolved = async (c: CollaborationComment) => {
    try {
      const updated = await collaborationService.update(contractId, c.id, { resolved: c.status !== 'RESOLVED' });
      setComments((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
    } catch {
      setError('Não foi possível atualizar o comentário.');
    }
  };

  const remove = async (c: CollaborationComment) => {
    if (!window.confirm('Excluir este comentário?')) return;
    try {
      await collaborationService.remove(contractId, c.id);
      setComments((prev) => prev.filter((x) => x.id !== c.id));
    } catch {
      setError('Não foi possível excluir o comentário.');
    }
  };


  return (
    <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-6 mt-6">
      <div className="flex items-center justify-between gap-3 mb-4 pb-4 border-b border-gray-100">
        <div className="flex items-center gap-2">
          <MessageSquare className="w-5 h-5 text-indigo-600" />
          <h2 className="text-xl font-bold text-gray-800">Colaboração</h2>
          <span className="text-xs text-gray-500">({comments.length})</span>
        </div>
        <div className="flex items-center gap-3 text-xs">
          <div className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-full ${connected ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-500'}`}>
            {connected ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            {connected ? 'Ao vivo' : 'Reconectando...'}
          </div>
          {presence.length > 0 && (
            <div className="text-gray-500" title={presence.map((p) => p.nome).join(', ')}>
              {presence.length} online
            </div>
          )}
        </div>
      </div>

      {presence.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-2">
          {presence.map((p) => (
            <span key={p.userId} className="inline-flex items-center gap-1 px-2 py-1 bg-indigo-50 text-indigo-700 rounded-full text-[11px] font-medium">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
              {p.nome}
            </span>
          ))}
        </div>
      )}

      {error && <div className="mb-3 text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{error}</div>}

      {canWrite && (
        <form onSubmit={handleSubmit} className="mb-4">
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={3}
            maxLength={4000}
            placeholder="Escreva um comentário para a equipe..."
            className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-200 focus:border-indigo-400 resize-y"
          />
          <div className="mt-2 flex items-center justify-between">
            <span className="text-[11px] text-gray-400">{body.length}/4000</span>
            <button
              type="submit"
              disabled={submitting || !body.trim()}
              className="inline-flex items-center gap-2 px-3 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-lg text-sm font-medium"
            >
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              Comentar
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="text-sm text-gray-500 py-4">Carregando comentários...</div>
      ) : comments.length === 0 ? (
        <div className="text-sm text-gray-500 py-4 border border-dashed border-gray-200 rounded-lg text-center">
          Nenhum comentário ainda. Use este espaço para alinhamentos da revisão.
        </div>
      ) : (
        <div className="space-y-3 max-h-[420px] overflow-auto pr-1">
          {comments.map((c) => {
            const resolved = c.status === 'RESOLVED';
            return (
              <div key={c.id} className={`border rounded-lg p-3 ${resolved ? 'bg-gray-50 border-gray-200' : 'bg-white border-indigo-100'}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold text-gray-800">{c.author.nome}</span>
                      <span className="text-[11px] text-gray-400">{new Date(c.createdAt).toLocaleString('pt-BR')}</span>
                      {resolved && <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 font-semibold uppercase">Resolvido</span>}
                      {c.revisionId && revisionId && c.revisionId !== revisionId && <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">outra revisão</span>}
                    </div>
                    <p className={`mt-1.5 text-sm whitespace-pre-wrap ${resolved ? 'text-gray-500' : 'text-gray-700'}`}>{c.body}</p>
                    {resolved && c.resolvedBy && (
                      <p className="mt-1 text-[11px] text-gray-400">Resolvido por {c.resolvedBy.nome}{c.resolvedAt ? ` em ${new Date(c.resolvedAt).toLocaleString('pt-BR')}` : ''}</p>
                    )}
                  </div>
                  {canManage(c) && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => void toggleResolved(c)}
                        className="p-1.5 text-gray-400 hover:text-emerald-600 hover:bg-emerald-50 rounded"
                        title={resolved ? 'Reabrir' : 'Resolver'}
                      >
                        {resolved ? <RotateCcw className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4" />}
                      </button>
                      <button
                        onClick={() => void remove(c)}
                        className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded"
                        title="Excluir"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}


