import { api } from '../../../lib/axios';
import { createSseParser } from '../../portal/services/portal.service';
import type { CollaborationComment } from '../types/collaboration.types';

function readAccessToken(): string {
  const token = localStorage.getItem('@GED:token') ?? '';
  return token.replace(/['"]+/g, '');
}

export const collaborationService = {
  list: async (contractId: number, documentId: number, revisionId?: number) => {
    const { data } = await api.get<{ comments: CollaborationComment[] }>(
      `/contracts/${contractId}/collaboration/comments`,
      { params: { documentId, ...(revisionId ? { revisionId } : {}) } },
    );
    return data.comments;
  },

  create: async (contractId: number, documentId: number, body: string, revisionId?: number | null) => {
    const { data } = await api.post<{ comment: CollaborationComment }>(
      `/contracts/${contractId}/collaboration/comments`,
      { body, ...(revisionId ? { revisionId } : {}) },
      { params: { documentId } },
    );
    return data.comment;
  },

  update: async (contractId: number, commentId: number, payload: { body?: string; resolved?: boolean }) => {
    const { data } = await api.patch<{ comment: CollaborationComment }>(
      `/contracts/${contractId}/collaboration/comments/${commentId}`,
      payload,
    );
    return data.comment;
  },

  remove: async (contractId: number, commentId: number) => {
    const { data } = await api.delete<{ deleted: boolean; commentId: number }>(
      `/contracts/${contractId}/collaboration/comments/${commentId}`,
    );
    return data;
  },

  streamEvents: async (handlers: {
    contractId: number;
    documentId: number;
    onEvent: (event: string, data: unknown) => void;
    signal?: AbortSignal;
  }): Promise<void> => {
    const base = (api.defaults.baseURL ?? '').replace(/\/$/, '');
    const response = await fetch(`${base}/contracts/${handlers.contractId}/collaboration/events?documentId=${handlers.documentId}`, {
      method: 'GET',
      headers: {
        Accept: 'text/event-stream',
        ...(readAccessToken() ? { Authorization: `Bearer ${readAccessToken()}` } : {}),
      },
      signal: handlers.signal ?? null,
      credentials: 'include',
    });
    if (!response.ok || !response.body) {
      const text = await response.text().catch(() => '');
      throw new Error(text || `SSE HTTP ${response.status}`);
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const parser = createSseParser(handlers.onEvent);
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      parser.feed(decoder.decode(value, { stream: true }));
    }
  },
};
