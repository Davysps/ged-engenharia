import { describe, expect, it } from 'vitest';
import {
  ONBOARDING_STEPS,
  applyOnboardingDismissal,
  buildOnboardingSteps,
  computeOnboardingProgress,
  isBrandingConfigured,
  resolveOnboardingDismissal,
} from '../../src/lib/onboarding';

describe('Onboarding lib (Fase 6.3)', () => {
  it('detecta branding configurado apenas quando há personalização além dos defaults', () => {
    expect(isBrandingConfigured(null)).toBe(false);
    expect(isBrandingConfigured({})).toBe(false);
    expect(isBrandingConfigured({ primaryColor: '#0B2230' })).toBe(false);
    expect(isBrandingConfigured({ primaryColor: '#123456' })).toBe(true);
    expect(isBrandingConfigured({ portalTitle: 'Portal Alfa' })).toBe(true);
    expect(isBrandingConfigured({ logoUrl: 'https://cdn.exemplo.com/logo.png' })).toBe(true);
    expect(isBrandingConfigured({ senderEmail: 'docs@alfa.com.br' })).toBe(true);
    expect(isBrandingConfigured({ footerText: 'Rodapé' })).toBe(true);
  });

  it('monta passos com conclusão derivada dos fatos', () => {
    const empty = buildOnboardingSteps({
      brandingConfigured: false,
      hasClient: false,
      hasContract: false,
      hasTeam: false,
      hasDocument: false,
      hasWorkflow: false,
    });
    expect(empty).toHaveLength(ONBOARDING_STEPS.length);
    expect(empty.every((step) => !step.completed)).toBe(true);
    expect(empty.map((step) => step.id)).toEqual([
      'branding',
      'client',
      'contract',
      'team',
      'document',
      'workflow',
    ]);

    const partial = buildOnboardingSteps({
      brandingConfigured: true,
      hasClient: true,
      hasContract: true,
      hasTeam: false,
      hasDocument: false,
      hasWorkflow: false,
    });
    expect(partial.filter((step) => step.completed).map((step) => step.id)).toEqual([
      'branding',
      'client',
      'contract',
    ]);

    const all = buildOnboardingSteps({
      brandingConfigured: true,
      hasClient: true,
      hasContract: true,
      hasTeam: true,
      hasDocument: true,
      hasWorkflow: true,
    });
    expect(all.every((step) => step.completed)).toBe(true);
  });

  it('calcula progresso e conclusão', () => {
    expect(computeOnboardingProgress([])).toEqual({
      completed: 0,
      total: 0,
      percent: 0,
      isComplete: false,
    });

    const steps = buildOnboardingSteps({
      brandingConfigured: true,
      hasClient: true,
      hasContract: false,
      hasTeam: false,
      hasDocument: false,
      hasWorkflow: false,
    });
    expect(computeOnboardingProgress(steps)).toEqual({
      completed: 2,
      total: 6,
      percent: 33,
      isComplete: false,
    });

    const complete = buildOnboardingSteps({
      brandingConfigured: true,
      hasClient: true,
      hasContract: true,
      hasTeam: true,
      hasDocument: true,
      hasWorkflow: true,
    });
    expect(computeOnboardingProgress(complete)).toEqual({
      completed: 6,
      total: 6,
      percent: 100,
      isComplete: true,
    });
  });

  it('resolve dispensa persistida em settings de forma tolerante', () => {
    expect(resolveOnboardingDismissal(null)).toEqual({
      dismissed: false,
      dismissedAt: null,
      dismissedBy: null,
    });
    expect(resolveOnboardingDismissal({ onboarding: 'invalido' })).toEqual({
      dismissed: false,
      dismissedAt: null,
      dismissedBy: null,
    });
    expect(
      resolveOnboardingDismissal({
        onboarding: { dismissedAt: '2026-12-22T10:00:00.000Z', dismissedBy: 7 },
      })
    ).toEqual({
      dismissed: true,
      dismissedAt: '2026-12-22T10:00:00.000Z',
      dismissedBy: 7,
    });
    expect(resolveOnboardingDismissal({ onboarding: { dismissedAt: 123, dismissedBy: 'x' } })).toEqual({
      dismissed: false,
      dismissedAt: null,
      dismissedBy: null,
    });
  });

  it('aplica dispensa preservando settings existentes e limitando auditoria', () => {
    const now = new Date('2026-12-22T12:00:00.000Z');
    const existingAudit = Array.from({ length: 20 }, (_, index) => ({
      action: 'ONBOARDING_DISMISSED',
      at: `2026-01-${String(index + 1).padStart(2, '0')}T00:00:00.000Z`,
      by: 1,
    }));
    const settings = applyOnboardingDismissal(
      { existing: true, onboardingAudit: existingAudit },
      9,
      now
    );
    expect(settings.existing).toBe(true);
    expect(settings.onboarding).toEqual({
      dismissedAt: '2026-12-22T12:00:00.000Z',
      dismissedBy: 9,
    });
    const audit = settings.onboardingAudit as Array<Record<string, unknown>>;
    expect(audit).toHaveLength(20);
    expect(audit[19]).toEqual({
      action: 'ONBOARDING_DISMISSED',
      at: '2026-12-22T12:00:00.000Z',
      by: 9,
    });

    const fromInvalid = applyOnboardingDismissal('invalido', 3, now);
    expect((fromInvalid.onboardingAudit as unknown[])).toHaveLength(1);
    expect(fromInvalid.onboarding).toEqual({
      dismissedAt: '2026-12-22T12:00:00.000Z',
      dismissedBy: 3,
    });
  });
});
