import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CheckCircle2, Rocket, X } from 'lucide-react';
import {
  onboardingService,
  type OrganizationOnboarding,
} from '../../../services/onboarding.service';

interface OnboardingCardProps {
  organizationId: number;
  canDismiss: boolean;
}

export function OnboardingCard({ organizationId, canDismiss }: OnboardingCardProps) {
  const [onboarding, setOnboarding] = useState<OrganizationOnboarding | null>(null);
  const [isDismissing, setIsDismissing] = useState(false);

  useEffect(() => {
    let active = true;
    onboardingService
      .get(organizationId)
      .then((data) => {
        if (active) setOnboarding(data);
      })
      .catch(() => {
        // Card auxiliar: falha de carregamento não bloqueia o dashboard.
      });
    return () => {
      active = false;
    };
  }, [organizationId]);

  const handleDismiss = async () => {
    if (isDismissing) return;
    setIsDismissing(true);
    try {
      const result = await onboardingService.dismiss(organizationId);
      setOnboarding((previous) =>
        previous
          ? { ...previous, dismissed: true, dismissedAt: result.dismissedAt }
          : previous
      );
    } catch {
      // Mantém o card visível em caso de erro; o usuário pode tentar novamente.
    } finally {
      setIsDismissing(false);
    }
  };

  if (!onboarding || onboarding.dismissed || onboarding.progress.isComplete) return null;

  const nextStep = onboarding.steps.find((step) => !step.completed) ?? null;
  const pending = onboarding.progress.total - onboarding.progress.completed;

  return (
    <section className="bg-white rounded-xl shadow-sm border border-blue-100 p-5 mb-8">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-lg bg-blue-50">
            <Rocket className="w-5 h-5 text-blue-600" />
          </div>
          <div>
            <h2 className="font-bold text-slate-800">Configure sua organização</h2>
            <p className="text-sm text-slate-500">
              {onboarding.progress.completed} de {onboarding.progress.total} etapas concluídas
              {nextStep ? ` — próximo passo: ${nextStep.title}` : ''}
            </p>
          </div>
        </div>
        {canDismiss && (
          <button
            type="button"
            onClick={() => void handleDismiss()}
            disabled={isDismissing}
            aria-label="Dispensar onboarding"
            title="Dispensar onboarding"
            className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg transition disabled:opacity-60"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={onboarding.progress.percent}
        aria-label="Progresso do onboarding"
        className="h-2 w-full rounded-full bg-slate-100 overflow-hidden mt-4"
      >
        <div
          className="h-full rounded-full bg-blue-600 transition-all"
          style={{ width: `${onboarding.progress.percent}%` }}
        />
      </div>

      <div className="flex items-center justify-between gap-3 mt-4">
        <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          {pending} etapa{pending === 1 ? '' : 's'} restante{pending === 1 ? '' : 's'}
        </span>
        <Link
          to="/onboarding"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-600 hover:underline"
        >
          Abrir guia de primeiros passos
          <ArrowRight className="w-4 h-4" />
        </Link>
      </div>
    </section>
  );
}
