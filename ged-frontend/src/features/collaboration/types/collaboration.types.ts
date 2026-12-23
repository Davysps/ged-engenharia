export interface CollaborationAuthor {
  id: number;
  nome: string;
  email?: string;
}

export interface CollaborationComment {
  id: number;
  contractId: number;
  documentId: number;
  revisionId: number | null;
  body: string;
  status: 'OPEN' | 'RESOLVED';
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
  author: CollaborationAuthor;
  resolvedBy: { id: number; nome: string } | null;
}

export interface CollaborationPresenceUser {
  userId: number;
  nome: string;
  connectedAt: string;
}

export interface CollaborationPresenceEvent {
  contractId: number;
  documentId: number;
  users: CollaborationPresenceUser[];
}
