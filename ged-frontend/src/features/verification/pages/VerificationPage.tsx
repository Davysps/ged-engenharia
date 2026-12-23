import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  FileText,
  Loader2,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import {
  publicVerificationService,
  type PublicVerification,
} from '../../../services/verification.service';
import { getApiErrorMessage } from '../../../lib/errors';
import { brand } from '../../../lib/brand';

type VerificationState = 'vigente' | 'superada' | 'nao_aprovada';

const REVISION_STATUS_LABEL: Record<string, string> = {
  EM_ELABORACAO: 'Em elaboração',
  EM_REVISAO: 'Em revisão',
  APROVADO: 'Aprovado',
  REJEITADO: 'Rejeitado',
  OBSOLETO: 'Obsoleto',
};

// eslint-disable-next-line react-refresh/only-export-components -- helper puro co-locado à página
export function resolveVerificationState(data: PublicVerification): VerificationState {
  if (!data.isCurrent) return 'superada';
  if (data.revision.status !== 'APROVADO') return 'nao_aprovada';
  return 'vigente';
}

function formatDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('pt-BR');
}

function getErrorCode(error: unknown): string | null {
  if (error && typeof error === 'object' && 'response' in error) {
    const response = (error as { response?: { data?: { code?: string } } }).response;
    return response?.data?.code ?? null;
  }
  return null;
}

export function VerificationPage() {
  const { token } = useParams<{ token: string }>();

  const [data, setData] = useState<PublicVerification | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);

  useEffect(() => {
    if (!token) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- token ausente na rota
      setIsLoading(false);
      setError('Token de verificação ausente.');
      setErrorCode('VERIFICATION_INVALID');
      return;
    }
    let active = true;
    publicVerificationService
      .verify(token)
      .then((response) => {
        if (!active) return;
        setData(response);
        setError(null);
        setErrorCode(null);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(getApiErrorMessage(err, 'Não foi possível validar este QR code.'));
        setErrorCode(getErrorCode(err));
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token]);

  if (isLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="flex flex-col items-center text-slate-500">
          <Loader2 className="w-8 h-8 animate-spin text-blue-600 mb-3" />
          <p className="text-sm">Validando QR code de verificação...</p>
        </div>
      </div>
    );
  }

  if (error || !data) {
    const isExpired = errorCode === 'VERIFICATION_EXPIRED';
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white rounded-xl shadow-lg border border-gray-100 p-8 text-center space-y-4">
          <div className="mx-auto p-3 bg-red-50 rounded-full w-fit">
            <XCircle className="w-8 h-8 text-red-600" />
          </div>
          <h1 className="text-xl font-bold text-slate-800">
            {isExpired ? 'Verificação expirada' : 'Verificação inválida'}
          </h1>
          <p className="text-sm text-slate-600">
            {error ?? 'Este QR code não pôde ser validado.'}
          </p>
          <p className="text-[11px] font-semibold uppercase tracking-widest text-slate-400">
            {brand.company} — {brand.product}
          </p>
        </div>
      </div>
    );
  }

  const state = resolveVerificationState(data);
  const primaryColor = /^#[0-9a-fA-F]{6}$/.test(data.organization.primaryColor)
    ? data.organization.primaryColor
    : '#0B2230';

  const stateConfig = {
    vigente: {
      icon: CheckCircle2,
      badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      title: 'Revisão vigente e aprovada',
      description: 'Esta é a revisão atual do documento e ela está aprovada.',
    },
    superada: {
      icon: AlertTriangle,
      badgeClass: 'bg-amber-50 text-amber-700 border-amber-200',
      title: 'Revisão superada',
      description: 'Existe uma revisão mais recente para este documento.',
    },
    nao_aprovada: {
      icon: AlertCircle,
      badgeClass: 'bg-orange-50 text-orange-700 border-orange-200',
      title: 'Revisão vigente não aprovada',
      description: 'Esta é a revisão atual, mas ela ainda não está aprovada.',
    },
  }[state];
  const StateIcon = stateConfig.icon;

  return (
    <div className="min-h-screen bg-slate-50 py-10 px-4">
      <div className="max-w-2xl mx-auto bg-white rounded-2xl shadow-lg border border-gray-100 overflow-hidden">
        <header className="p-6 text-white flex items-center gap-3" style={{ backgroundColor: primaryColor }}>
          {data.organization.logoUrl ? (
            <img
              src={data.organization.logoUrl}
              alt={`Logo ${data.organization.organizationName}`}
              className="w-10 h-10 rounded-lg object-contain bg-white/90 p-1"
            />
          ) : (
            <span className="w-10 h-10 rounded-lg bg-white/20 flex items-center justify-center">
              <ShieldCheck className="w-6 h-6" />
            </span>
          )}
          <div>
            <p className="text-lg font-bold leading-tight">{data.organization.portalTitle}</p>
            <p className="text-xs opacity-80">{data.organization.organizationName}</p>
          </div>
        </header>

        <main className="p-6 space-y-6">
          <div className={`rounded-xl border p-4 flex items-start gap-3 ${stateConfig.badgeClass}`}>
            <StateIcon className="w-6 h-6 shrink-0 mt-0.5" />
            <div>
              <h1 className="font-bold">{stateConfig.title}</h1>
              <p className="text-sm opacity-90">{stateConfig.description}</p>
            </div>
          </div>

          <section className="space-y-3">
            <div className="flex items-center gap-2 text-slate-700 font-semibold">
              <FileText className="w-5 h-5 text-slate-500" />
              Documento
            </div>
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-slate-50 rounded-xl p-4 text-sm">
              <div>
                <dt className="text-slate-500">Código</dt>
                <dd className="font-semibold text-slate-800">{data.document.codigoDocumento}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Título</dt>
                <dd className="font-semibold text-slate-800">{data.document.titulo}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Disciplina</dt>
                <dd className="font-semibold text-slate-800">
                  {data.document.disciplina ?? 'Não informada'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Contrato</dt>
                <dd className="font-semibold text-slate-800">
                  {data.contract.codigo} — {data.contract.nome}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Revisão</dt>
                <dd className="font-semibold text-slate-800">{data.revision.versionLabel}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Status</dt>
                <dd className="font-semibold text-slate-800">
                  {REVISION_STATUS_LABEL[data.revision.status] ?? data.revision.status}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Estado da informação</dt>
                <dd className="font-semibold text-slate-800">
                  {data.revision.informationState ?? '—'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Código de adequação</dt>
                <dd className="font-semibold text-slate-800">
                  {data.revision.suitabilityCode ?? '—'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Emitida em</dt>
                <dd className="font-semibold text-slate-800">
                  {formatDateTime(data.revision.createdAt)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Verificado em</dt>
                <dd className="font-semibold text-slate-800">
                  {formatDateTime(data.verifiedAt)}
                </dd>
              </div>
            </dl>
          </section>

          {data.organization.supportEmail && (
            <p className="text-xs text-slate-500">
              Suporte: {data.organization.supportEmail}
            </p>
          )}
        </main>

        <footer className="px-6 py-4 bg-slate-50 border-t border-gray-100 text-xs text-slate-400 flex justify-between gap-4">
          <span>{data.organization.footerText ?? `${data.organization.organizationName}`}</span>
          <span>Verificação pública segura</span>
        </footer>
      </div>
    </div>
  );
}
