import { useEffect, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock3,
  Download,
  FileText,
  Loader2,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../../contexts/AuthContext';
import { getApiErrorMessage } from '../../../lib/errors';
import {
  portalRoleLabel,
  portalService,
  type PortalDocumentDetail,
} from '../services/portal.service';

const APPROVAL_STATUS_LABEL: Record<string, string> = {
  PENDENTE: 'Aguardando análise',
  APROVADO: 'Aprovado',
  APROVADO_COM_COMENTARIOS: 'Aprovado com comentários',
  REPROVADO: 'Reprovado',
};

function ApprovalStatusBadge({ status }: { status: string }) {
  if (status === 'PENDENTE') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded-full bg-amber-100 text-amber-800">
        <Clock3 className="w-3 h-3" />
        {APPROVAL_STATUS_LABEL[status] ?? status}
      </span>
    );
  }
  if (status === 'REPROVADO') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded-full bg-red-100 text-red-800">
        <XCircle className="w-3 h-3" />
        {APPROVAL_STATUS_LABEL[status] ?? status}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded-full bg-emerald-100 text-emerald-800">
      <CheckCircle2 className="w-3 h-3" />
      {APPROVAL_STATUS_LABEL[status] ?? status}
    </span>
  );
}

export function PortalDocumentPage() {
  const { documentId } = useParams<{ documentId: string }>();
  const { user } = useAuth();

  const [document, setDocument] = useState<PortalDocumentDetail | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const parsedId = Number(documentId);
  const isValidId = Number.isInteger(parsedId) && parsedId > 0;

  useEffect(() => {
    let active = true;
    if (!isValidId) return;
    portalService
      .getDocument(parsedId)
      .then((data) => {
        if (active) setDocument(data);
      })
      .catch((err: unknown) => {
        if (active) setError(getApiErrorMessage(err, 'Não foi possível carregar o documento.'));
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isValidId, parsedId]);

  if (user && !user.isClient) {
    return <Navigate to="/dashboard" replace />;
  }

  const displayError = !isValidId ? 'Documento inválido.' : error;
  const displayLoading = isValidId && isLoading;

  const revisions = document
    ? [...document.revisions].sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      )
    : [];

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-white border-b border-gray-100">
        <div className="max-w-5xl mx-auto px-6 py-4 flex items-center justify-between gap-4">
          <Link
            to="/portal"
            className="inline-flex items-center gap-2 text-sm font-medium text-gray-600 hover:text-blue-600"
          >
            <ArrowLeft className="w-4 h-4" />
            Voltar ao portal
          </Link>
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-500">
            <ShieldCheck className="w-3.5 h-3.5" />
            Portal do cliente
          </span>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-6 py-8">
        {displayLoading && (
          <div className="flex items-center gap-2 text-gray-500">
            <Loader2 className="w-5 h-5 animate-spin" />
            Carregando documento...
          </div>
        )}

        {!displayLoading && displayError && (
          <div className="bg-white border border-red-200 rounded-xl p-6 text-red-600 flex items-center gap-2">
            <AlertTriangle className="w-5 h-5" />
            {displayError}
          </div>
        )}

        {!displayLoading && !displayError && document && (
          <>
            <div className="flex items-start gap-3 mb-6">
              <div className="p-2.5 bg-blue-50 rounded-lg">
                <FileText className="w-6 h-6 text-blue-600" />
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                  {document.contract.codigo} · {document.contract.nome}
                </p>
                <h1 className="text-2xl font-bold text-gray-800">
                  {document.codigoDocumento} — {document.titulo}
                </h1>
                <p className="text-sm text-gray-500 mt-1">
                  {document.contractDiscipline?.nome ?? 'Sem disciplina'}
                  {document.clientRole ? ` · ${portalRoleLabel(document.clientRole)}` : ''}
                </p>
              </div>
            </div>

            {revisions.length === 0 && (
              <div className="bg-white border border-dashed border-gray-300 rounded-xl p-8 text-center text-sm text-gray-500">
                Nenhuma revisão disponível para análise.
              </div>
            )}

            <div className="space-y-4">
              {revisions.map((revision) => (
                <section
                  key={revision.id}
                  className="bg-white border border-gray-200 rounded-xl shadow-sm overflow-hidden"
                  data-testid={`portal-revision-${revision.id}`}
                >
                  <div className="px-5 py-4 border-b border-gray-100 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="font-semibold text-gray-800">
                        Revisão {revision.versionLabel}
                      </p>
                      <p className="text-xs text-gray-500">
                        Status: {revision.status.replace(/_/g, ' ')}
                      </p>
                    </div>
                    {revision.filePath && (
                      <a
                        href={revision.filePath}
                        target="_blank"
                        rel="noopener noreferrer"
                        download
                        className="inline-flex items-center gap-2 px-3 py-2 text-sm font-medium bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg transition"
                      >
                        <Download className="w-4 h-4" />
                        Baixar arquivo
                      </a>
                    )}
                  </div>

                  <div className="p-5 space-y-3">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                        Análise do cliente
                      </p>
                      {revision.approvalWorkflows.length === 0 ? (
                        <p className="text-sm text-gray-500 mt-1">
                          Nenhum parecer registrado para esta revisão.
                        </p>
                      ) : (
                        <ul className="mt-2 space-y-2">
                          {revision.approvalWorkflows.map((approval) => (
                            <li
                              key={approval.id}
                              className="border border-gray-100 rounded-lg p-3 bg-gray-50/60"
                            >
                              <div className="flex flex-wrap items-center gap-2">
                                <ApprovalStatusBadge status={approval.status} />
                                <span className="text-sm font-medium text-gray-800">
                                  {approval.reviewer?.nome ?? 'Aguardando análise'}
                                </span>
                                {approval.reviewedAt && (
                                  <span className="text-xs text-gray-400">
                                    {new Date(approval.reviewedAt).toLocaleString('pt-BR')}
                                  </span>
                                )}
                              </div>
                              {approval.comments && (
                                <p className="mt-2 text-sm text-gray-700 whitespace-pre-wrap">
                                  {approval.comments}
                                </p>
                              )}
                              {approval.commentedFileUrl && (
                                <a
                                  href={approval.commentedFileUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  download
                                  className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-indigo-700 hover:text-indigo-800"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  Baixar PDF comentado
                                </a>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                </section>
              ))}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
