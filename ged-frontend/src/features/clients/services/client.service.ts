import { api } from '../../../lib/axios';

export type ClientRole = 'CLIENT_ADMIN' | 'CLIENT_REVIEWER' | 'CLIENT_VIEWER';
export type ContractRoleOption = 'GESTOR' | 'COORDENADOR' | 'ENGENHEIRO' | 'DOC_CONTROL' | 'PLANEJADOR' | 'LEITOR';

export interface ClientCounters {
  contracts: number;
  projects: number;
  memberships: number;
}

export interface ClientListItem {
  id: number;
  nome: string;
  cnpj: string | null;
  createdAt: string;
  updatedAt: string;
  _count: ClientCounters;
}

export interface ProjectListItem {
  id: number;
  nome: string;
  clientId: number;
  _count: { contracts: number };
}

export interface ClientDetail extends ClientListItem {
  organizationId: number;
  projects: ProjectListItem[];
}

export interface ContractListItem {
  id: number;
  codigo: string;
  nome: string;
  descricao: string | null;
  clientId: number;
  projectId: number | null;
  myRole: ContractRoleOption | null;
  client: { id: number; nome: string; cnpj: string | null };
  project: { id: number; nome: string } | null;
  _count: { documents: number; disciplines: number; memberships: number };
}

export interface ClientMemberItem {
  id: number;
  clientId: number;
  userId: number;
  role: ClientRole;
  createdAt: string;
  user: { id: number; nome: string; email: string };
}

export interface CreatedInvitation {
  invitation: {
    id: number;
    email: string;
    role: ClientRole;
    status: string;
    expiresAt: string;
  };
  inviteUrl: string;
  emailSent: boolean;
}

export const CLIENT_ROLE_LABELS: Record<ClientRole, string> = {
  CLIENT_ADMIN: 'Administrador do portal',
  CLIENT_REVIEWER: 'Revisor (aprova/reprova)',
  CLIENT_VIEWER: 'Visualizador',
};

export const CONTRACT_ROLE_LABELS: Record<ContractRoleOption, string> = {
  GESTOR: 'Gestor',
  COORDENADOR: 'Coordenador',
  ENGENHEIRO: 'Engenheiro',
  DOC_CONTROL: 'Controlador de Documentos',
  PLANEJADOR: 'Planejador',
  LEITOR: 'Leitor',
};

export const clientService = {
  list: async () => {
    const { data } = await api.get<{ clients: ClientListItem[] }>('/clients');
    return data.clients;
  },

  get: async (clientId: number) => {
    const { data } = await api.get<{ client: ClientDetail }>(`/clients/${clientId}`);
    return data.client;
  },

  create: async (input: { nome: string; cnpj?: string | null }) => {
    const { data } = await api.post<{ client: ClientListItem }>('/clients', input);
    return data.client;
  },

  update: async (clientId: number, input: { nome: string; cnpj?: string | null }) => {
    const { data } = await api.patch<{ client: ClientListItem }>(`/clients/${clientId}`, input);
    return data.client;
  },

  listContracts: async (clientId?: number) => {
    const { data } = await api.get<{ contracts: ContractListItem[] }>('/contracts', {
      params: clientId ? { clientId } : undefined,
    });
    return data.contracts;
  },

  createContract: async (input: {
    nome: string;
    codigo: string;
    clientId: number;
    projectId?: number | null;
    descricao?: string | null;
  }) => {
    const { data } = await api.post<{ contract: ContractListItem }>('/contracts', input);
    return data.contract;
  },

  listMembers: async (clientId: number) => {
    const { data } = await api.get<{ members: ClientMemberItem[] }>(`/clients/${clientId}/members`);
    return data.members;
  },

  addMember: async (clientId: number, input: { email: string; role: ClientRole }) => {
    const { data } = await api.post<{ member: ClientMemberItem }>(`/clients/${clientId}/members`, input);
    return data.member;
  },

  updateMemberRole: async (clientId: number, userId: number, role: ClientRole) => {
    const { data } = await api.patch<{ member: ClientMemberItem }>(
      `/clients/${clientId}/members/${userId}`,
      { role }
    );
    return data.member;
  },

  removeMember: async (clientId: number, userId: number) => {
    await api.delete(`/clients/${clientId}/members/${userId}`);
  },

  createInvitation: async (clientId: number, input: { email: string; role: ClientRole }) => {
    const { data } = await api.post<CreatedInvitation>(`/clients/${clientId}/invitations`, input);
    return data;
  },
};
