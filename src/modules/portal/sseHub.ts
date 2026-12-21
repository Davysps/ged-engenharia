import { randomBytes } from 'node:crypto';

/**
 * Fase 4.4 — Hub de SSE (Server-Sent Events) em memória.
 *
 * Cada conexão é registrada com o conjunto de contratos que aquele usuário
 * do portal pode acessar (calculado a partir das ClientMembership no momento
 * da inscrição). Eventos publicados para um contrato só alcançam conexões
 * autorizadas àquele contrato — sem vazamento entre clientes da mesma org.
 */
export interface SseClient {
  id: string;
  userId: number;
  organizationId: number;
  contractIds: Set<number>;
  send: (event: string, data: unknown) => void;
  heartbeat: () => void;
  close: () => void;
}

export interface PublishEvent {
  contractId: number;
  event: string;
  data: Record<string, unknown>;
}

export class SseHub {
  private readonly clients = new Map<string, SseClient>();

  subscribe(client: SseClient): () => void {
    this.clients.set(client.id, client);
    return () => {
      this.clients.delete(client.id);
    };
  }

  publishToContract(contractId: number, event: string, data: Record<string, unknown>): number {
    let delivered = 0;
    for (const client of this.clients.values()) {
      if (!client.contractIds.has(contractId)) continue;
      try {
        client.send(event, { ...data, contractId });
        delivered += 1;
      } catch (error) {
        console.error('[SSE] Falha ao entregar evento, removendo conexão:', error);
        this.clients.delete(client.id);
        try {
          client.close();
        } catch {
          // ignore
        }
      }
    }
    return delivered;
  }

  /** Envia heartbeat a todas as conexões abertas (chamado pelo timer global ou por conexão). */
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

  getClient(id: string): SseClient | undefined {
    return this.clients.get(id);
  }
}

export const sseHub = new SseHub();

export function createSseClientId(): string {
  return `sse_${randomBytes(12).toString('hex')}`;
}
