/**
 * FASE 5.4 — Inteligência documental: MDR inteligente, resumo de diferenças,
 * pré-flight de GRD, consolidação de comentários e copilot do portfólio
 * (DEC-033).
 *
 * Este módulo é puro (sem banco/rede): chunking de prompts, diff
 * determinístico de linhas, checks determinísticos do gatekeeper de GRD,
 * validação de citações e o catálogo fechado de consultas seguras do copilot.
 * Nada aqui executa SQL nem deixa o modelo escolher livremente o que consultar.
 */

import { z } from 'zod';

export class AiInsightsError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = 'AiInsightsError';
    this.code = code;
    this.status = status;
  }
}

export class AiInsightsInvalidResponseError extends AiInsightsError {
  constructor(message = 'A IA retornou uma resposta inválida.') {
    super('AI_INSIGHTS_INVALID_RESPONSE', message, 502);
    this.name = 'AiInsightsInvalidResponseError';
  }
}

export class AiCopilotUnsupportedQueryError extends AiInsightsError {
  constructor(message = 'A pergunta não corresponde a uma consulta segura suportada pelo copilot.') {
    super('AI_COPILOT_UNSUPPORTED_QUERY', message, 422);
    this.name = 'AiCopilotUnsupportedQueryError';
  }
}

export class AiCopilotInvalidQueryError extends AiInsightsError {
  constructor(message = 'Os parâmetros da consulta do copilot são inválidos.') {
    super('AI_COPILOT_INVALID_QUERY', message, 422);
    this.name = 'AiCopilotInvalidQueryError';
  }
}

export class AiCopilotForbiddenQueryError extends AiInsightsError {
  constructor(message = 'A consulta do copilot referencia contrato fora do seu acesso.') {
    super('AI_COPILOT_FORBIDDEN', message, 403);
    this.name = 'AiCopilotForbiddenQueryError';
  }
}

function stripJsonFence(rawText: string): string {
  const trimmed = rawText.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenced ? fenced[1]?.trim() ?? trimmed : trimmed;
}

function parseJsonObject(rawText: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripJsonFence(rawText));
  } catch {
    throw new AiInsightsInvalidResponseError('A resposta da IA não é um JSON válido.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new AiInsightsInvalidResponseError();
  }
  return parsed as Record<string, unknown>;
}

function readRequiredString(
  value: unknown,
  label: string,
  maxLength = 4000
): string {
  if (typeof value !== 'string') {
    throw new AiInsightsInvalidResponseError(`O campo "${label}" da resposta deve ser texto.`);
  }
  const trimmed = value.trim();
  if (!trimmed) {
    throw new AiInsightsInvalidResponseError(`O campo "${label}" da resposta está vazio.`);
  }
  return trimmed.slice(0, maxLength);
}

function readStringList(value: unknown, maxItems: number, maxLength = 500): string[] {
  if (!Array.isArray(value)) return [];
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    result.push(trimmed.slice(0, maxLength));
    if (result.length >= maxItems) break;
  }
  return result;
}

function parseClampedInt(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(Math.floor(parsed), min), max);
}

// ─────────────────────────────────────────────────────────────────────
// Resumo de diferenças (diff determinístico + resumo pela IA)
// ─────────────────────────────────────────────────────────────────────

export interface DiffLine {
  type: 'added' | 'removed' | 'unchanged';
  baseLine: number | null;
  targetLine: number | null;
  text: string;
}

export interface DiffStats {
  baseLines: number;
  targetLines: number;
  added: number;
  removed: number;
  unchanged: number;
  truncated: boolean;
}

export interface DiffResult {
  lines: DiffLine[];
  stats: DiffStats;
}

export interface DiffLimits {
  maxLines: number;
  maxChars: number;
}

const DEFAULT_DIFF_MAX_LINES = 400;
const DEFAULT_DIFF_MAX_CHARS = 12000;
const MAX_DIFF_INPUT_LINES = 2000;
const MAX_LCS_CELLS = 250_000;

export function getDiffLimits(env: NodeJS.ProcessEnv = process.env): DiffLimits {
  return {
    maxLines: parseClampedInt(env.AI_DIFF_MAX_LINES, DEFAULT_DIFF_MAX_LINES, 50, 2000),
    maxChars: parseClampedInt(env.AI_DIFF_MAX_CHARS, DEFAULT_DIFF_MAX_CHARS, 1000, 60000),
  };
}

function normalizeDiffLines(text: string): { lines: string[]; truncated: boolean } {
  if (typeof text !== 'string') return { lines: [], truncated: false };
  const normalized = text
    .replace(/\u0000/g, '')
    .replace(/\r\n?/g, '\n')
    .trimEnd();
  if (!normalized) return { lines: [], truncated: false };
  const all = normalized.split('\n');
  if (all.length > MAX_DIFF_INPUT_LINES) {
    return { lines: all.slice(0, MAX_DIFF_INPUT_LINES), truncated: true };
  }
  return { lines: all, truncated: false };
}

function computeLcsDiff(base: string[], target: string[]): DiffLine[] {
  const m = base.length;
  const n = target.length;
  const width = n + 1;
  const dp = new Int32Array((m + 1) * width);
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      if (base[i] === target[j]) {
        dp[i * width + j] = dp[(i + 1) * width + j + 1]! + 1;
      } else {
        dp[i * width + j] = Math.max(
          dp[(i + 1) * width + j]!,
          dp[i * width + j + 1]!
        );
      }
    }
  }

  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (base[i] === target[j]) {
      lines.push({
        type: 'unchanged',
        baseLine: i + 1,
        targetLine: j + 1,
        text: base[i]!,
      });
      i += 1;
      j += 1;
    } else if (dp[(i + 1) * width + j]! >= dp[i * width + j + 1]!) {
      lines.push({ type: 'removed', baseLine: i + 1, targetLine: null, text: base[i]! });
      i += 1;
    } else {
      lines.push({ type: 'added', baseLine: null, targetLine: j + 1, text: target[j]! });
      j += 1;
    }
  }
  while (i < m) {
    lines.push({ type: 'removed', baseLine: i + 1, targetLine: null, text: base[i]! });
    i += 1;
  }
  while (j < n) {
    lines.push({ type: 'added', baseLine: null, targetLine: j + 1, text: target[j]! });
    j += 1;
  }
  return lines;
}

function computePrefixSuffixDiff(base: string[], target: string[]): DiffLine[] {
  let prefix = 0;
  while (prefix < base.length && prefix < target.length && base[prefix] === target[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < base.length - prefix &&
    suffix < target.length - prefix &&
    base[base.length - 1 - suffix] === target[target.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const lines: DiffLine[] = [];
  for (let index = 0; index < prefix; index += 1) {
    lines.push({
      type: 'unchanged',
      baseLine: index + 1,
      targetLine: index + 1,
      text: base[index]!,
    });
  }
  for (let index = prefix; index < base.length - suffix; index += 1) {
    lines.push({ type: 'removed', baseLine: index + 1, targetLine: null, text: base[index]! });
  }
  for (let index = prefix; index < target.length - suffix; index += 1) {
    lines.push({ type: 'added', baseLine: null, targetLine: index + 1, text: target[index]! });
  }
  for (let offset = suffix; offset > 0; offset -= 1) {
    const baseIndex = base.length - offset;
    const targetIndex = target.length - offset;
    lines.push({
      type: 'unchanged',
      baseLine: baseIndex + 1,
      targetLine: targetIndex + 1,
      text: base[baseIndex]!,
    });
  }
  return lines;
}

/**
 * Diff de linhas determinístico (LCS quando o custo é pequeno; prefixo/sufixo
 * como fallback). `stats` reflete o texto completo; `lines` é limitado por
 * `maxLines` para proteger o prompt e a resposta HTTP.
 */
export function computeLineDiff(
  baseText: string,
  targetText: string,
  options: { maxLines?: number | undefined } = {}
): DiffResult {
  const baseInfo = normalizeDiffLines(baseText);
  const targetInfo = normalizeDiffLines(targetText);
  const base = baseInfo.lines;
  const target = targetInfo.lines;
  const fullLines =
    base.length * target.length <= MAX_LCS_CELLS
      ? computeLcsDiff(base, target)
      : computePrefixSuffixDiff(base, target);

  let added = 0;
  let removed = 0;
  let unchanged = 0;
  for (const line of fullLines) {
    if (line.type === 'added') added += 1;
    else if (line.type === 'removed') removed += 1;
    else unchanged += 1;
  }

  const defaults = getDiffLimits();
  const maxLines = parseClampedInt(
    options.maxLines !== undefined ? String(options.maxLines) : undefined,
    defaults.maxLines,
    1,
    5000
  );
  const truncated = baseInfo.truncated || targetInfo.truncated || fullLines.length > maxLines;

  return {
    lines: fullLines.slice(0, maxLines),
    stats: {
      baseLines: base.length,
      targetLines: target.length,
      added,
      removed,
      unchanged,
      truncated,
    },
  };
}

/** Formata o diff em linhas `+`/`-`/` ` limitadas por caracteres para o prompt. */
export function formatDiffForPrompt(
  diff: DiffResult,
  maxChars: number = getDiffLimits().maxChars
): string {
  const parts: string[] = [];
  let used = 0;
  let cut = false;
  for (const line of diff.lines) {
    const prefix = line.type === 'added' ? '+' : line.type === 'removed' ? '-' : ' ';
    const text = `${prefix} ${line.text}`;
    if (used + text.length + 1 > maxChars) {
      cut = true;
      break;
    }
    parts.push(text);
    used += text.length + 1;
  }
  if (cut || diff.stats.truncated) {
    parts.push('... (diff truncado para caber no limite de caracteres)');
  }
  return parts.join('\n');
}

export function buildDiffSummarySystemPrompt(): string {
  return [
    'Você é um engenheiro documental sênior do Bramen Docs.',
    'Analise o diff textual entre duas revisões do mesmo documento técnico e produza um resumo das mudanças.',
    'Responda SOMENTE com JSON válido no formato:',
    '{"summary":"<resumo objetivo em português>","changes":[{"type":"ADDED|REMOVED|MODIFIED|IMPACT","description":"<descrição>"}]}',
    'Use linhas iniciadas por "+" como adicionadas e "-" como removidas.',
    'Não invente alterações que não estejam no diff. Seja objetivo e cite valores técnicos relevantes.',
  ].join('\n');
}

export function buildDiffSummaryUserPrompt(input: {
  codigoDocumento: string;
  titulo: string;
  fromVersion: string;
  toVersion: string;
  diffText: string;
  stats: DiffStats;
}): string {
  return [
    `Documento: ${input.codigoDocumento} — ${input.titulo}`,
    `Revisão base: ${input.fromVersion}`,
    `Revisão destino: ${input.toVersion}`,
    `Estatísticas: +${input.stats.added} linhas adicionadas, -${input.stats.removed} removidas, ${input.stats.unchanged} inalteradas.`,
    '',
    'Diff:',
    input.diffText,
    '',
    'Responda apenas com o JSON conforme instruído.',
  ].join('\n');
}

export function getDiffSummarySchema(): Record<string, unknown> {
  return {
    type: 'object',
    properties: {
      summary: { type: 'string' },
      changes: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            type: { type: 'string' },
            description: { type: 'string' },
          },
          required: ['type', 'description'],
        },
      },
    },
    required: ['summary', 'changes'],
  };
}

export interface DiffSummaryChange {
  type: 'ADDED' | 'REMOVED' | 'MODIFIED' | 'IMPACT';
  description: string;
}

export interface DiffSummaryResult {
  summary: string;
  changes: DiffSummaryChange[];
}

const DIFF_CHANGE_TYPES: DiffSummaryChange['type'][] = [
  'ADDED',
  'REMOVED',
  'MODIFIED',
  'IMPACT',
];

export function parseDiffSummaryResponse(rawText: string): DiffSummaryResult {
  const root = parseJsonObject(rawText);
  const summary = readRequiredString(root.summary, 'summary', 4000);
  if (!Array.isArray(root.changes)) {
    throw new AiInsightsInvalidResponseError('O campo "changes" da resposta deve ser uma lista.');
  }
  const changes: DiffSummaryChange[] = [];
  for (const item of root.changes) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const entry = item as Record<string, unknown>;
    if (typeof entry.description !== 'string') continue;
    const description = entry.description.trim();
    if (!description) continue;
    const rawType = typeof entry.type === 'string' ? entry.type.trim().toUpperCase() : '';
    const type = (DIFF_CHANGE_TYPES as string[]).includes(rawType)
      ? (rawType as DiffSummaryChange['type'])
      : 'MODIFIED';
    changes.push({ type, description: description.slice(0, 500) });
    if (changes.length >= 20) break;
  }
  return { summary, changes };
}

// ─────────────────────────────────────────────────────────────────────
// MDR inteligente
// ─────────────────────────────────────────────────────────────────────

export interface MdrDocumentSnapshot {
  codigoDocumento: string;
  titulo: string;
  disciplina: string | null;
  pacote: string | null;
  currentRevision: string | null;
  revisionStatus: string | null;
  workflowStatus: string | null;
  approvalPending: boolean;
}

export interface MdrStats {
  totalDocuments: number;
  withoutRevision: number;
  approved: number;
  pendingApproval: number;
  rejected: number;
}

export function buildMdrStats(documents: MdrDocumentSnapshot[]): MdrStats {
  let withoutRevision = 0;
  let approved = 0;
  let pendingApproval = 0;
  let rejected = 0;
  for (const doc of documents) {
    if (!doc.currentRevision) {
      withoutRevision += 1;
      continue;
    }
    if (doc.approvalPending) pendingApproval += 1;
    if (doc.revisionStatus === 'APROVADO') approved += 1;
    if (doc.revisionStatus === 'REJEITADO' || doc.workflowStatus === 'REPROVADO') {
      rejected += 1;
    }
  }
  return {
    totalDocuments: documents.length,
    withoutRevision,
    approved,
    pendingApproval,
    rejected,
  };
}

export function getMdrMaxDocuments(env: NodeJS.ProcessEnv = process.env): number {
  return parseClampedInt(env.AI_MDR_MAX_DOCUMENTS, 300, 1, 1000);
}

export function buildMdrSystemPrompt(): string {
  return [
    'Você é um document controller sênior do Bramen Docs.',
    'Analise o snapshot do MDR (Master Document Register) de um contrato de engenharia e aponte inconsistências e lacunas.',
    'Responda SOMENTE com JSON válido no formato:',
    '{"summary":"<resumo em português>","issues":[{"severity":"HIGH|MEDIUM|LOW","codigoDocumento":"<código existente ou null>","type":"<tipo curto>","message":"<descrição>"}],"recommendations":["<ação recomendada>"]}',
    'Só cite codigoDocumento que exista no snapshot. Use null para observações gerais.',
    'Não invente documentos, revisões ou status ausentes do snapshot.',
  ].join('\n');
}

export function buildMdrUserPrompt(
  contract: { codigo: string; nome: string },
  documents: MdrDocumentSnapshot[],
  stats: MdrStats
): string {
  return [
    `Contrato: ${contract.codigo} — ${contract.nome}`,
    `Estatísticas: ${JSON.stringify(stats)}`,
    '',
    'Documentos do MDR:',
    JSON.stringify(documents),
    '',
    'Responda apenas com o JSON conforme instruído.',
  ].join('\n');
}

export function getMdrResponseSchema(): Record<string, unknown> {
  return {
    type: 'object',
    properties: {
      summary: { type: 'string' },
      issues: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            severity: { type: 'string' },
            codigoDocumento: { type: 'string' },
            type: { type: 'string' },
            message: { type: 'string' },
          },
          required: ['severity', 'codigoDocumento', 'type', 'message'],
        },
      },
      recommendations: { type: 'array', items: { type: 'string' } },
    },
    required: ['summary', 'issues', 'recommendations'],
  };
}

export interface MdrIssue {
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  codigoDocumento: string | null;
  type: string;
  message: string;
}

export interface MdrAnalysisResult {
  summary: string;
  issues: MdrIssue[];
  recommendations: string[];
  ignoredIssues: number;
}

function normalizeSeverity(value: unknown): MdrIssue['severity'] {
  if (typeof value !== 'string') return 'LOW';
  const normalized = value.trim().toUpperCase();
  if (normalized === 'HIGH' || normalized === 'CRITICAL' || normalized === 'ALTA') return 'HIGH';
  if (normalized === 'MEDIUM' || normalized === 'MEDIA' || normalized === 'MÉDIA') return 'MEDIUM';
  return 'LOW';
}

/**
 * Interpreta a análise do MDR e descarta issues que citam documentos fora do
 * snapshot (proteção contra alucinação/código de outro contrato).
 */
export function parseMdrResponse(rawText: string, knownCodes: Set<string>): MdrAnalysisResult {
  const root = parseJsonObject(rawText);
  const summary = readRequiredString(root.summary, 'summary', 4000);
  if (!Array.isArray(root.issues)) {
    throw new AiInsightsInvalidResponseError('O campo "issues" da resposta deve ser uma lista.');
  }
  const issues: MdrIssue[] = [];
  let ignoredIssues = 0;
  for (const item of root.issues) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const entry = item as Record<string, unknown>;
    const rawCode =
      typeof entry.codigoDocumento === 'string' && entry.codigoDocumento.trim()
        ? entry.codigoDocumento.trim()
        : null;
    if (rawCode !== null && !knownCodes.has(rawCode)) {
      ignoredIssues += 1;
      continue;
    }
    const message = typeof entry.message === 'string' ? entry.message.trim() : '';
    if (!message) continue;
    const type =
      typeof entry.type === 'string' && entry.type.trim()
        ? entry.type.trim().slice(0, 60)
        : 'INCONSISTENCY';
    issues.push({
      severity: normalizeSeverity(entry.severity),
      codigoDocumento: rawCode,
      type,
      message: message.slice(0, 600),
    });
    if (issues.length >= 30) break;
  }
  return {
    summary,
    issues,
    recommendations: readStringList(root.recommendations, 10, 500),
    ignoredIssues,
  };
}

// ─────────────────────────────────────────────────────────────────────
// Pré-flight de GRD (checks determinísticos + parecer da IA)
// ─────────────────────────────────────────────────────────────────────

export type GrdPreflightSeverity = 'ERROR' | 'WARNING' | 'INFO';

export interface GrdPreflightCheck {
  code: string;
  severity: GrdPreflightSeverity;
  message: string;
  revisionId?: number;
  codigoDocumento?: string;
}

export interface GrdPreflightRevisionInput {
  id: number;
  documentId: number;
  codigoDocumento: string;
  versionLabel: string;
  status: string;
  hasExtractedText: boolean;
  pendingApprovals: number;
  existingTransmittals: Array<{ id: number; codigo: string; superseded: boolean }>;
}

export interface GrdPreflightCheckInput {
  revisionIds: number[];
  revisions: GrdPreflightRevisionInput[];
  requestedSupersedesTransmittalId?: number | null | undefined;
  supersededTransmittal?: { id: number; codigo: string; alreadySuperseded: boolean } | null | undefined;
  supersededRevisions?: Array<{ revisionId: number; supersededRevisionId: number }> | undefined;
  supersededRevisionRows?: Array<{ id: number; documentId: number }> | undefined;
  acknowledgmentDueAt?: string | null | undefined;
  recipientCount: number;
  legacyDestinatario?: string | null | undefined;
  now?: Date | undefined;
}

/**
 * Reproduz no pré-flight as mesmas travas do gatekeeper de emissão de GRD
 * (duplicidade, lote no contrato, status APROVADO, pendências, substituição,
 * prazo e destinatários). `ready` nunca depende da resposta da IA.
 */
export function runGrdPreflightChecks(input: GrdPreflightCheckInput): GrdPreflightCheck[] {
  const checks: GrdPreflightCheck[] = [];
  const now = input.now ?? new Date();
  const revisionById = new Map(input.revisions.map((revision) => [revision.id, revision]));

  const seen = new Set<number>();
  const duplicates = new Set<number>();
  for (const id of input.revisionIds) {
    if (seen.has(id)) duplicates.add(id);
    seen.add(id);
  }
  if (duplicates.size > 0) {
    checks.push({
      code: 'DUPLICATE_REVISION',
      severity: 'ERROR',
      message: `Revisões duplicadas no lote: ${Array.from(duplicates).join(', ')}.`,
    });
  }

  const unknownIds = input.revisionIds.filter((id) => !revisionById.has(id));
  if (unknownIds.length > 0) {
    checks.push({
      code: 'REVISION_NOT_FOUND',
      severity: 'ERROR',
      message: `Revisões inexistentes ou de outro contrato: ${unknownIds.join(', ')}.`,
    });
  }

  for (const id of input.revisionIds) {
    const revision = revisionById.get(id);
    if (!revision) continue;
    if (revision.status !== 'APROVADO') {
      checks.push({
        code: 'REVISION_NOT_APPROVED',
        severity: 'ERROR',
        revisionId: revision.id,
        codigoDocumento: revision.codigoDocumento,
        message: `${revision.codigoDocumento} (${revision.versionLabel}) está com status ${revision.status}; é obrigatório APROVADO.`,
      });
    }
    if (revision.pendingApprovals > 0) {
      checks.push({
        code: 'PENDING_APPROVAL',
        severity: 'WARNING',
        revisionId: revision.id,
        codigoDocumento: revision.codigoDocumento,
        message: `${revision.codigoDocumento} (${revision.versionLabel}) possui carimbo PENDENTE no histórico.`,
      });
    }
    if (!revision.hasExtractedText) {
      checks.push({
        code: 'NO_OCR_TEXT',
        severity: 'WARNING',
        revisionId: revision.id,
        codigoDocumento: revision.codigoDocumento,
        message: `${revision.codigoDocumento} (${revision.versionLabel}) não possui texto OCR extraído.`,
      });
    }
    const activeTransmittals = revision.existingTransmittals.filter((item) => !item.superseded);
    if (activeTransmittals.length > 0) {
      checks.push({
        code: 'REVISION_ALREADY_EMITTED',
        severity: 'WARNING',
        revisionId: revision.id,
        codigoDocumento: revision.codigoDocumento,
        message: `${revision.codigoDocumento} (${revision.versionLabel}) já consta em GRD ativa: ${activeTransmittals
          .map((item) => item.codigo)
          .join(', ')}.`,
      });
    }
  }

  if (input.requestedSupersedesTransmittalId != null) {
    if (!input.supersededTransmittal) {
      checks.push({
        code: 'SUPERSEDED_TRANSMITTAL_NOT_FOUND',
        severity: 'ERROR',
        message: 'A GRD a substituir não pertence a este contrato ou não existe.',
      });
    } else if (input.supersededTransmittal.alreadySuperseded) {
      checks.push({
        code: 'TRANSMITTAL_ALREADY_SUPERSEDED',
        severity: 'ERROR',
        message: `A GRD ${input.supersededTransmittal.codigo} já foi substituída por outra GRD.`,
      });
    }
  }

  const supersededPairs = input.supersededRevisions ?? [];
  if (supersededPairs.length > 0) {
    const rowById = new Map((input.supersededRevisionRows ?? []).map((row) => [row.id, row]));
    const pairByRevision = new Map<number, number>();
    for (const pair of supersededPairs) {
      const batchRevision = revisionById.get(pair.revisionId);
      if (!batchRevision) {
        checks.push({
          code: 'SUPERSEDED_PAIR_INVALID',
          severity: 'ERROR',
          message: `Revisão substituída referencia item fora do lote: ${pair.revisionId}.`,
        });
        continue;
      }
      if (pairByRevision.has(pair.revisionId)) {
        checks.push({
          code: 'SUPERSEDED_PAIR_INVALID',
          severity: 'ERROR',
          revisionId: batchRevision.id,
          codigoDocumento: batchRevision.codigoDocumento,
          message: 'Uma revisão do lote não pode substituir mais de uma revisão.',
        });
        continue;
      }
      pairByRevision.set(pair.revisionId, pair.supersededRevisionId);
      if (pair.supersededRevisionId === pair.revisionId) {
        checks.push({
          code: 'SUPERSEDED_SELF',
          severity: 'ERROR',
          revisionId: batchRevision.id,
          codigoDocumento: batchRevision.codigoDocumento,
          message: 'Uma revisão não pode substituir a si mesma.',
        });
        continue;
      }
      const row = rowById.get(pair.supersededRevisionId);
      if (!row) {
        checks.push({
          code: 'SUPERSEDED_REVISION_NOT_FOUND',
          severity: 'ERROR',
          revisionId: batchRevision.id,
          codigoDocumento: batchRevision.codigoDocumento,
          message: `Revisão substituída ${pair.supersededRevisionId} não pertence a este contrato ou não existe.`,
        });
        continue;
      }
      if (row.documentId !== batchRevision.documentId) {
        checks.push({
          code: 'SUPERSEDED_DOCUMENT_MISMATCH',
          severity: 'ERROR',
          revisionId: batchRevision.id,
          codigoDocumento: batchRevision.codigoDocumento,
          message: 'A revisão substituída deve pertencer ao mesmo documento da revisão do lote.',
        });
      }
    }
  }

  if (input.acknowledgmentDueAt) {
    const parsed = new Date(input.acknowledgmentDueAt);
    if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= now.getTime()) {
      checks.push({
        code: 'INVALID_DUE_AT',
        severity: 'ERROR',
        message: 'O prazo de acknowledgment deve ser uma data/hora futura válida.',
      });
    }
  }

  if (input.recipientCount <= 0 && !input.legacyDestinatario?.trim()) {
    checks.push({
      code: 'NO_RECIPIENTS',
      severity: 'WARNING',
      message: 'A GRD não possui destinatários informados; a ciência não poderá ser coletada por link.',
    });
  }

  return checks;
}

export function buildGrdPreflightSystemPrompt(): string {
  return [
    'Você é um document controller sênior do Bramen Docs.',
    'Analise os checks determinísticos do pré-flight de emissão de uma GRD e produza um parecer curto e recomendações.',
    'Responda SOMENTE com JSON válido no formato:',
    '{"summary":"<parecer em português>","recommendations":["<recomendação>"]}',
    'O resultado de bloqueio (ready) é calculado pelo servidor; não tente alterá-lo.',
    'Não invente documentos, revisões ou pendências que não estejam nos checks.',
  ].join('\n');
}

export function buildGrdPreflightUserPrompt(input: {
  revisionIds: number[];
  checks: GrdPreflightCheck[];
  revisions: Array<{
    id: number;
    codigoDocumento: string;
    versionLabel: string;
    status: string;
  }>;
}): string {
  return [
    `Revisões do lote: ${JSON.stringify(input.revisions)}`,
    `Checks determinísticos: ${JSON.stringify(input.checks)}`,
    '',
    'Responda apenas com o JSON conforme instruído.',
  ].join('\n');
}

export function getGrdPreflightSchema(): Record<string, unknown> {
  return {
    type: 'object',
    properties: {
      summary: { type: 'string' },
      recommendations: { type: 'array', items: { type: 'string' } },
    },
    required: ['summary', 'recommendations'],
  };
}

export function parseGrdPreflightResponse(rawText: string): {
  summary: string;
  recommendations: string[];
} {
  const root = parseJsonObject(rawText);
  const summary = readRequiredString(root.summary, 'summary', 4000);
  if (!Array.isArray(root.recommendations)) {
    throw new AiInsightsInvalidResponseError(
      'O campo "recommendations" da resposta deve ser uma lista.'
    );
  }
  return { summary, recommendations: readStringList(root.recommendations, 10, 500) };
}

// ─────────────────────────────────────────────────────────────────────
// Consolidação de comentários de aprovação
// ─────────────────────────────────────────────────────────────────────

export interface CommentConsolidationSource {
  approvalId: number;
  stage: string;
  status: string;
  reviewerName: string | null;
  isClient: boolean;
  reviewedAt: string | null;
  comments: string;
}

export interface ConsolidatedCommentGroup {
  theme: string;
  summary: string;
  actionItems: string[];
  approvalIds: number[];
}

export function buildCommentConsolidationSystemPrompt(): string {
  return [
    'Você é um coordenador de engenharia do Bramen Docs.',
    'Consolide os comentários de aprovação de uma revisão em temas acionáveis.',
    'Responda SOMENTE com JSON válido no formato:',
    '{"groups":[{"theme":"<tema>","summary":"<resumo>","actionItems":["<ação>"],"approvalIds":[<ids dos comentários usados>]}]}',
    'Use apenas approvalIds fornecidos nas fontes. Não invente comentários, temas ou ids.',
    'Se um comentário não se encaixar em um tema relevante, não crie um grupo artificial.',
  ].join('\n');
}

export function buildCommentConsolidationUserPrompt(input: {
  codigoDocumento: string;
  titulo: string;
  versionLabel: string;
  sources: CommentConsolidationSource[];
}): string {
  return [
    `Documento: ${input.codigoDocumento} — ${input.titulo} (Revisão ${input.versionLabel})`,
    '',
    'Comentários (fontes numeradas por approvalId):',
    JSON.stringify(input.sources),
    '',
    'Responda apenas com o JSON conforme instruído.',
  ].join('\n');
}

export function getCommentConsolidationSchema(): Record<string, unknown> {
  return {
    type: 'object',
    properties: {
      groups: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            theme: { type: 'string' },
            summary: { type: 'string' },
            actionItems: { type: 'array', items: { type: 'string' } },
            approvalIds: { type: 'array', items: { type: 'integer' } },
          },
          required: ['theme', 'summary', 'actionItems', 'approvalIds'],
        },
      },
    },
    required: ['groups'],
  };
}

/**
 * Interpreta os grupos consolidados e descarta citações a approvalIds que não
 * foram enviados ao modelo. Grupos sem nenhuma citação válida são removidos.
 */
export function parseCommentConsolidationResponse(
  rawText: string,
  knownApprovalIds: Set<number>
): { groups: ConsolidatedCommentGroup[]; ignoredCitations: number } {
  const root = parseJsonObject(rawText);
  if (!Array.isArray(root.groups)) {
    throw new AiInsightsInvalidResponseError('O campo "groups" da resposta deve ser uma lista.');
  }
  const groups: ConsolidatedCommentGroup[] = [];
  let ignoredCitations = 0;
  for (const item of root.groups) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const entry = item as Record<string, unknown>;
    const theme = typeof entry.theme === 'string' ? entry.theme.trim() : '';
    const summary = typeof entry.summary === 'string' ? entry.summary.trim() : '';
    if (!theme || !summary) continue;
    const rawIds = Array.isArray(entry.approvalIds) ? entry.approvalIds : [];
    const approvalIds: number[] = [];
    for (const raw of rawIds) {
      const parsed = typeof raw === 'number' ? raw : Number(raw);
      if (!Number.isInteger(parsed)) {
        ignoredCitations += 1;
        continue;
      }
      if (!knownApprovalIds.has(parsed)) {
        ignoredCitations += 1;
        continue;
      }
      if (!approvalIds.includes(parsed)) approvalIds.push(parsed);
    }
    if (approvalIds.length === 0) continue;
    groups.push({
      theme: theme.slice(0, 200),
      summary: summary.slice(0, 1000),
      actionItems: readStringList(entry.actionItems, 10, 300),
      approvalIds,
    });
    if (groups.length >= 20) break;
  }
  return { groups, ignoredCitations };
}

// ─────────────────────────────────────────────────────────────────────
// Copilot do portfólio — catálogo fechado de consultas seguras
// ─────────────────────────────────────────────────────────────────────

export const COPILOT_INTENTS = [
  'portfolio.overview',
  'approvals.pending',
  'grds.pending_ack',
  'documents.status_summary',
] as const;

export type CopilotIntent = (typeof COPILOT_INTENTS)[number];

const copilotContractIdSchema = z.coerce.number().int().positive().optional();
const copilotLimitSchema = z.coerce.number().int().min(1).max(50).optional();

export const COPILOT_PARAM_SCHEMAS = {
  'portfolio.overview': z.object({}).strict(),
  'approvals.pending': z
    .object({
      stage: z.enum(['VERIFICACAO', 'APROVACAO', 'CLIENTE']).optional(),
      contractId: copilotContractIdSchema,
      limit: copilotLimitSchema,
    })
    .strict(),
  'grds.pending_ack': z
    .object({
      overdueOnly: z.boolean().optional(),
      contractId: copilotContractIdSchema,
      limit: copilotLimitSchema,
    })
    .strict(),
  'documents.status_summary': z
    .object({
      contractId: copilotContractIdSchema,
    })
    .strict(),
} satisfies Record<CopilotIntent, z.ZodType>;

export type CopilotQueryParams = {
  'portfolio.overview': Record<string, never>;
  'approvals.pending': {
    stage?: 'VERIFICACAO' | 'APROVACAO' | 'CLIENTE';
    contractId?: number;
    limit?: number;
  };
  'grds.pending_ack': {
    overdueOnly?: boolean;
    contractId?: number;
    limit?: number;
  };
  'documents.status_summary': {
    contractId?: number;
  };
};

export interface CopilotQuery {
  intent: CopilotIntent;
  params: Record<string, unknown>;
}

export function isCopilotIntent(value: unknown): value is CopilotIntent {
  return typeof value === 'string' && (COPILOT_INTENTS as readonly string[]).includes(value);
}

/** Valida intent e parâmetros contra o catálogo fechado (nunca SQL livre). */
export function validateCopilotQuery(intentRaw: unknown, paramsRaw: unknown): CopilotQuery {
  if (!isCopilotIntent(intentRaw)) {
    throw new AiCopilotUnsupportedQueryError();
  }
  const intent = intentRaw;
  const paramsInput =
    paramsRaw === undefined || paramsRaw === null
      ? {}
      : paramsRaw;
  if (typeof paramsInput !== 'object' || Array.isArray(paramsInput)) {
    throw new AiCopilotInvalidQueryError('Os parâmetros da consulta devem ser um objeto.');
  }
  const parsed = COPILOT_PARAM_SCHEMAS[intent].safeParse(paramsInput);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new AiCopilotInvalidQueryError(
      issue ? `Parâmetros inválidos para ${intent}: ${issue.message}.` : undefined
    );
  }
  return { intent, params: parsed.data as Record<string, unknown> };
}

export function buildCopilotSystemPrompt(): string {
  return [
    'Você é o copilot de portfólio do Bramen Docs.',
    'Sua única tarefa é classificar a pergunta do usuário em UMA consulta segura do catálogo abaixo.',
    'Você NUNCA escreve SQL, expressões Prisma ou código. Apenas escolhe intent e parâmetros.',
    'Catálogo:',
    '- portfolio.overview: visão geral do portfólio da organização (sem parâmetros).',
    '- approvals.pending: aprovações pendentes; params opcionais: stage (VERIFICACAO|APROVACAO|CLIENTE), contractId (int), limit (1..50).',
    '- grds.pending_ack: GRDs aguardando ciência; params opcionais: overdueOnly (boolean), contractId (int), limit (1..50).',
    '- documents.status_summary: resumo de documentos e status de revisões; params opcionais: contractId (int).',
    'Responda SOMENTE com JSON válido no formato:',
    '{"intent":"<uma das intents do catálogo>","params":{}}',
    'Se a pergunta não corresponder a nenhuma intent do catálogo, responda com intent "unsupported".',
    'Nunca invente dados ou respostas; apenas classifique a consulta.',
  ].join('\n');
}

export function buildCopilotUserPrompt(question: string): string {
  return `Pergunta do usuário: ${question.trim()}\n\nResponda apenas com o JSON conforme instruído.`;
}

export function getCopilotQuerySchema(): Record<string, unknown> {
  return {
    type: 'object',
    properties: {
      intent: {
        type: 'string',
        enum: [...COPILOT_INTENTS, 'unsupported'],
      },
      params: {
        type: 'object',
        properties: {
          stage: { type: 'string', enum: ['VERIFICACAO', 'APROVACAO', 'CLIENTE'] },
          contractId: { type: 'integer' },
          limit: { type: 'integer' },
          overdueOnly: { type: 'boolean' },
        },
      },
    },
    required: ['intent', 'params'],
  };
}

export function parseCopilotQueryResponse(rawText: string): CopilotQuery {
  const root = parseJsonObject(rawText);
  if (root.intent === 'unsupported') {
    throw new AiCopilotUnsupportedQueryError();
  }
  return validateCopilotQuery(root.intent, root.params ?? {});
}

export interface CopilotPortfolioOverview {
  contracts: number;
  documents: number;
  pendingApprovals: number;
  pendingGrds: number;
  overdueGrds: number;
}

export interface CopilotApprovalItem {
  approvalId: number;
  stage: string;
  contractId: number;
  contractCodigo: string;
  codigoDocumento: string;
  titulo: string;
  versionLabel: string;
  dueAt: string | null;
  requestedAt: string;
}

export interface CopilotPendingGrdItem {
  recipientId: number;
  nome: string;
  email: string | null;
  status: string;
  tokenExpiresAt: string | null;
  transmittalId: number;
  transmittalCodigo: string;
  assunto: string;
  contractId: number;
  contractCodigo: string;
}

export interface CopilotDocumentsSummary {
  totalDocuments: number;
  withoutRevision: number;
  revisionsByStatus: Record<string, number>;
}

/** Gera uma resposta determinística em português a partir dos dados reais. */
export function buildCopilotAnswer(intent: CopilotIntent, data: unknown): string {
  if (intent === 'portfolio.overview') {
    const overview = data as CopilotPortfolioOverview;
    return (
      `Portfólio: ${overview.contracts} contrato(s), ${overview.documents} documento(s), ` +
      `${overview.pendingApprovals} aprovação(ões) pendente(s) e ${overview.pendingGrds} GRD(s) ` +
      `aguardando ciência (${overview.overdueGrds} vencida(s)).`
    );
  }
  if (intent === 'approvals.pending') {
    const payload = data as { total: number; items: CopilotApprovalItem[] };
    if (payload.total === 0) return 'Não há aprovações pendentes para os filtros informados.';
    const highlights = payload.items
      .slice(0, 5)
      .map(
        (item) =>
          `${item.contractCodigo}/${item.codigoDocumento} ${item.versionLabel} (${item.stage})`
      )
      .join('; ');
    return `Há ${payload.total} aprovação(ões) pendente(s). Principais: ${highlights}.`;
  }
  if (intent === 'grds.pending_ack') {
    const payload = data as { total: number; items: CopilotPendingGrdItem[] };
    if (payload.total === 0) return 'Não há GRDs aguardando ciência para os filtros informados.';
    const highlights = payload.items
      .slice(0, 5)
      .map(
        (item) =>
          `${item.contractCodigo}/${item.transmittalCodigo} — ${item.nome}${
            item.tokenExpiresAt ? ` (prazo ${item.tokenExpiresAt.slice(0, 10)})` : ''
          }`
      )
      .join('; ');
    return `Há ${payload.total} GRD(s) aguardando ciência. Destaques: ${highlights}.`;
  }
  const summary = data as CopilotDocumentsSummary;
  const statuses = Object.entries(summary.revisionsByStatus)
    .map(([status, count]) => `${status}: ${count}`)
    .join(', ');
  return (
    `O portfólio possui ${summary.totalDocuments} documento(s), sendo ${summary.withoutRevision} sem revisão. ` +
    `Revisões por status: ${statuses || 'nenhuma'}.`
  );
}
