import { api } from '../lib/axios';

export interface DocumentVerification {
  token: string;
  url: string;
  issuedAt: string;
  expiresAt: string | null;
  isCurrent: boolean;
  contractId: number;
  document: {
    id: number;
    codigoDocumento: string;
    titulo: string;
  };
  revision: {
    id: number;
    versionLabel: string;
    status: string;
    createdAt: string;
  };
}

export interface PublicVerificationOrganization {
  organizationName: string;
  slug: string;
  logoUrl: string | null;
  primaryColor: string;
  secondaryColor: string | null;
  portalTitle: string;
  footerText: string | null;
  supportEmail: string | null;
}

export interface PublicVerification {
  valid: true;
  verifiedAt: string;
  issuedAt: string;
  expiresAt: string | null;
  isCurrent: boolean;
  document: {
    codigoDocumento: string;
    titulo: string;
    disciplina: string | null;
  };
  revision: {
    versionLabel: string;
    status: string;
    informationState: string | null;
    suitabilityCode: string | null;
    createdAt: string;
  };
  contract: {
    codigo: string;
    nome: string;
  };
  organization: PublicVerificationOrganization;
}

export const verificationService = {
  async getDocument(
    contractId: number,
    documentId: number,
    revisionId?: number
  ): Promise<DocumentVerification> {
    const response = await api.get<DocumentVerification>(
      `/contracts/${contractId}/documents/${documentId}/verification`,
      { params: revisionId ? { revisionId } : undefined }
    );
    return response.data;
  },
};

export const publicVerificationService = {
  async verify(token: string): Promise<PublicVerification> {
    const response = await api.get<PublicVerification>(
      `/public/verify/${encodeURIComponent(token)}`
    );
    return response.data;
  },
};
