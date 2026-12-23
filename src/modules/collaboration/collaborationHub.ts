import { randomBytes } from 'node:crypto';

export interface CollaborationPresenceUser {
  userId: number;
  nome: string;
  connectedAt: string;
}

export interface CollaborationClient {
  id: string;
  userId: number;
  userName: string;
  contractId: number;
  documentId: number;
  connectedAt: string;
  send: (event: string, data: unknown) => void;
  heartbeat: () => void;
  close: () => void;
}

export interface CollaborationEvent {
  contractId: number;
  documentId?: number;
  event: string;
  data: Record<string, unknown>;
}

export class CollaborationHub {
  private readonly clients = new Map<string, CollaborationClient>();

  subscribe(client: CollaborationClient): () => void {
    this.clients.set(client.id, client);
    this.emitPresence(client.contractId, client.documentId);
    return () => {
      const existing = this.clients.get(client.id);
      if (!existing) return;
      this.clients.delete(client.id);
      this.emitPresence(existing.contractId, existing.documentId);
    };
  }

  publish(event: CollaborationEvent): number {
    let delivered = 0;
    for (const client of this.clients.values()) {
      if (client.contractId !== event.contractId) continue;
      if (event.documentId !== undefined && client.documentId !== event.documentId) continue;
      try {
        client.send(event.event, { ...event.data, contractId: event.contractId, documentId: client.documentId });
        delivered += 1;
      } catch (error) {
        console.error('[CollaborationSSE] Falha ao entregar evento, removendo conexão:', error);
        this.clients.delete(client.id);
        try {
          client.close();
        } catch {
          // ignore
        }
        this.emitPresence(client.contractId, client.documentId);
      }
    }
    return delivered;
  }

  presence(contractId: number, documentId: number): CollaborationPresenceUser[] {
    const byUser = new Map<number, CollaborationPresenceUser>();
    for (const client of this.clients.values()) {
      if (client.contractId !== contractId || client.documentId !== documentId) continue;
      if (!byUser.has(client.userId)) {
        byUser.set(client.userId, {
          userId: client.userId,
          nome: client.userName,
          connectedAt: client.connectedAt,
        });
      }
    }
    return Array.from(byUser.values()).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  }

  private emitPresence(contractId: number, documentId: number): void {
    const users = this.presence(contractId, documentId);
    for (const client of this.clients.values()) {
      if (client.contractId !== contractId || client.documentId !== documentId) continue;
      try {
        client.send('presence.updated', { contractId, documentId, users });
      } catch (error) {
        console.error('[CollaborationSSE] Falha ao publicar presença:', error);
        this.clients.delete(client.id);
        try {
          client.close();
        } catch {
          // ignore
        }
      }
    }
  }

  heartbeatAll(): void {
    for (const client of this.clients.values()) {
      try {
        client.heartbeat();
      } catch {
        this.clients.delete(client.id);
      }
    }
  }

  closeAll(): void {
    for (const client of this.clients.values()) {
      try {
        client.close();
      } catch {
        // ignore
      }
    }
    this.clients.clear();
  }

  connectionCount(): number {
    return this.clients.size;
  }
}

export const collaborationHub = new CollaborationHub();

export function createCollaborationClientId(): string {
  return `collab_${randomBytes(12).toString('hex')}`;
}
