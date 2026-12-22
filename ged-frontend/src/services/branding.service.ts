import { api } from '../lib/axios';
import type {
  OrganizationBranding,
  OrganizationBrandingResponse,
  PublicBranding,
} from '../lib/branding';

export interface BrandingUpdateInput {
  logoUrl?: string | null;
  primaryColor?: string;
  secondaryColor?: string | null;
  portalTitle?: string | null;
  senderName?: string | null;
  senderEmail?: string | null;
  replyTo?: string | null;
  footerText?: string | null;
  supportEmail?: string | null;
}

export const brandingService = {
  async getPublic(slug: string): Promise<PublicBranding> {
    const response = await api.get<{ branding: PublicBranding }>(
      `/public/branding/${encodeURIComponent(slug)}`
    );
    return response.data.branding;
  },

  async getOrganization(organizationId: number): Promise<OrganizationBrandingResponse> {
    const response = await api.get<OrganizationBrandingResponse>(
      `/organizations/${organizationId}/branding`
    );
    return response.data;
  },

  async updateOrganization(
    organizationId: number,
    input: BrandingUpdateInput
  ): Promise<OrganizationBrandingResponse> {
    const response = await api.put<OrganizationBrandingResponse>(
      `/organizations/${organizationId}/branding`,
      input
    );
    return response.data;
  },
};

export type { OrganizationBranding, PublicBranding };
