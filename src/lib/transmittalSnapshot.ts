import { createHash, randomBytes } from 'node:crypto';

/**
 * Fase 4.3 — GRD 2.0.
 *
 * Helpers puros para o snapshot imutável do lote, hash canônico e geração de
 * tokens de acknowledgment por link sem login (apenas o SHA-256 é persistido).
 */

export interface TransmittalSnapshotItemInput {
  revisionId: number;
  codigoDocumento: string;
  titulo: string;
  disciplina: string | null;
  versionLabel: string;
  filePath: string;
  fileHash: string;
  format: string | null;
  informationState: string | null;
  suitabilityCode: string | null;
  originalFileName: string | null;
  pageCount: number | null;
}

const SNAPSHOT_KEYS: Array<keyof TransmittalSnapshotItemInput> = [
  'revisionId',
  'codigoDocumento',
  'titulo',
  'disciplina',
  'versionLabel',
  'filePath',
  'fileHash',
  'format',
  'informationState',
  'suitabilityCode',
  'originalFileName',
  'pageCount',
];

/**
 * Normaliza os itens em ordem determinística (revisionId) e com chaves fixas.
 * Assim o hash independe da ordem de seleção no frontend.
 */
export function canonicalizeSnapshotItems(
  items: TransmittalSnapshotItemInput[]
): TransmittalSnapshotItemInput[] {
  return [...items]
    .sort((a, b) => a.revisionId - b.revisionId)
    .map((item) => {
      const normalized = {} as Record<string, unknown>;
      for (const key of SNAPSHOT_KEYS) {
        normalized[key] = item[key] ?? null;
      }
      return normalized as unknown as TransmittalSnapshotItemInput;
    });
}

/** SHA-256 do snapshot canônico dos itens da GRD. */
export function computeTransmittalSnapshotHash(items: TransmittalSnapshotItemInput[]): string {
  const canonical = canonicalizeSnapshotItems(items);
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

export function hashAcknowledgmentToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function generateAcknowledgmentToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString('hex');
  return { token, tokenHash: hashAcknowledgmentToken(token) };
}

/** TTL do link de acknowledgment em dias (padrão 30, faixa 1..365). */
export function resolveAcknowledgmentTtlDays(raw: string | undefined = process.env.GRD_ACK_TTL_DAYS): number {
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 365) return 30;
  return parsed;
}

export function buildAcknowledgmentExpiry(
  now: Date = new Date(),
  dueAt?: Date | null,
  ttlDays: number = resolveAcknowledgmentTtlDays()
): Date {
  if (dueAt) return dueAt;
  return new Date(now.getTime() + ttlDays * 24 * 60 * 60 * 1000);
}

export function buildAcknowledgmentUrl(
  token: string,
  appUrl: string = process.env.APP_URL ?? 'http://localhost:5173'
): string {
  return `${appUrl.replace(/\/+$/, '')}/grd/confirmar/${token}`;
}
