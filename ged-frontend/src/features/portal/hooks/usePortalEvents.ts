import { useEffect, useRef, useState } from 'react';
import { portalService } from '../services/portal.service';

/**
 * Assina o stream SSE do portal (`/portal/events`) com reconexão exponencial.
 * Eventos diferentes de `ready` disparam `onUpdate` (recarregar caixa de
 * entrada). O stream usa fetch com Bearer no header, pois EventSource nativo
 * não permite header Authorization.
 */
export function usePortalEvents(onUpdate: () => void, enabled = true) {
  const [connected, setConnected] = useState(false);
  const onUpdateRef = useRef(onUpdate);

  useEffect(() => {
    onUpdateRef.current = onUpdate;
  });

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let stopped = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    const connect = async () => {
      try {
        await portalService.streamEvents({
          signal: controller.signal,
          onEvent: (event) => {
            if (event === 'ready') {
              attempt = 0;
              setConnected(true);
              return;
            }
            onUpdateRef.current();
          },
        });
      } catch {
        // erro de rede/HTTP: trata como desconexão e agenda retry
      }
      if (stopped || controller.signal.aborted) return;
      setConnected(false);
      const delay = Math.min(1000 * 2 ** attempt, 30_000);
      attempt += 1;
      retryTimer = setTimeout(() => {
        void connect();
      }, delay);
    };

    void connect();

    return () => {
      stopped = true;
      controller.abort();
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [enabled]);

  return { connected };
}
