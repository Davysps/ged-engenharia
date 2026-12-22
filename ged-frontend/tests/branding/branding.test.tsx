import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import {
  DEFAULT_PRIMARY_COLOR,
  applyBrandingCssVars,
  organizationBrandingToPublic,
  resolveBrandingSlug,
} from '../../src/lib/branding';
import { BrandingSettingsPage } from '../../src/features/organization/pages/BrandingSettingsPage';

const state = vi.hoisted(() => ({
  role: 'ORG_ADMIN' as 'ORG_ADMIN' | 'ORG_MEMBER' | null,
  refreshBranding: vi.fn().mockResolvedValue(undefined),
}));

const apiMock = vi.hoisted(() => ({
  get: vi.fn(),
  put: vi.fn(),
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

vi.mock('../../src/contexts/BrandingContext', () => ({
  useBranding: () => ({
    branding: null,
    isCustomBranding: false,
    isLoading: false,
    refreshBranding: state.refreshBranding,
  }),
}));

const brandingResponse = {
  organizationId: 10,
  organizationName: 'Alfa Engenharia',
  slug: 'alfa',
  branding: {
    logoUrl: 'https://cdn.exemplo.com/alfa.png',
    primaryColor: '#AA00FF',
    secondaryColor: '#00AA88',
    portalTitle: 'Portal Alfa',
    senderName: 'Equipe Alfa',
    senderEmail: 'docs@alfa.com.br',
    replyTo: 'resposta@alfa.com.br',
    footerText: 'Rodapé Alfa',
    supportEmail: 'suporte@alfa.com.br',
  },
};

describe('Branding helpers (Fase 6.1)', () => {
  it('resolve slug por query, subdomínio configurado e heurística', () => {
    expect(resolveBrandingSlug('?org=alfa', 'app.bramen.com')).toBe('alfa');
    expect(resolveBrandingSlug('?org=INVALID_SLUG', 'app.bramen.com')).toBeNull();
    expect(resolveBrandingSlug('?org=', 'alfa.docs.exemplo.com')).toBeNull();
    expect(resolveBrandingSlug('', 'alfa.docs.exemplo.com', 'docs.exemplo.com')).toBe('alfa');
    expect(resolveBrandingSlug('', 'www.docs.exemplo.com', 'docs.exemplo.com')).toBeNull();
    expect(resolveBrandingSlug('', 'docs.exemplo.com', 'docs.exemplo.com')).toBeNull();
    expect(resolveBrandingSlug('', 'alfa.bramen.com')).toBe('alfa');
    expect(resolveBrandingSlug('', 'www.bramen.com')).toBeNull();
    expect(resolveBrandingSlug('', 'localhost')).toBeNull();
    expect(resolveBrandingSlug('', '127.0.0.1')).toBeNull();
  });

  it('converte branding da organização para o formato público', () => {
    const publicBranding = organizationBrandingToPublic(brandingResponse);
    expect(publicBranding).toEqual({
      organizationName: 'Alfa Engenharia',
      slug: 'alfa',
      logoUrl: 'https://cdn.exemplo.com/alfa.png',
      primaryColor: '#AA00FF',
      secondaryColor: '#00AA88',
      portalTitle: 'Portal Alfa',
      footerText: 'Rodapé Alfa',
      supportEmail: 'suporte@alfa.com.br',
    });

    const fallback = organizationBrandingToPublic({
      ...brandingResponse,
      branding: { ...brandingResponse.branding, portalTitle: null },
    });
    expect(fallback.portalTitle).toBe('Alfa Engenharia');
  });

  it('aplica e reseta variáveis CSS da marca', () => {
    const root = document.createElement('div');
    applyBrandingCssVars(root, {
      organizationName: 'Alfa',
      slug: 'alfa',
      logoUrl: null,
      primaryColor: '#112233',
      secondaryColor: '#445566',
      portalTitle: 'Portal',
      footerText: null,
      supportEmail: null,
    });
    expect(root.style.getPropertyValue('--brand-primary')).toBe('#112233');
    expect(root.style.getPropertyValue('--brand-secondary')).toBe('#445566');

    applyBrandingCssVars(root, null);
    expect(root.style.getPropertyValue('--brand-primary')).toBe(DEFAULT_PRIMARY_COLOR);
  });
});

describe('BrandingSettingsPage (Fase 6.1)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.role = 'ORG_ADMIN';
    apiMock.get.mockResolvedValue({ data: brandingResponse });
    apiMock.put.mockResolvedValue({
      data: {
        ...brandingResponse,
        branding: { ...brandingResponse.branding, portalTitle: 'Portal Atualizado' },
      },
    });
  });

  it('bloqueia membros não administradores', () => {
    state.role = 'ORG_MEMBER';
    render(
      <MemoryRouter>
        <BrandingSettingsPage />
      </MemoryRouter>
    );
    expect(
      screen.getByText(/Apenas administradores da organização podem configurar o branding/)
    ).toBeInTheDocument();
    expect(apiMock.get).not.toHaveBeenCalled();
  });

  it('carrega, edita, salva branding e atualiza o contexto', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <BrandingSettingsPage />
      </MemoryRouter>
    );

    const titleInput = await screen.findByLabelText('Título do portal');
    expect(titleInput).toHaveValue('Portal Alfa');
    expect(screen.getByText('Pré-visualização')).toBeInTheDocument();
    expect(apiMock.get).toHaveBeenCalledWith('/organizations/10/branding');

    await user.clear(titleInput);
    await user.type(titleInput, 'Portal Atualizado');
    await user.click(screen.getByRole('button', { name: /Salvar branding/ }));

    await waitFor(() => {
      expect(apiMock.put).toHaveBeenCalledTimes(1);
    });
    expect(apiMock.put).toHaveBeenCalledWith('/organizations/10/branding', {
      logoUrl: 'https://cdn.exemplo.com/alfa.png',
      primaryColor: '#AA00FF',
      secondaryColor: '#00AA88',
      portalTitle: 'Portal Atualizado',
      senderName: 'Equipe Alfa',
      senderEmail: 'docs@alfa.com.br',
      replyTo: 'resposta@alfa.com.br',
      footerText: 'Rodapé Alfa',
      supportEmail: 'suporte@alfa.com.br',
    });
    expect(await screen.findByRole('status')).toHaveTextContent('Branding salvo com sucesso.');
    expect(state.refreshBranding).toHaveBeenCalled();
  });

  it('exibe erro de carregamento e de validação do backend', async () => {
    apiMock.get.mockRejectedValueOnce(new Error('Falha ao carregar marca.'));
    const { unmount } = render(
      <MemoryRouter>
        <BrandingSettingsPage />
      </MemoryRouter>
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('Falha ao carregar marca.');
    unmount();

    apiMock.get.mockResolvedValue({ data: brandingResponse });
    apiMock.put.mockRejectedValueOnce(new Error('Branding inválido: primaryColor inválida.'));
    render(
      <MemoryRouter>
        <BrandingSettingsPage />
      </MemoryRouter>
    );
    await screen.findByLabelText('Título do portal');
    fireEvent.submit(screen.getByRole('button', { name: /Salvar branding/ }).closest('form')!);
    expect(await screen.findByRole('alert')).toHaveTextContent('Branding inválido');
  });
});
