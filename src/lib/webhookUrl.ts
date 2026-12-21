import { isIP } from 'node:net';

/**
 * Validação da URL de destino de webhook (proteção básica contra SSRF).
 *
 * - apenas http/https, sem credenciais embutidas;
 * - em produção (ou quando WEBHOOK_ALLOW_PRIVATE_NETWORKS != 'true'), bloqueia
 *   loopback/redes privadas/link-local. Em desenvolvimento/teste localhost é
 *   permitido para integração com receptores locais.
 */
export function isPrivateHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;

  const version = isIP(host);
  if (version === 4) {
    const parts = host.split('.').map(Number);
    if (parts.length !== 4 || parts.some((part) => Number.isNaN(part))) return true;
    const a = parts[0] ?? -1;
    const b = parts[1] ?? -1;
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    return false;
  }
  if (version === 6) {
    if (host === '::1' || host === '::') return true;
    if (host.startsWith('fc') || host.startsWith('fd')) return true; // ULA
    if (host.startsWith('fe80')) return true; // link-local
    // IPv4-mapped (::ffff:127.0.0.1)
    const mapped = host.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped?.[1]) return isPrivateHostname(mapped[1]);
    return false;
  }
  return false;
}

export interface WebhookUrlValidationOptions {
  allowPrivateNetworks?: boolean;
}

export function validateWebhookUrl(
  rawUrl: string,
  options: WebhookUrlValidationOptions = {}
): { valid: true; url: URL } | { valid: false; reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { valid: false, reason: 'URL inválida.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { valid: false, reason: 'A URL do webhook deve usar http ou https.' };
  }
  if (parsed.username || parsed.password) {
    return { valid: false, reason: 'A URL do webhook não pode conter credenciais embutidas.' };
  }

  const allowPrivate =
    options.allowPrivateNetworks ??
    (process.env.NODE_ENV !== 'production' || process.env.WEBHOOK_ALLOW_PRIVATE_NETWORKS === 'true');

  if (!allowPrivate && isPrivateHostname(parsed.hostname)) {
    return { valid: false, reason: 'Destinos de webhook em redes privadas/locais não são permitidos.' };
  }

  return { valid: true, url: parsed };
}
