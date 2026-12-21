import { describe, expect, it } from 'vitest';
import {
  buildAcknowledgmentExpiry,
  buildAcknowledgmentUrl,
  canonicalizeSnapshotItems,
  computeTransmittalSnapshotHash,
  generateAcknowledgmentToken,
  hashAcknowledgmentToken,
  resolveAcknowledgmentTtlDays,
  type TransmittalSnapshotItemInput,
} from '../../src/lib/transmittalSnapshot';

const itemA: TransmittalSnapshotItemInput = {
  revisionId: 20,
  codigoDocumento: 'DOC-B',
  titulo: 'Planta B',
  disciplina: 'Civil',
  versionLabel: 'R1',
  filePath: 'contratos/b.pdf',
  fileHash: 'hash-b',
  format: 'A2',
  informationState: 'PUBLISHED',
  suitabilityCode: 'S2',
  originalFileName: 'planta-b.pdf',
  pageCount: 3,
};

const itemB: TransmittalSnapshotItemInput = {
  revisionId: 10,
  codigoDocumento: 'DOC-A',
  titulo: 'Planta A',
  disciplina: null,
  versionLabel: 'R0',
  filePath: 'contratos/a.pdf',
  fileHash: 'hash-a',
  format: null,
  informationState: null,
  suitabilityCode: null,
  originalFileName: null,
  pageCount: null,
};

describe('transmittalSnapshot (Fase 4.3)', () => {
  it('canonicaliza itens por revisionId e normaliza chaves/valores ausentes', () => {
    const withUndefined = {
      ...itemB,
      disciplina: undefined,
      format: undefined,
    } as unknown as TransmittalSnapshotItemInput;

    const canonical = canonicalizeSnapshotItems([itemA, withUndefined]);
    expect(canonical.map((item) => item.revisionId)).toEqual([10, 20]);
    expect(Object.keys(canonical[0])).toEqual(Object.keys(canonical[1]));
    expect(canonical[0].disciplina).toBeNull();
    expect(canonical[0].format).toBeNull();
    expect(canonical[1].codigoDocumento).toBe('DOC-B');
  });

  it('gera hash SHA-256 determinístico independente da ordem dos itens', () => {
    const hash1 = computeTransmittalSnapshotHash([itemA, itemB]);
    const hash2 = computeTransmittalSnapshotHash([itemB, itemA]);
    expect(hash1).toMatch(/^[a-f0-9]{64}$/);
    expect(hash1).toBe(hash2);

    const changed = computeTransmittalSnapshotHash([{ ...itemB, fileHash: 'outro' }, itemA]);
    expect(changed).not.toBe(hash1);
  });

  it('gera token de acknowledgment e persiste apenas o hash SHA-256', () => {
    const first = generateAcknowledgmentToken();
    const second = generateAcknowledgmentToken();

    expect(first.token).toMatch(/^[a-f0-9]{64}$/);
    expect(first.tokenHash).toBe(hashAcknowledgmentToken(first.token));
    expect(first.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(first.tokenHash).not.toBe(first.token);
    expect(first.token).not.toBe(second.token);
  });

  it('resolve TTL do link em dias com fallback seguro para 30', () => {
    expect(resolveAcknowledgmentTtlDays('7')).toBe(7);
    expect(resolveAcknowledgmentTtlDays('365')).toBe(365);
    expect(resolveAcknowledgmentTtlDays('0')).toBe(30);
    expect(resolveAcknowledgmentTtlDays('366')).toBe(30);
    expect(resolveAcknowledgmentTtlDays('1.5')).toBe(30);
    expect(resolveAcknowledgmentTtlDays('abc')).toBe(30);
    expect(resolveAcknowledgmentTtlDays(undefined)).toBeGreaterThanOrEqual(1);
  });

  it('calcula expiração respeitando prazo explícito ou TTL', () => {
    const now = new Date('2026-12-20T12:00:00.000Z');
    const dueAt = new Date('2026-12-25T12:00:00.000Z');

    expect(buildAcknowledgmentExpiry(now, dueAt, 7).toISOString()).toBe(dueAt.toISOString());
    expect(buildAcknowledgmentExpiry(now, null, 10).toISOString()).toBe(
      '2026-12-30T12:00:00.000Z'
    );
    expect(buildAcknowledgmentExpiry(now).getTime()).toBeGreaterThan(now.getTime());
  });

  it('monta URL pública de acknowledgment sem barras duplicadas', () => {
    expect(buildAcknowledgmentUrl('abc', 'https://docs.exemplo.com/')).toBe(
      'https://docs.exemplo.com/grd/confirmar/abc'
    );
    expect(buildAcknowledgmentUrl('abc', 'https://docs.exemplo.com')).toBe(
      'https://docs.exemplo.com/grd/confirmar/abc'
    );
    expect(buildAcknowledgmentUrl('abc')).toMatch(/\/grd\/confirmar\/abc$/);
  });
});
