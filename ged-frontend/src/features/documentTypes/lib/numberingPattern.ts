/**
 * Espelho frontend das regras de `numberingPattern` do backend
 * (`src/modules/documentTypes/documentType.schemas.ts` + `documents/document.numbering.ts`).
 *
 * Tokens suportados:
 *   {DISC}     → código da disciplina (fallback "GERAL")
 *   {PROJ}     → código do contrato/projeto (fallback "PROJ")
 *   {TIPO}     → código curto do tipo de documento (fallback "DOC")
 *   {SEQ}      → sequência sem padding
 *   {SEQ:0Nd}  → sequência com N dígitos (zero à esquerda), N=1..10
 *
 * Deve existir exatamente um token de sequência.
 */

const ALLOWED_SIMPLE_TOKENS = new Set(['DISC', 'PROJ', 'TIPO']);
const SEQ_TOKEN_RE = /^SEQ(?::0?([1-9]|10)d)?$/;
const TOKEN_RE = /\{([^{}]*)\}/g;
const LITERAL_RE = /^[A-Za-z0-9._/-]*$/;

export interface NumberingPatternTokens {
  disciplina?: string | null;
  projeto?: string | null;
  tipo?: string | null;
}

/** Retorna a lista de problemas do padrão de numeração (vazia = válido). */
export function getNumberingPatternIssues(pattern: string): string[] {
  const issues: string[] = [];

  if (pattern.length === 0) {
    issues.push('O padrão de numeração é obrigatório.');
    return issues;
  }
  if (pattern.length > 100) {
    issues.push('O padrão de numeração deve ter no máximo 100 caracteres.');
  }
  if (/\s/.test(pattern)) {
    issues.push('O padrão de numeração não pode conter espaços.');
  }

  let seqCount = 0;
  let unknownToken = false;
  let invalidSeqToken = false;

  const stripped = pattern.replace(TOKEN_RE, (_match, rawToken: string) => {
    const token = rawToken.trim();
    if (token === 'SEQ' || token.startsWith('SEQ:')) {
      if (!SEQ_TOKEN_RE.test(token)) {
        invalidSeqToken = true;
      } else {
        seqCount += 1;
      }
      return '';
    }
    if (ALLOWED_SIMPLE_TOKENS.has(token)) return '';
    unknownToken = true;
    return '';
  });

  if (unknownToken) {
    issues.push(
      'O padrão de numeração contém token desconhecido. Tokens permitidos: {DISC}, {PROJ}, {TIPO}, {SEQ} e {SEQ:0Nd}.'
    );
  }
  if (invalidSeqToken) {
    issues.push(
      'Token de sequência inválido. Use {SEQ} ou {SEQ:0Nd} com largura de 1 a 10 (ex: {SEQ:04d}).'
    );
  }
  if (/[{}]/.test(stripped)) {
    issues.push('O padrão de numeração contém chaves desbalanceadas.');
  }
  if (!LITERAL_RE.test(stripped)) {
    issues.push(
      'O padrão de numeração contém caracteres inválidos. Use letras, números, ponto, hífen, barra ou sublinhado como separadores.'
    );
  }
  if (seqCount !== 1) {
    issues.push(
      'O padrão de numeração deve conter exatamente um token de sequência ({SEQ} ou {SEQ:0Nd}).'
    );
  }

  return issues;
}

function sanitizeTokenValue(value: string | null | undefined, fallback: string): string {
  if (!value) return fallback;
  const cleaned = value
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned.length > 0 ? cleaned : fallback;
}

/** Gera um exemplo de código para o padrão informado (espelha o backend). */
export function previewNumberingPattern(
  pattern: string,
  tokens: NumberingPatternTokens = {},
  sequence = 1
): string {
  return pattern.replace(TOKEN_RE, (_match, rawToken: string) => {
    const token = rawToken.trim();
    if (token === 'DISC') return sanitizeTokenValue(tokens.disciplina, 'GERAL');
    if (token === 'PROJ') return sanitizeTokenValue(tokens.projeto, 'PROJ');
    if (token === 'TIPO') return sanitizeTokenValue(tokens.tipo, 'DOC');
    if (token === 'SEQ') return String(sequence);

    const padded = /^SEQ:(0?)([1-9]|10)d$/.exec(token);
    if (padded) {
      const width = Number(padded[2]);
      return padded[1] === '0' ? String(sequence).padStart(width, '0') : String(sequence);
    }

    return '';
  });
}
