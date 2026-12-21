import { api } from '../../../lib/axios';

export type TransmittalRecipientType = 'INTERNO' | 'EXTERNO';
export type TransmittalRecipientStatus = 'PENDENTE' | 'CONFIRMADO' | 'EXPIRADO' | 'REVOGADO';

export interface TransmittalRecipient {
  id: number;
  nome: string;
  email: string | null;
  organizacao: string | null;
  tipo: TransmittalRecipientType;
  status: TransmittalRecipientStatus;
  tokenExpiresAt: string | null;
  viewedAt: string | null;
  acknowledgedAt: string | null;
  acknowledgmentName: string | null;
  acknowledgmentIp?: string | null;
  acknowledgmentNote: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TransmittalDistributionLog {
  id: number;
  action: string;
  details: Record<string, unknown> | null;
  ipAddress: string | null;
  recipientId: number | null;
  userId: number | null;
  createdAt: string;
  user?: { id: number; nome: string } | null;
  recipient?: { id: number; nome: string; email: string | null; status: TransmittalRecipientStatus } | null;
}

export interface TransmittalItem {
  id: number;
  revisionId: number;
  supersededRevisionId: number | null;
  codigoDocumento: string | null;
  titulo: string | null;
  disciplina: string | null;
  versionLabel: string | null;
  fileHash: string | null;
  format: string | null;
  informationState: string | null;
  suitabilityCode: string | null;
  originalFileName: string | null;
  pageCount: number | null;
  snapshotAt: string | null;
  supersededRevision?: { id: number; versionLabel: string } | null;
}

export interface Transmittal {
  id: number;
  codigo: string;
  assunto: string;
  mensagem: string | null;
  destinatario: string | null;
  proposito: string;
  status: 'EM_PROCESSAMENTO' | 'CONCLUIDO' | 'ERRO';
  zipUrl: string | null;
  pdfCapaUrl: string | null;
  snapshotHash: string | null;
  acknowledgmentDueAt: string | null;
  supersedesTransmittalId: number | null;
  createdAt: string;
  updatedAt?: string;
  createdBy: { id: number; nome: string };
  _count?: { items: number; destinatarios?: number; distributionLogs?: number };
  destinatarios?: TransmittalRecipient[];
  items?: TransmittalItem[];
  supersedesTransmittal?: { id: number; codigo: string; assunto: string } | null;
  supersededByTransmittals?: Array<{ id: number; codigo: string; assunto: string }>;
  distributionLogs?: TransmittalDistributionLog[];
}

export interface TransmittalRecipientInput {
  nome: string;
  email?: string | null;
  organizacao?: string | null;
  tipo?: TransmittalRecipientType;
}

export interface SupersededRevisionInput {
  revisionId: number;
  supersededRevisionId: number;
}

export interface CreateTransmittalDTO {
  assunto: string;
  mensagem?: string;
  destinatario?: string;
  destinatarios?: TransmittalRecipientInput[];
  proposito: string;
  revisionIds: number[];
  supersededRevisions?: SupersededRevisionInput[];
  supersedesTransmittalId?: number | null;
  acknowledgmentDueAt?: string | null;
}

export interface AcknowledgmentLink {
  recipientId: number;
  nome: string;
  email: string | null;
  url: string;
}

export interface CreateTransmittalResponse {
  message: string;
  transmittal: Transmittal;
  acknowledgmentLinks: AcknowledgmentLink[];
}

export interface RealApprovedRevision {
  id: number;
  codigoDocumento: string;
  titulo: string;
  versionLabel: string;
  disciplina: string;
  // ÉPICO 10.1: status exposto pelo backend para filtragem dupla no frontend
  status: 'EM_ELABORACAO' | 'EM_REVISAO' | 'APROVADO' | 'REJEITADO' | 'OBSOLETO';
  previousRevisions?: Array<{
    id: number;
    versionLabel: string;
    status: string;
  }>;
}

export interface PublicAcknowledgmentPreview {
  recipient: {
    nome: string;
    email: string | null;
    organizacao: string | null;
    tipo: TransmittalRecipientType;
    status: TransmittalRecipientStatus;
    tokenExpiresAt: string | null;
    viewedAt: string | null;
    acknowledgedAt: string | null;
    acknowledgmentName: string | null;
    acknowledgmentNote: string | null;
  };
  transmittal: {
    codigo: string;
    assunto: string;
    mensagem: string | null;
    proposito: string;
    status: 'EM_PROCESSAMENTO' | 'CONCLUIDO' | 'ERRO';
    snapshotHash: string | null;
    acknowledgmentDueAt: string | null;
    createdAt: string;
    contract: { nome: string; codigo: string };
    supersedes: { codigo: string; assunto: string } | null;
    items: Array<Omit<TransmittalItem, 'filePath'>>;
  };
}

export interface PublicAcknowledgmentResult {
  message: string;
  recipient: TransmittalRecipient;
  transmittal: { codigo: string; assunto: string };
}

export const transmittalService = {
  async create(contractId: number, data: CreateTransmittalDTO): Promise<CreateTransmittalResponse> {
    const response = await api.post(`/contracts/${contractId}/transmittals`, data);
    return response.data;
  },

  async list(contractId: number): Promise<Transmittal[]> {
    const response = await api.get(`/contracts/${contractId}/transmittals`);
    return response.data;
  },

  async detail(contractId: number, transmittalId: number): Promise<Transmittal> {
    const response = await api.get(`/contracts/${contractId}/transmittals/${transmittalId}`);
    return response.data;
  },

  // Novo método blindado
  async getApprovedRevisions(contractId: number): Promise<RealApprovedRevision[]> {
    const response = await api.get(`/contracts/${contractId}/transmittals/approved-revisions`);
    return response.data;
  },
};

export const publicTransmittalService = {
  async preview(token: string): Promise<PublicAcknowledgmentPreview> {
    const response = await api.get(`/public/transmittals/ack/${token}`);
    return response.data;
  },

  async acknowledge(
    token: string,
    payload: { nome?: string; note?: string | null }
  ): Promise<PublicAcknowledgmentResult> {
    const response = await api.post(`/public/transmittals/ack/${token}`, payload);
    return response.data;
  },
};
