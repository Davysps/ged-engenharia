import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { OnboardingPage, getNextPendingStep } from '../../src/features/organization/pages/OnboardingPage';
import { OnboardingCard } from '../../src/features/organization/components/OnboardingCard';

const state = vi.hoisted(() => ({
  role: 'ORG_ADMIN' as 'ORG_ADMIN' | 'ORG_MEMBER' | null,
}));

const apiMock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
}));

vi.mock('../../src/lib/axios', () => ({ api: apiMock }));

vi.mock('../../src/contexts/OrganizationContext', () => ({
  useOrganization: () => ({
    activeOrganization: state.role
      ? { id: 10, nome: 'Alfa Engenharia', slug: 'alfa', role: state.role }
      : null,
    organizations: [],
    setActiveOrganization: vi.fn(),
    isLoading: false,
    reloadOrganizations: vi.fn(),
  }),
}));

const onboardingResponse = {
  organizationId: 10,
  organizationName: 'Alfa Engenharia',
  progress: { completed: 2, total: 3, percent: 67, isComplete: false },
  dismissed: false,
  dismissedAt: null,
  steps: [
    {
      id: 'branding' as const,
      title: 'Configure a identidade da organização',
      description: 'Defina logo, cor principal e remetente.',
      actionPath: '/organizacao/branding',
      completed: true,
    },
    {
      id: 'client' as const,
      title: 'Cadastre seu primeiro cliente',
      description: 'Crie a carteira de clientes.',
      actionPath: '/clients',
      completed: true,
    },
    {
      id: 'contract' as const,
      title: 'Crie um contrato',
      description: 'Associe um contrato a um cliente.',
      actionPath: '/dashboard',
      completed: false,
    },
  ],
};

describe('OnboardingPage (Fase 6.3)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.role = 'ORG_ADMIN';
    apiMock.get.mockResolvedValue({ data: onboardingResponse });
    apiMock.post.mockResolvedValue({
      data: { organizationId: 10, dismissed: true, dismissedAt: '2026-12-22T12:00:00.000Z' },
    });
  });

  it('getNextPendingStep retorna o primeiro passo pendente', () => {
    expect(getNextPendingStep(onboardingResponse)?.id).toBe('contract');
    expect(
      getNextPendingStep({
        ...onboardingResponse,
        steps: onboardingResponse.steps.map((step) => ({ ...step, completed: true })),
      })
    ).toBeNull();
  });

  it('carrega checklist, progresso, links e dispensa como ORG_ADMIN', async () => {
    render(
      <MemoryRouter>
        <OnboardingPage />
      </MemoryRouter>
    );

    expect(await screen.findByText('Primeiros passos')).toBeInTheDocument();
    expect(screen.getByText('2 de 3 etapas concluídas')).toBeInTheDocument();
    expect(screen.getByText('67%')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '67');
    expect(screen.getByText('Configure a identidade da organização')).toBeInTheDocument();
    expect(screen.getByText('Crie um contrato')).toBeInTheDocument();

    const links = screen.getAllByRole('link', { name: 'Ir para etapa' });
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute('href', '/dashboard');
    expect(apiMock.get).toHaveBeenCalledWith('/organizations/10/onboarding');

    fireEvent.click(screen.getByRole('button', { name: 'Dispensar onboarding' }));
    await waitFor(() => {
      expect(apiMock.post).toHaveBeenCalledWith('/organizations/10/onboarding/dismiss');
    });
    expect(
      await screen.findByText('Onboarding dispensado. Você pode voltar a ele quando quiser.')
    ).toBeInTheDocument();
    expect(
      screen.getByText('Onboarding dispensado. O checklist continua disponível nesta página.')
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Dispensar onboarding' })
    ).not.toBeInTheDocument();
  });

  it('oculta dispensa para ORG_MEMBER e trata erro ao dispensar', async () => {
    state.role = 'ORG_MEMBER';
    const { unmount } = render(
      <MemoryRouter>
        <OnboardingPage />
      </MemoryRouter>
    );
    await screen.findByText('Primeiros passos');
    expect(
      screen.queryByRole('button', { name: 'Dispensar onboarding' })
    ).not.toBeInTheDocument();
    unmount();

    state.role = 'ORG_ADMIN';
    apiMock.post.mockRejectedValueOnce(new Error('Falha ao dispensar.'));
    render(
      <MemoryRouter>
        <OnboardingPage />
      </MemoryRouter>
    );
    await screen.findByText('Primeiros passos');
    fireEvent.click(screen.getByRole('button', { name: 'Dispensar onboarding' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Falha ao dispensar.');
  });

  it('trata erro de carregamento e ausência de organização', async () => {
    apiMock.get.mockRejectedValueOnce(new Error('Erro ao carregar onboarding.'));
    const { unmount } = render(
      <MemoryRouter>
        <OnboardingPage />
      </MemoryRouter>
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('Erro ao carregar onboarding.');
    unmount();

    state.role = null;
    render(
      <MemoryRouter>
        <OnboardingPage />
      </MemoryRouter>
    );
    expect(
      screen.getByText('Selecione uma organização para ver o guia de primeiros passos.')
    ).toBeInTheDocument();
    expect(apiMock.get).toHaveBeenCalledTimes(1);
  });
});

describe('OnboardingCard (Fase 6.3)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMock.get.mockResolvedValue({ data: onboardingResponse });
    apiMock.post.mockResolvedValue({
      data: { organizationId: 10, dismissed: true, dismissedAt: '2026-12-22T12:00:00.000Z' },
    });
  });

  it('exibe progresso e próximo passo enquanto incompleto', async () => {
    render(
      <MemoryRouter>
        <OnboardingCard organizationId={10} canDismiss />
      </MemoryRouter>
    );
    expect(await screen.findByText('Configure sua organização')).toBeInTheDocument();
    expect(
      screen.getByText(/2 de 3 etapas concluídas — próximo passo: Crie um contrato/)
    ).toBeInTheDocument();
    expect(screen.getByText('1 etapa restante')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: /Abrir guia de primeiros passos/ });
    expect(link).toHaveAttribute('href', '/onboarding');
  });

  it('dispensa o card e deixa de renderizar', async () => {
    render(
      <MemoryRouter>
        <OnboardingCard organizationId={10} canDismiss />
      </MemoryRouter>
    );
    await screen.findByText('Configure sua organização');
    fireEvent.click(screen.getByRole('button', { name: 'Dispensar onboarding' }));
    await waitFor(() => {
      expect(apiMock.post).toHaveBeenCalledWith('/organizations/10/onboarding/dismiss');
    });
    await waitFor(() => {
      expect(screen.queryByText('Configure sua organização')).not.toBeInTheDocument();
    });
  });

  it('não renderiza quando concluído, dispensado ou em erro', async () => {
    apiMock.get.mockResolvedValueOnce({
      data: { ...onboardingResponse, progress: { completed: 3, total: 3, percent: 100, isComplete: true } },
    });
    const { unmount } = render(
      <MemoryRouter>
        <OnboardingCard organizationId={10} canDismiss />
      </MemoryRouter>
    );
    await waitFor(() => {
      expect(apiMock.get).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByText('Configure sua organização')).not.toBeInTheDocument();
    unmount();

    apiMock.get.mockRejectedValueOnce(new Error('sem rede'));
    render(
      <MemoryRouter>
        <OnboardingCard organizationId={10} canDismiss={false} />
      </MemoryRouter>
    );
    await waitFor(() => {
      expect(apiMock.get).toHaveBeenCalledTimes(2);
    });
    expect(screen.queryByText('Configure sua organização')).not.toBeInTheDocument();
  });
});
