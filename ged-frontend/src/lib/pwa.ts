/**
 * Fase 6.2 — Registro do service worker do PWA (DEC-035).
 * Registrado apenas em build de produção para não interferir no HMR do Vite.
 */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD) return;
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((error: unknown) => {
      console.warn('[PWA] Falha ao registrar service worker:', error);
    });
  });
}
