import { api } from '../lib/axios';

export interface OnboardingStep {
  id: 'branding' | 'client' | 'contract' | 'team' | 'document' | 'workflow';
  title: string;
  description: string;
  actionPath: string;
  completed: boolean;
}

export interface OnboardingProgress {
  completed: number;
  total: number;
  percent: number;
  isComplete: boolean;
}

export interface OrganizationOnboarding {
  organizationId: number;
  organizationName: string;
  steps: OnboardingStep[];
  progress: OnboardingProgress;
  dismissed: boolean;
  dismissedAt: string | null;
}

export interface OnboardingDismissResponse {
  organizationId: number;
  dismissed: boolean;
  dismissedAt: string;
}

export const onboardingService = {
  async get(organizationId: number): Promise<OrganizationOnboarding> {
    const response = await api.get<OrganizationOnboarding>(
      `/organizations/${organizationId}/onboarding`
    );
    return response.data;
  },

  async dismiss(organizationId: number): Promise<OnboardingDismissResponse> {
    const response = await api.post<OnboardingDismissResponse>(
      `/organizations/${organizationId}/onboarding/dismiss`
    );
    return response.data;
  },
};
