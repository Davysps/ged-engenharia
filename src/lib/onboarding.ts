import { DEFAULT_PRIMARY_COLOR, resolveBranding } from './branding';

export type OnboardingStepId =
  | 'branding'
  | 'client'
  | 'contract'
  | 'team'
  | 'document'
  | 'workflow';

export interface OnboardingFacts {
  brandingConfigured: boolean;
  hasClient: boolean;
  hasContract: boolean;
  hasTeam: boolean;
  hasDocument: boolean;
  hasWorkflow: boolean;
}

export interface OnboardingStepDefinition {
  id: OnboardingStepId;
  title: string;
  description: string;
  actionPath: string;
}

export interface OnboardingStep extends OnboardingStepDefinition {
  completed: boolean;
}

export interface OnboardingProgress {
  completed: number;
  total: number;
  percent: number;
  isComplete: boolean;
}

export interface OnboardingDismissal {
  dismissed: boolean;
  dismissedAt: string | null;
  dismissedBy: number | null;
}

export const ONBOARDING_STEPS: readonly OnboardingStepDefinition[] = [
  {
    id: 'branding',
    title: 'Configure a identidade da organização',
    description: 'Defina logo, cor principal, título do portal e remetente dos e-mails.',
    actionPath: '/organizacao/branding',
  },
  {
    id: 'client',
    title: 'Cadastre seu primeiro cliente',
    description: 'Crie a carteira de clientes que sua consultoria atende.',
    actionPath: '/clients',
  },
  {
    id: 'contract',
    title: 'Crie um contrato',
    description: 'Associe um contrato a um cliente para liberar o controle documental.',
    actionPath: '/dashboard',
  },
  {
    id: 'team',
    title: 'Convide sua equipe',
    description: 'Adicione outros usuários à organização para colaborar nos contratos.',
    actionPath: '/dashboard',
  },
  {
    id: 'document',
    title: 'Envie um documento',
    description: 'Cadastre um documento e envie a primeira revisão (R0).',
    actionPath: '/dashboard',
  },
  {
    id: 'workflow',
    title: 'Aprove uma revisão ou emita uma GRD',
    description: 'Percorra o fluxo de aprovação ou gere a primeira Guia de Remessa.',
    actionPath: '/dashboard',
  },
];

/**
 * Considera o branding "configurado" quando há algum valor além dos defaults
 * globais (logo, título, remetente, rodapé, suporte ou cor personalizada).
 */
export function isBrandingConfigured(raw: unknown): boolean {
  const branding = resolveBranding(raw);
  return Boolean(
    branding.logoUrl ||
      branding.secondaryColor ||
      branding.portalTitle ||
      branding.senderName ||
      branding.senderEmail ||
      branding.replyTo ||
      branding.footerText ||
      branding.supportEmail ||
      branding.primaryColor !== DEFAULT_PRIMARY_COLOR
  );
}

export function buildOnboardingSteps(facts: OnboardingFacts): OnboardingStep[] {
  return ONBOARDING_STEPS.map((definition) => ({
    ...definition,
    completed:
      definition.id === 'branding'
        ? facts.brandingConfigured
        : definition.id === 'client'
          ? facts.hasClient
          : definition.id === 'contract'
            ? facts.hasContract
            : definition.id === 'team'
              ? facts.hasTeam
              : definition.id === 'document'
                ? facts.hasDocument
                : facts.hasWorkflow,
  }));
}

export function computeOnboardingProgress(steps: OnboardingStep[]): OnboardingProgress {
  const total = steps.length;
  const completed = steps.filter((step) => step.completed).length;
  const percent = total === 0 ? 0 : Math.round((completed / total) * 100);
  return { completed, total, percent, isComplete: total > 0 && completed === total };
}

function safeSettings(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === 'object' && !Array.isArray(raw)
    ? { ...(raw as Record<string, unknown>) }
    : {};
}

export function resolveOnboardingDismissal(settings: unknown): OnboardingDismissal {
  const onboarding = safeSettings(settings).onboarding;
  if (!onboarding || typeof onboarding !== 'object' || Array.isArray(onboarding)) {
    return { dismissed: false, dismissedAt: null, dismissedBy: null };
  }
  const source = onboarding as Record<string, unknown>;
  const dismissedAt = typeof source.dismissedAt === 'string' ? source.dismissedAt : null;
  const dismissedBy = typeof source.dismissedBy === 'number' ? source.dismissedBy : null;
  return { dismissed: Boolean(dismissedAt), dismissedAt, dismissedBy };
}

export function applyOnboardingDismissal(
  existingSettings: unknown,
  userId: number,
  now: Date = new Date()
): Record<string, unknown> {
  const settings = safeSettings(existingSettings);
  const at = now.toISOString();
  settings.onboarding = { dismissedAt: at, dismissedBy: userId };
  const previousAudit = Array.isArray(settings.onboardingAudit)
    ? (settings.onboardingAudit as unknown[])
    : [];
  settings.onboardingAudit = [
    ...previousAudit,
    { action: 'ONBOARDING_DISMISSED', at, by: userId },
  ].slice(-20);
  return settings;
}
