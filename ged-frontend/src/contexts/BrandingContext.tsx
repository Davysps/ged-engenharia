import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useAuth } from './AuthContext';
import { useOrganization } from './OrganizationContext';
import { brandingService } from '../services/branding.service';
import {
  applyBrandingCssVars,
  organizationBrandingToPublic,
  resolveBrandingSlug,
  type PublicBranding,
} from '../lib/branding';

interface BrandingContextData {
  branding: PublicBranding | null;
  isCustomBranding: boolean;
  isLoading: boolean;
  refreshBranding: () => Promise<void>;
}

const BrandingContext = createContext<BrandingContextData>({
  branding: null,
  isCustomBranding: false,
  isLoading: false,
  refreshBranding: async () => {},
});

/**
 * Fase 6.1 — Branding white-label.
 *
 * - Usuário autenticado com organização ativa: carrega o branding da organização.
 * - Usuário anônimo (login/portal público): resolve o slug por `?org=` ou
 *   subdomínio e carrega o branding público.
 * Aplica as cores como CSS variables globais (`--brand-primary`/`--brand-secondary`).
 */
export function BrandingProvider({ children }: { children: ReactNode }) {
  const { isAuthenticated } = useAuth();
  const { activeOrganization } = useOrganization();
  const [branding, setBranding] = useState<PublicBranding | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const loadBranding = useCallback(async (): Promise<PublicBranding | null> => {
    if (isAuthenticated && activeOrganization) {
      try {
        const data = await brandingService.getOrganization(activeOrganization.id);
        return organizationBrandingToPublic(data);
      } catch {
        return null;
      }
    }

    const slug = resolveBrandingSlug(
      window.location.search,
      window.location.hostname,
      import.meta.env.VITE_BRANDING_BASE_DOMAIN as string | undefined
    );
    if (!slug) return null;
    try {
      return await brandingService.getPublic(slug);
    } catch {
      return null;
    }
  }, [isAuthenticated, activeOrganization]);

  const refreshBranding = useCallback(async () => {
    setIsLoading(true);
    try {
      const next = await loadBranding();
      setBranding(next);
    } finally {
      setIsLoading(false);
    }
  }, [loadBranding]);

  useEffect(() => {
    let active = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sincronização inicial com a API de branding
    setIsLoading(true);
    loadBranding()
      .then((next) => {
        if (active) setBranding(next);
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [loadBranding]);

  useEffect(() => {
    applyBrandingCssVars(document.documentElement, branding);
  }, [branding]);

  return (
    <BrandingContext.Provider
      value={{
        branding,
        isCustomBranding: branding !== null,
        isLoading,
        refreshBranding,
      }}
    >
      {children}
    </BrandingContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components -- hook do contexto co-locado ao provider
export function useBranding() {
  return useContext(BrandingContext);
}
