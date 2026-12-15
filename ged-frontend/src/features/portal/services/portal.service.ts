import { api } from '../../../lib/axios';

export interface PortalContract {
  id: number;
  codigo: string;
  nome: string;
  descricao: string | null;
  totalDocuments: number;
  pendingClientApprovals: number;
}

export interface PortalClient {
  client: { id: number; nome: string; cnpj: string | null };
  role: 'CLIENT_ADMIN' | 'CLIENT_REVIEWER' | 'CLIENT_VIEWER';
  organization: { nome: string; slug: string };
  contracts: PortalContract[];
}

export interface PortalDocument {
  id: number;
  codigoDocumento: string;
  titulo: string;
  contractDiscipline: { nome: string } | null;
  revisions: { versionLabel: string; status: string }[];
}

const ROLE_LABELS: Record<PortalClient['role'], string> = {
  CLIENT_ADMIN: 'Administrador do portal',
  CLIENT_REVIEWER: 'Revisor',
  CLIENT_VIEWER: 'Visualizador',
};

export function portalRoleLabel(role: PortalClient['role']): string {
  return ROLE_LABELS[role] ?? role;
}

export const portalService = {
  listClients: async () => {
    const { data } = await api.get<{ clients: PortalClient[] }>('/portal/contracts');
    return data.clients;
  },

  listContractDocuments: async (contractId: number) => {
    const { data } = await api.get<PortalDocument[]>(`/projects/${contractId}/documents`);
    return data;
  },
};
