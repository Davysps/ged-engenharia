import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  Circle,
  Loader2,
  Rocket,
  XCircle,
} from 'lucide-react';
import { useOrganization } from '../../../contexts/OrganizationContext';
import {
  onboardingService,
  type OrganizationOnboarding,
} from '../../../services/onboarding.service';
import { getApiErrorMessage } from '../../../lib/errors';

// eslint-disable-next-line react-refresh/only-export-components -- helper puro co-locado à página
export function getNextPendingStep(onboarding: OrganizationOnboarding) {
  return onboarding.steps.find((step) => !step.completed) ?? null;
}

export function OnboardingPage() {
  const { activeOrganization } = useOrganization();
  const [onboarding, setOnboarding] = useState<OrganizationOnboarding | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isDismissing, setIsDismissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const organizationId = activeOrganization?.id ?? null;
  const isAdmin = activeOrganization?.role === 'ORG_ADMIN';

  useEffect(() => {
    if (!organizationId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- organização ativa ausente
      setIsLoading(false);
      return;
    }
    let active = true;
    onboardingService
      .get(organizationId)
      .then((data) => {
        if (!active) return;
        setOnboarding(data);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(getApiErrorMessage(err, 'Não foi possível carregar o onboarding.'));
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [organizationId]);

  const handleDismiss = async () => {
    if (!organizationId) return;
    setError(null);
    setSuccess(null);
    setIsDismissing(true);
    try {
      const result = await onboardingService.dismiss(organizationId);
      setOnboarding((previous) =>
        previous
          ? { ...previous, dismissed: true, dismissedAt: result.dismissedAt }
          : previous
      );
      setSuccess('Onboarding dispensado. Você pode voltar a ele quando quiser.');
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, 'Não foi possível dispensar o onboarding.'));
    } finally {
      setIsDismissing(false);
    }
  };

  if (!activeOrganization) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="bg-white border border-gray-200 rounded-xl p-8 max-w-md text-center space-y-4">
          <Rocket className="w-10 h-10 text-slate-400 mx-auto" />
          <h1 className="text-xl font-bold text-slate-800">Onboarding</h1>
          <p className="text-sm text-slate-600">
            Selecione uma organização para ver o guia de primeiros passos.
          </p>
          <Link to="/dashboard" className="inline-flex items-center gap-1 text-blue-600 hover:underline">
            <ArrowLeft className="w-4 h-4" /> Voltar ao dashboard
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 p-6 sm:p-8">
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="flex items-center justify-between gap-4">
          <Link
            to="/dashboard"
            className="inline-flex items-center gap-1 text-sm text-slate-600 hover:text-slate-800"
          >
            <ArrowLeft className="w-4 h-4" /> Voltar ao dashboard
          </Link>
          {isAdmin && onboarding && !onboarding.dismissed && (
            <button
              type="button"
              onClick={() => void handleDismiss()}
              disabled={isDismissing}
              className="inline-flex items-center gap-2 px-3 py-1.5 text-sm font-medium rounded-lg border border-gray-200 text-slate-600 hover:bg-white transition disabled:opacity-60"
            >
              {isDismissing && <Loader2 className="w-4 h-4 animate-spin" />}
              Dispensar onboarding
            </button>
          )}
        </div>

        <header className="bg-white rounded-xl shadow-sm border border-gray-100 p-6">
          <div className="flex items-center gap-3 mb-2">
            <div className="p-2 rounded-lg bg-blue-50">
              <Rocket className="w-6 h-6 text-blue-600" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-slate-800">Primeiros passos</h1>
              <p className="text-sm text-slate-500">
                Configure {onboarding?.organizationName ?? activeOrganization.nome} para
                começar a operar com controle documental completo.
              </p>
            </div>
          </div>

          {isLoading ? (
            <div className="flex items-center gap-2 text-sm text-slate-500 mt-4">
              <Loader2 className="w-4 h-4 animate-spin" /> Carregando progresso...
            </div>
          ) : error && !onboarding ? (
            <div
              role="alert"
              className="mt-4 text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg p-3"
            >
              {error}
            </div>
          ) : onboarding ? (
            <div className="mt-4 space-y-2">
              <div className="flex items-center justify-between text-sm text-slate-600">
                <span>
                  {onboarding.progress.completed} de {onboarding.progress.total} etapas concluídas
                </span>
                <span className="font-semibold">{onboarding.progress.percent}%</span>
              </div>
              <div
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={onboarding.progress.percent}
                aria-label="Progresso do onboarding"
                className="h-2 w-full rounded-full bg-slate-100 overflow-hidden"
              >
                <div
                  className="h-full rounded-full bg-blue-600 transition-all"
                  style={{ width: `${onboarding.progress.percent}%` }}
                />
              </div>
              {onboarding.dismissed && (
                <p className="text-xs text-slate-500">
                  Onboarding dispensado. O checklist continua disponível nesta página.
                </p>
              )}
            </div>
          ) : null}
        </header>

        {success && (
          <div
            role="status"
            className="text-sm text-emerald-700 bg-emerald-50 border border-emerald-100 rounded-lg p-3"
          >
            {success}
          </div>
        )}
        {error && onboarding && (
          <div
            role="alert"
            className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg p-3"
          >
            {error}
          </div>
        )}

        {onboarding && (
          <ol className="space-y-3">
            {onboarding.steps.map((step) => (
              <li
                key={step.id}
                className={`bg-white rounded-xl border p-4 flex items-start gap-3 ${
                  step.completed ? 'border-emerald-100' : 'border-gray-200'
                }`}
              >
                {step.completed ? (
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <Circle className="w-5 h-5 text-slate-300 shrink-0 mt-0.5" />
                )}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2
                      className={`font-semibold ${
                        step.completed ? 'text-slate-500 line-through' : 'text-slate-800'
                      }`}
                    >
                      {step.title}
                    </h2>
                    {step.completed && (
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
                        Concluído
                      </span>
                    )}
                  </div>
                  <p className="text-sm text-slate-500 mt-0.5">{step.description}</p>
                </div>
                {!step.completed && (
                  <Link
                    to={step.actionPath}
                    className="shrink-0 text-sm font-medium text-blue-600 hover:underline"
                  >
                    Ir para etapa
                  </Link>
                )}
              </li>
            ))}
          </ol>
        )}

        {!onboarding && !isLoading && !error && (
          <div className="bg-white border border-gray-200 rounded-xl p-6 text-center text-sm text-slate-500">
            <XCircle className="w-8 h-8 text-slate-300 mx-auto mb-2" />
            Nenhum dado de onboarding disponível.
          </div>
        )}
      </div>
    </div>
  );
}
