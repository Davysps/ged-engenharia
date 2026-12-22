export const DEFAULT_PRIMARY_COLOR = '#0B2230';
export const DEFAULT_SECONDARY_COLOR = '#0F766E';

export interface OrganizationBranding {
  logoUrl: string | null;
  primaryColor: string;
  secondaryColor: string | null;
  portalTitle: string | null;
  senderName: string | null;
  senderEmail: string | null;
  replyTo: string | null;
  footerText: string | null;
  supportEmail: string | null;
}

export interface PublicBranding {
  organizationName: string;
  slug: string;
  logoUrl: string | null;
  primaryColor: string;
  secondaryColor: string | null;
  portalTitle: string;
  footerText: string | null;
  supportEmail: string | null;
}

export interface OrganizationBrandingResponse {
  organizationId: number;
  organizationName: string;
  slug: string;
  branding: OrganizationBranding;
}

export const EMPTY_BRANDING: OrganizationBranding = {
  logoUrl: null,
  primaryColor: DEFAULT_PRIMARY_COLOR,
  secondaryColor: null,
  portalTitle: null,
  senderName: null,
  senderEmail: null,
  replyTo: null,
  footerText: null,
  supportEmail: null,
};

/**
 * Resolve o slug público da organização a partir de:
 * 1) query string `?org=<slug>`;
 * 2) subdomínio (quando `baseDomain` está configurado, ex.: `VITE_BRANDING_BASE_DOMAIN=docs.exemplo.com`);
 * 3) subdomínio heurístico fora de localhost/IP/`www`.
 */
export function resolveBrandingSlug(
  search: string,
  hostname: string,
  baseDomain?: string | null
): string | null {
  const normalizedSearch = search.startsWith('?') ? search.slice(1) : search;
  const params = new URLSearchParams(normalizedSearch);
  const fromQuery = params.get('org');
  const slugPattern = /^[a-z0-9-]{2,50}$/;
  if (params.has('org')) {
    const normalized = (fromQuery ?? '').trim().toLowerCase();
    return slugPattern.test(normalized) ? normalized : null;
  }

  const host = hostname.trim().toLowerCase().split(':')[0] ?? '';
  if (!host || host === 'localhost' || /^\d+(\.\d+){3}$/.test(host)) return null;

  if (baseDomain) {
    const base = baseDomain.trim().toLowerCase().replace(/^\.+/, '');
    if (host === base) return null;
    if (host.endsWith(`.${base}`)) {
      const label = host.slice(0, -(base.length + 1));
      if (!label.includes('.') && label !== 'www' && slugPattern.test(label)) return label;
    }
    return null;
  }

  const parts = host.split('.');
  if (parts.length >= 3 && parts[0] !== 'www' && slugPattern.test(parts[0] ?? '')) {
    return parts[0] ?? null;
  }
  return null;
}

/** Converte a resposta autenticada da organização para o formato público de UI. */
export function organizationBrandingToPublic(
  response: OrganizationBrandingResponse
): PublicBranding {
  const branding = response.branding;
  return {
    organizationName: response.organizationName,
    slug: response.slug,
    logoUrl: branding.logoUrl,
    primaryColor: branding.primaryColor,
    secondaryColor: branding.secondaryColor,
    portalTitle: branding.portalTitle ?? response.organizationName,
    footerText: branding.footerText,
    supportEmail: branding.supportEmail,
  };
}

/** Aplica as cores da marca como variáveis CSS globais (reset para as padrões). */
export function applyBrandingCssVars(
  root: HTMLElement,
  branding: PublicBranding | null
): void {
  root.style.setProperty('--brand-primary', branding?.primaryColor ?? DEFAULT_PRIMARY_COLOR);
  root.style.setProperty(
    '--brand-secondary',
    branding?.secondaryColor ?? DEFAULT_SECONDARY_COLOR
  );
}
