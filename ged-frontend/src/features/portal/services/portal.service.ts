import { api } from '../../../lib/axios';
import type { DocumentDetail } from '../../documents/types/document.types';
import type { ApprovalChecklistItem } from '../../documents/types/document.types';
import type { ApprovalStatus } from '../../../types/prisma-types';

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

export interface PortalInboxApprovalItem {
  type: 'CLIENT_APPROVAL';
  id: string;
  approvalId: number;
  contractId: number;
  contractCodigo: string;
  contractNome: string;
  documentId: number;
  codigoDocumento: string;
  titulo: string;
  disciplina: string | null;
  revisionId: number;
  versionLabel: string;
  date: string;
  requestedAt: string;
  dueAt: string | null;
  checklist: ApprovalChecklistItem[];
  canDecide: boolean;
}

export interface PortalInboxGrdItem {
  type: 'GRD_ACKNOWLEDGMENT';
  id: string;
  recipientId: number;
  transmittalId: number;
  codigo: string;
  assunto: string;
  proposito: string;
  contractId: number;
  contractCodigo: string;
  contractNome: string;
  recipientName: string;
  acknowledgmentDueAt: string | null;
  tokenExpiresAt: string | null;
  date: string;
  documents: { codigoDocumento: string; titulo: string; versionLabel: string }[];
  canAcknowledge: boolean;
}

export type PortalInboxItem = PortalInboxApprovalItem | PortalInboxGrdItem;

export interface PortalInboxResult {
  items: PortalInboxItem[];
  summary: {
    pendingApprovals: number;
    pendingGrdAcknowledgments: number;
  };
  generatedAt: string;
}

export type PortalClientRole = PortalClient['role'];

export type PortalDocumentDetail = DocumentDetail & { clientRole: PortalClientRole };

export interface PortalGrdAcknowledgmentResult {
  message: string;
  recipient: {
    id: number;
    nome: string;
    email: string | null;
    status: string;
    acknowledgedAt: string | null;
    acknowledgmentName: string | null;
    acknowledgmentNote: string | null;
  };
  transmittal: { codigo: string; assunto: string };
}

export type PortalDecisionStatus = Exclude<ApprovalStatus, 'PENDENTE'>;

const ROLE_LABELS: Record<PortalClientRole, string> = {
  CLIENT_ADMIN: 'Administrador do portal',
  CLIENT_REVIEWER: 'Revisor',
  CLIENT_VIEWER: 'Visualizador',
};

export function portalRoleLabel(role: PortalClientRole): string {
  return ROLE_LABELS[role] ?? role;
}

/**
 * Parser incremental de SSE: acumula chunks de texto e emite cada bloco
 * `event:`/`data:` completo. Necessário porque o portal usa `fetch` com header
 * `Authorization` (EventSource nativo não envia headers customizados).
 */
export function createSseParser(onEvent: (event: string, data: unknown) => void) {
  let buffer = '';
  return {
    feed(chunk: string) {
      buffer = (buffer + chunk).replace(/\r\n/g, '\n');
      let boundary = buffer.indexOf('\n\n');
      while (boundary !== -1) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        let eventName = 'message';
        const dataLines: string[] = [];
        for (const line of block.split('\n')) {
          if (!line || line.startsWith(':')) continue;
          if (line.startsWith('event:')) eventName = line.slice(6).trim();
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
        }
        if (dataLines.length > 0) {
          const raw = dataLines.join('\n');
          let data: unknown = raw;
          try {
            data = JSON.parse(raw);
          } catch {
            // payload não-JSON permanece como string
          }
          onEvent(eventName, data);
        }
        boundary = buffer.indexOf('\n\n');
      }
    },
    pending() {
      return buffer;
    },
  };
}

function readAccessToken(): string {
  const token = localStorage.getItem('@GED:token') ?? '';
  return token.replace(/['"]+/g, '');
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

  getInbox: async () => {
    const { data } = await api.get<PortalInboxResult>('/portal/inbox');
    return data;
  },

  getDocument: async (documentId: number) => {
    const { data } = await api.get<PortalDocumentDetail>(`/portal/documents/${documentId}`);
    return data;
  },

  decideApproval: async (
    approvalId: number,
    status: PortalDecisionStatus,
    comments?: string,
    commentedFile?: File | Blob | null,
    checklist?: ApprovalChecklistItem[] | null
  ): Promise<{ message: string; signatureHash?: string }> => {
    const formData = new FormData();
    formData.append('status', status);
    if (comments?.trim()) formData.append('comments', comments.trim());
    if (checklist && checklist.length > 0) {
      formData.append('checklist', JSON.stringify(checklist));
    }
    if (commentedFile) formData.append('commentedFile', commentedFile);
    const { data } = await api.post<{ message: string; signatureHash?: string }>(
      `/portal/approvals/${approvalId}/action`,
      formData,
      { headers: { 'Content-Type': 'multipart/form-data' } }
    );
    return data;
  },

  acknowledgeGrd: async (
    recipientId: number,
    payload: { nome?: string; note?: string }
  ): Promise<PortalGrdAcknowledgmentResult> => {
    const { data } = await api.post<PortalGrdAcknowledgmentResult>(
      `/portal/inbox/grd/${recipientId}/acknowledge`,
      payload
    );
    return data;
  },

  /**
   * Abre o stream SSE autenticado via fetch (Bearer no header). Resolve quando
   * o servidor encerra o stream; rejeita em erro HTTP/rede (o chamador decide
   * o reconnect).
   */
  streamEvents: async (handlers: {
    onEvent: (event: string, data: unknown) => void;
    signal?: AbortSignal;
  }): Promise<void> => {
    const base = (api.defaults.baseURL ?? '').replace(/\/$/, '');
    const response = await fetch(`${base}/portal/events`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${readAccessToken()}`,
        Accept: 'text/event-stream',
      },
      credentials: 'include',
      signal: handlers.signal,
    });
    if (!response.ok || !response.body) {
      throw new Error(`Falha ao abrir o stream de eventos (HTTP ${response.status}).`);
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const parser = createSseParser(handlers.onEvent);
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) parser.feed(decoder.decode(value, { stream: true }));
    }
  },
};
