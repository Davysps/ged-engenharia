/**
 * Numeração automática de documentos a partir do `numberingPattern` do
 * DocumentType (Fase 3.3 — Document Control 2.0).
 *
 * Tokens suportados (validados em `documentType.schemas.ts`):
 *   {DISC}       → código da disciplina do contrato (fallback "GERAL")
 *   {PROJ}       → código do contrato/projeto (fallback "PROJ")
 *   {TIPO}       → código do tipo de documento
 *   {SEQ}        → sequência sem padding
 *   {SEQ:0Nd}    → sequência com N dígitos (zero à esquerda), N=1..10
 */

export interface NumberingTokens {
  disciplina?: string | null;
  projeto?: string | null;
  tipo: string;
}

const TOKEN_RE = /\{([^{}]+)\}/g;

function sanitizeTokenValue(value: string | null | undefined, fallback: string): string {
  if (!value) return fallback;
  const cleaned = value.trim().replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return cleaned.length > 0 ? cleaned : fallback;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function resolveToken(rawToken: string, tokens: NumberingTokens): string | null {
  const token = rawToken.trim();
  if (token === 'DISC') return sanitizeTokenValue(tokens.disciplina, 'GERAL');
  if (token === 'PROJ') return sanitizeTokenValue(tokens.projeto, 'PROJ');
  if (token === 'TIPO') return sanitizeTokenValue(tokens.tipo, 'DOC');
  return null;
}

/** Constrói o código final substituindo os tokens do padrão. */
export function buildSequencedDocumentCode(
  pattern: string,
  tokens: NumberingTokens,
  sequence: number
): string {
  return pattern.replace(TOKEN_RE, (_match, rawToken: string) => {
    const resolved = resolveToken(rawToken, tokens);
    if (resolved !== null) return resolved;

    const token = rawToken.trim();
    if (token === 'SEQ') return String(sequence);

    const padded = /^SEQ:(0?)([1-9]|10)d$/.exec(token);
    if (padded) {
      const width = Number(padded[2]);
      return padded[1] === '0' ? String(sequence).padStart(width, '0') : String(sequence);
    }

    return '';
  });
}

/**
 * Constrói uma RegExp ancorada que reconhece códigos já existentes gerados
 * pelo padrão e captura a sequência no primeiro grupo.
 */
export function buildDocumentCodeRegex(pattern: string, tokens: NumberingTokens): RegExp {
  let source = '';
  let lastIndex = 0;
  TOKEN_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = TOKEN_RE.exec(pattern)) !== null) {
    source += escapeRegex(pattern.slice(lastIndex, match.index));
    const rawToken = match[1] ?? '';
    const resolved = resolveToken(rawToken, tokens);
    if (resolved !== null) {
      source += escapeRegex(resolved);
    } else {
      const token = rawToken.trim();
      if (token === 'SEQ' || /^SEQ:0?([1-9]|10)d$/.test(token)) {
        source += '(\\d+)';
      } else {
        source += escapeRegex(match[0]);
      }
    }
    lastIndex = match.index + match[0].length;
  }
  source += escapeRegex(pattern.slice(lastIndex));

  return new RegExp(`^${source}$`);
}

/** Extrai a sequência de um código existente conforme o padrão, ou null. */
export function extractSequenceFromCode(
  pattern: string,
  tokens: NumberingTokens,
  code: string
): number | null {
  const match = buildDocumentCodeRegex(pattern, tokens).exec(code);
  if (!match || match[1] === undefined) return null;
  const parsed = Number(match[1]);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}
