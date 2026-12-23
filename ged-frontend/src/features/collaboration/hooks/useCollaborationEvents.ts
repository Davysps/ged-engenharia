import { useEffect, useRef, useState } from 'react';
import { collaborationService } from '../services/collaboration.service';
import type { CollaborationPresenceUser } from '../types/collaboration.types';

export function useCollaborationEvents(params: {
  contractId: number;
  documentId: number;
  enabled?: boolean;
  onEvent: (event: string, data: unknown) => void;
}) {
  const { contractId, documentId, enabled = true, onEvent } = params;
  const [connected, setConnected] = useState(false);
  const [presence, setPresence] = useState<CollaborationPresenceUser[]>([]);
  const onEventRef = useRef(onEvent);

  useEffect(() => {
    onEventRef.current = onEvent;
  });

  useEffect(() => {
    if (!enabled || !contractId || !documentId) return;
    const controller = new AbortController();
    let stopped = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    const connect = async () => {
      try {
        await collaborationService.streamEvents({
          contractId,
          documentId,
          signal: controller.signal,
          onEvent: (event, data) => {
            if (event === 'ready') {
              attempt = 0;
              setConnected(true);
              return;
            }
            if (event === 'presence.updated' && data && typeof data === 'object') {
              const payload = data as { users?: CollaborationPresenceUser[] };
              if (Array.isArray(payload.users)) setPresence(payload.users);
            }
            onEventRef.current(event, data);
          },
        });
      } catch {
        // reconnect handled below
      }
      if (stopped || controller.signal.aborted) return;
      setConnected(false);
      const delay = Math.min(1000 * 2 ** attempt, 15_000);
      attempt += 1;
      retryTimer = setTimeout(() => {
        void connect();
      }, delay);
    };

    void connect();
    return () => {
      stopped = true;
      if (retryTimer) clearTimeout(retryTimer);
      controller.abort();
      setConnected(false);
    };
  }, [contractId, documentId, enabled]);

  return { connected, presence };
}

