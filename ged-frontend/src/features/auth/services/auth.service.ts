import { api } from '../../../lib/axios';

export interface InvitationPreview {
  id: number;
  email: string;
  role: 'CLIENT_ADMIN' | 'CLIENT_REVIEWER' | 'CLIENT_VIEWER';
  status: 'PENDING' | 'ACCEPTED' | 'REVOKED' | 'EXPIRED';
  expiresAt: string;
  client: { id: number; nome: string; cnpj: string | null };
  organization: { id: number; nome: string; slug: string };
}

export const authService = {
  requestPasswordReset: async (email: string) => {
    const { data } = await api.post<{ message: string }>('/auth/forgot-password', { email });
    return data.message;
  },

  resetPassword: async (token: string, novaSenha: string) => {
    const { data } = await api.post<{ message: string }>('/auth/reset-password', {
      token,
      novaSenha,
    });
    return data.message;
  },

  previewInvitation: async (token: string) => {
    const { data } = await api.get<{ invitation: InvitationPreview }>(
      `/invitations/${encodeURIComponent(token)}/preview`
    );
    return data.invitation;
  },

  acceptInvitation: async (token: string, input: { nome: string; senha: string }) => {
    const { data } = await api.post<{ message: string; user: { id: number; nome: string; email: string } }>(
      `/invitations/${encodeURIComponent(token)}/accept`,
      input
    );
    return data;
  },
};
