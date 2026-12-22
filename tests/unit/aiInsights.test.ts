import { describe, expect, it } from 'vitest';
import {
  AiCopilotForbiddenQueryError,
  AiCopilotInvalidQueryError,
  AiCopilotUnsupportedQueryError,
  AiInsightsError,
  AiInsightsInvalidResponseError,
  buildCommentConsolidationSystemPrompt,
  buildCommentConsolidationUserPrompt,
  buildCopilotAnswer,
  buildCopilotSystemPrompt,
  buildCopilotUserPrompt,
  buildDiffSummarySystemPrompt,
  buildDiffSummaryUserPrompt,
  buildGrdPreflightSystemPrompt,
  buildGrdPreflightUserPrompt,
  buildMdrStats,
  buildMdrSystemPrompt,
  buildMdrUserPrompt,
  computeLineDiff,
  formatDiffForPrompt,
  getCommentConsolidationSchema,
  getCopilotQuerySchema,
  getDiffLimits,
  getDiffSummarySchema,
  getGrdPreflightSchema,
  getMdrMaxDocuments,
  getMdrResponseSchema,
  isCopilotIntent,
  parseCommentConsolidationResponse,
  parseCopilotQueryResponse,
  parseDiffSummaryResponse,
  parseGrdPreflightResponse,
  parseMdrResponse,
  runGrdPreflightChecks,
  validateCopilotQuery,
} from '../../src/lib/ai/insights';

describe('lib/ai/insights (Fase 5.4)', () => {
  it('expõe erros tipados com código/status', () => {
    const base = new AiInsightsError('X', 'msg', 418);
    expect(base).toMatchObject({ code: 'X', message: 'msg', status: 418, name: 'AiInsightsError' });
    expect(new AiInsightsInvalidResponseError()).toMatchObject({
      code: 'AI_INSIGHTS_INVALID_RESPONSE',
      status: 502,
    });
    expect(new AiCopilotUnsupportedQueryError()).toMatchObject({
      code: 'AI_COPILOT_UNSUPPORTED_QUERY',
      status: 422,
    });
    expect(new AiCopilotInvalidQueryError()).toMatchObject({
      code: 'AI_COPILOT_INVALID_QUERY',
      status: 422,
    });
    expect(new AiCopilotForbiddenQueryError()).toMatchObject({
      code: 'AI_COPILOT_FORBIDDEN',
      status: 403,
    });
  });

  describe('diff de linhas', () => {
    it('calcula diff LCS com estatísticas e formata para prompt', () => {
      const diff = computeLineDiff('a\nb\nc', 'a\nc\nd');
      expect(diff.lines).toEqual([
        { type: 'unchanged', baseLine: 1, targetLine: 1, text: 'a' },
        { type: 'removed', baseLine: 2, targetLine: null, text: 'b' },
        { type: 'unchanged', baseLine: 3, targetLine: 2, text: 'c' },
        { type: 'added', baseLine: null, targetLine: 3, text: 'd' },
      ]);
      expect(diff.stats).toEqual({
        baseLines: 3,
        targetLines: 3,
        added: 1,
        removed: 1,
        unchanged: 2,
        truncated: false,
      });
      const prompt = formatDiffForPrompt(diff);
      expect(prompt).toContain('  a');
      expect(prompt).toContain('- b');
      expect(prompt).toContain('+ d');

      const cut = formatDiffForPrompt(diff, 10);
      expect(cut).toContain('diff truncado');
    });

    it('trata textos vazios, normaliza CRLF e limita linhas/caracteres', () => {
      expect(computeLineDiff('', '').lines).toEqual([]);
      const normalized = computeLineDiff('a\r\nb\r\n', 'a\nb');
      expect(normalized.stats).toMatchObject({ added: 0, removed: 0, unchanged: 2 });

      const limited = computeLineDiff('a\nb\nc\nd\ne', 'a\nb\nc\nd\ne', { maxLines: 2 });
      expect(limited.lines).toHaveLength(2);
      expect(limited.stats.truncated).toBe(true);

      const huge = Array.from({ length: 2005 }, (_, index) => `linha ${index}`).join('\n');
      const hugeDiff = computeLineDiff(huge, 'linha 0');
      expect(hugeDiff.stats.baseLines).toBe(2000);
      expect(hugeDiff.stats.truncated).toBe(true);
    });

    it('usa fallback prefixo/sufixo quando o custo LCS é alto', () => {
      const base = Array.from({ length: 600 }, (_, index) => `linha ${index}`);
      const target = [...base];
      target[300] = 'linha alterada';
      const diff = computeLineDiff(base.join('\n'), target.join('\n'));
      expect(diff.stats).toMatchObject({
        baseLines: 600,
        targetLines: 600,
        added: 1,
        removed: 1,
        unchanged: 599,
      });
    });

    it('lê limites de env com clamp e constrói prompts/schema do resumo', () => {
      expect(getDiffLimits({ AI_DIFF_MAX_LINES: '10', AI_DIFF_MAX_CHARS: '50' } as NodeJS.ProcessEnv))
        .toEqual({ maxLines: 50, maxChars: 1000 });
      expect(getDiffLimits({} as NodeJS.ProcessEnv)).toEqual({
        maxLines: 400,
        maxChars: 12000,
      });
      expect(getDiffLimits({ AI_DIFF_MAX_LINES: 'x', AI_DIFF_MAX_CHARS: 'y' } as NodeJS.ProcessEnv))
        .toEqual({ maxLines: 400, maxChars: 12000 });
      expect(buildDiffSummarySystemPrompt()).toContain('ADDED|REMOVED|MODIFIED|IMPACT');
      const user = buildDiffSummaryUserPrompt({
        codigoDocumento: 'DOC-1',
        titulo: 'Título',
        fromVersion: 'R0',
        toVersion: 'R1',
        diffText: '+ x',
        stats: {
          baseLines: 1,
          targetLines: 1,
          added: 1,
          removed: 0,
          unchanged: 0,
          truncated: false,
        },
      });
      expect(user).toContain('DOC-1');
      expect(user).toContain('R0');
      expect(user).toContain('R1');
      expect(getDiffSummarySchema()).toMatchObject({ required: ['summary', 'changes'] });
    });

    it('interpreta o resumo de diferenças e rejeita respostas inválidas', () => {
      const parsed = parseDiffSummaryResponse(
        '```json\n' +
          JSON.stringify({
            summary: ' Resumo ',
            changes: [
              { type: 'added', description: 'Incluiu bomba' },
              { type: 'impacto', description: 'Afeta vazão' },
              { type: 'removed', description: 'Removeu nota' },
              { type: 'modified', description: 'Alterou pressão' },
              { type: 'ADDED', description: '' },
              { type: 'ADDED' },
              'inválido',
            ],
          }) +
          '\n```'
      );
      expect(parsed.summary).toBe('Resumo');
      expect(parsed.changes).toEqual([
        { type: 'ADDED', description: 'Incluiu bomba' },
        { type: 'MODIFIED', description: 'Afeta vazão' },
        { type: 'REMOVED', description: 'Removeu nota' },
        { type: 'MODIFIED', description: 'Alterou pressão' },
      ]);

      expect(() => parseDiffSummaryResponse('não json')).toThrow(AiInsightsInvalidResponseError);
      expect(() => parseDiffSummaryResponse('[]')).toThrow(AiInsightsInvalidResponseError);
      expect(() => parseDiffSummaryResponse(JSON.stringify({ summary: '', changes: [] }))).toThrow(
        AiInsightsInvalidResponseError
      );
      expect(() => parseDiffSummaryResponse(JSON.stringify({ summary: 'ok', changes: {} }))).toThrow(
        AiInsightsInvalidResponseError
      );
      const many = parseDiffSummaryResponse(
        JSON.stringify({
          summary: 'ok',
          changes: Array.from({ length: 30 }, (_, index) => ({
            type: 'ADDED',
            description: `mudança ${index}`,
          })),
        })
      );
      expect(many.changes).toHaveLength(20);
    });
  });

  describe('MDR inteligente', () => {
    it('calcula estatísticas, lê env e monta prompts/schema', () => {
      const stats = buildMdrStats([
        {
          codigoDocumento: 'A',
          titulo: 'A',
          disciplina: null,
          pacote: null,
          currentRevision: null,
          revisionStatus: null,
          workflowStatus: null,
          approvalPending: false,
        },
        {
          codigoDocumento: 'B',
          titulo: 'B',
          disciplina: 'Civil',
          pacote: 'P1',
          currentRevision: 'R0',
          revisionStatus: 'APROVADO',
          workflowStatus: 'APROVADO',
          approvalPending: false,
        },
        {
          codigoDocumento: 'C',
          titulo: 'C',
          disciplina: null,
          pacote: null,
          currentRevision: 'R1',
          revisionStatus: 'EM_REVISAO',
          workflowStatus: 'PENDENTE',
          approvalPending: true,
        },
        {
          codigoDocumento: 'D',
          titulo: 'D',
          disciplina: null,
          pacote: null,
          currentRevision: 'R0',
          revisionStatus: 'REJEITADO',
          workflowStatus: 'REPROVADO',
          approvalPending: false,
        },
        {
          codigoDocumento: 'E',
          titulo: 'E',
          disciplina: null,
          pacote: null,
          currentRevision: 'R0',
          revisionStatus: 'APROVADO',
          workflowStatus: 'REPROVADO',
          approvalPending: false,
        },
      ]);
      expect(stats).toEqual({
        totalDocuments: 5,
        withoutRevision: 1,
        approved: 2,
        pendingApproval: 1,
        rejected: 2,
      });

      expect(getMdrMaxDocuments({ AI_MDR_MAX_DOCUMENTS: '0' } as NodeJS.ProcessEnv)).toBe(1);
      expect(getMdrMaxDocuments({ AI_MDR_MAX_DOCUMENTS: '5000' } as NodeJS.ProcessEnv)).toBe(1000);
      expect(getMdrMaxDocuments({} as NodeJS.ProcessEnv)).toBe(300);

      expect(buildMdrSystemPrompt()).toContain('Master Document Register');
      const user = buildMdrUserPrompt(
        { codigo: 'CT-1', nome: 'Contrato' },
        [],
        { totalDocuments: 0, withoutRevision: 0, approved: 0, pendingApproval: 0, rejected: 0 }
      );
      expect(user).toContain('CT-1');
      expect(getMdrResponseSchema()).toMatchObject({ required: ['summary', 'issues', 'recommendations'] });
    });

    it('interpreta a análise do MDR descartando códigos desconhecidos', () => {
      const parsed = parseMdrResponse(
        JSON.stringify({
          summary: 'Análise',
          issues: [
            { severity: 'CRITICAL', codigoDocumento: 'DOC-1', type: 'LACUNA', message: 'Falta revisão' },
            { severity: 'MEDIA', codigoDocumento: 'DOC-2', type: '  ', message: 'Sem OCR' },
            { severity: 'ALTA', codigoDocumento: null, type: 'GERAL', message: 'Geral' },
            { severity: 'baixa', codigoDocumento: 'HALLUCINATED', type: 'X', message: 'Ignorar' },
            { severity: 'LOW', codigoDocumento: 'DOC-1', message: '' },
            'inválido',
          ],
          recommendations: ['Ação 1', '  ', 42, 'Ação 2'],
        }),
        new Set(['DOC-1', 'DOC-2'])
      );
      expect(parsed.summary).toBe('Análise');
      expect(parsed.ignoredIssues).toBe(1);
      expect(parsed.issues).toEqual([
        { severity: 'HIGH', codigoDocumento: 'DOC-1', type: 'LACUNA', message: 'Falta revisão' },
        { severity: 'MEDIUM', codigoDocumento: 'DOC-2', type: 'INCONSISTENCY', message: 'Sem OCR' },
        { severity: 'HIGH', codigoDocumento: null, type: 'GERAL', message: 'Geral' },
      ]);
      expect(parsed.recommendations).toEqual(['Ação 1', 'Ação 2']);

      expect(() => parseMdrResponse('{', new Set())).toThrow(AiInsightsInvalidResponseError);
      expect(() => parseMdrResponse(JSON.stringify({ summary: 'ok', issues: 'x' }), new Set())).toThrow(
        AiInsightsInvalidResponseError
      );
    });
  });

  describe('pré-flight de GRD', () => {
    const baseRevision = {
      id: 1,
      documentId: 10,
      codigoDocumento: 'DOC-1',
      versionLabel: 'R0',
      status: 'APROVADO',
      hasExtractedText: true,
      pendingApprovals: 0,
      existingTransmittals: [],
    };

    it('reproduz as travas determinísticas do gatekeeper', () => {
      const checks = runGrdPreflightChecks({
        revisionIds: [1, 1, 2, 99],
        revisions: [
          { ...baseRevision },
          {
            ...baseRevision,
            id: 2,
            status: 'EM_REVISAO',
            hasExtractedText: false,
            pendingApprovals: 1,
            existingTransmittals: [
              { id: 5, codigo: 'TR-0001', superseded: false },
              { id: 6, codigo: 'TR-0002', superseded: true },
            ],
          },
        ],
        recipientCount: 0,
        legacyDestinatario: null,
        acknowledgmentDueAt: new Date(Date.now() - 60_000).toISOString(),
        requestedSupersedesTransmittalId: 7,
        supersededTransmittal: { id: 7, codigo: 'TR-0007', alreadySuperseded: true },
      });
      const codes = checks.map((check) => check.code);
      expect(codes).toEqual(
        expect.arrayContaining([
          'DUPLICATE_REVISION',
          'REVISION_NOT_FOUND',
          'REVISION_NOT_APPROVED',
          'PENDING_APPROVAL',
          'NO_OCR_TEXT',
          'REVISION_ALREADY_EMITTED',
          'TRANSMITTAL_ALREADY_SUPERSEDED',
          'INVALID_DUE_AT',
          'NO_RECIPIENTS',
        ])
      );
      expect(checks.find((check) => check.code === 'PENDING_APPROVAL')?.severity).toBe('WARNING');
      expect(checks.find((check) => check.code === 'REVISION_NOT_APPROVED')?.severity).toBe('ERROR');
      expect(
        checks.find((check) => check.code === 'REVISION_ALREADY_EMITTED')?.message
      ).toContain('TR-0001');
      expect(
        checks.find((check) => check.code === 'REVISION_ALREADY_EMITTED')?.message
      ).not.toContain('TR-0002');
    });

    it('valida substituição de GRD, pares substituídos, prazo e destinatários', () => {
      const checks = runGrdPreflightChecks({
        revisionIds: [1, 2],
        revisions: [
          { ...baseRevision, existingTransmittals: [{ id: 5, codigo: 'TR-1', superseded: true }] },
          { ...baseRevision, id: 2, documentId: 11, codigoDocumento: 'DOC-2' },
        ],
        recipientCount: 1,
        legacyDestinatario: null,
        acknowledgmentDueAt: 'data-inválida',
        requestedSupersedesTransmittalId: 7,
        supersededTransmittal: null,
        supersededRevisions: [
          { revisionId: 1, supersededRevisionId: 1 },
          { revisionId: 1, supersededRevisionId: 2 },
          { revisionId: 2, supersededRevisionId: 3 },
          { revisionId: 99, supersededRevisionId: 4 },
        ],
        supersededRevisionRows: [
          { id: 3, documentId: 99 },
          { id: 4, documentId: 12 },
        ],
      });
      const codes = checks.map((check) => check.code);
      expect(codes).toEqual(
        expect.arrayContaining([
          'SUPERSEDED_TRANSMITTAL_NOT_FOUND',
          'SUPERSEDED_SELF',
          'SUPERSEDED_PAIR_INVALID',
          'SUPERSEDED_DOCUMENT_MISMATCH',
          'INVALID_DUE_AT',
        ])
      );
      expect(codes).not.toContain('NO_RECIPIENTS');
      expect(codes).not.toContain('REVISION_ALREADY_EMITTED');

      const unknown = runGrdPreflightChecks({
        revisionIds: [1],
        revisions: [{ ...baseRevision }],
        recipientCount: 0,
        legacyDestinatario: 'Fulano',
        acknowledgmentDueAt: new Date(Date.now() + 60_000).toISOString(),
        supersededRevisions: [{ revisionId: 1, supersededRevisionId: 77 }],
        supersededRevisionRows: [],
      });
      expect(unknown.map((check) => check.code)).toEqual(['SUPERSEDED_REVISION_NOT_FOUND']);
    });

    it('monta prompts/schema e interpreta o parecer do pré-flight', () => {
      expect(buildGrdPreflightSystemPrompt()).toContain('pré-flight');
      const user = buildGrdPreflightUserPrompt({
        revisionIds: [1],
        checks: [],
        revisions: [{ id: 1, codigoDocumento: 'DOC-1', versionLabel: 'R0', status: 'APROVADO' }],
      });
      expect(user).toContain('DOC-1');
      expect(getGrdPreflightSchema()).toMatchObject({ required: ['summary', 'recommendations'] });
      const parsed = parseGrdPreflightResponse(
        JSON.stringify({ summary: 'Parecer', recommendations: ['Ok', 3, 'Revisar'] })
      );
      expect(parsed).toEqual({ summary: 'Parecer', recommendations: ['Ok', 'Revisar'] });
      expect(() => parseGrdPreflightResponse(JSON.stringify({ summary: 'x', recommendations: 'y' }))).toThrow(
        AiInsightsInvalidResponseError
      );
      expect(() => parseGrdPreflightResponse('[]')).toThrow(AiInsightsInvalidResponseError);
    });
  });

  describe('consolidação de comentários', () => {
    it('monta prompts/schema e valida citações dos grupos', () => {
      expect(buildCommentConsolidationSystemPrompt()).toContain('approvalIds');
      const user = buildCommentConsolidationUserPrompt({
        codigoDocumento: 'DOC-1',
        titulo: 'Título',
        versionLabel: 'R1',
        sources: [
          {
            approvalId: 1,
            stage: 'VERIFICACAO',
            status: 'APROVADO_COM_COMENTARIOS',
            reviewerName: 'Ana',
            isClient: false,
            reviewedAt: '2026-12-22T10:00:00.000Z',
            comments: 'Ajustar cota',
          },
        ],
      });
      expect(user).toContain('DOC-1');
      expect(user).toContain('Ajustar cota');
      expect(getCommentConsolidationSchema()).toMatchObject({ required: ['groups'] });

      const parsed = parseCommentConsolidationResponse(
        JSON.stringify({
          groups: [
            {
              theme: ' Cotas ',
              summary: ' Ajustar cotas ',
              actionItems: ['Revisar planta', 1],
              approvalIds: [1, 1, 2, 99, 'x'],
            },
            {
              theme: 'Sem citação válida',
              summary: 'Ignorar',
              actionItems: [],
              approvalIds: [77],
            },
            { theme: '', summary: 'Sem tema', approvalIds: [1] },
            { theme: 'Sem summary', summary: '', approvalIds: [1] },
            'inválido',
          ],
        }),
        new Set([1, 2])
      );
      expect(parsed.ignoredCitations).toBe(3);
      expect(parsed.groups).toEqual([
        {
          theme: 'Cotas',
          summary: 'Ajustar cotas',
          actionItems: ['Revisar planta'],
          approvalIds: [1, 2],
        },
      ]);
      expect(() => parseCommentConsolidationResponse('{}', new Set())).toThrow(
        AiInsightsInvalidResponseError
      );
      expect(() => parseCommentConsolidationResponse('x', new Set())).toThrow(
        AiInsightsInvalidResponseError
      );
    });
  });

  describe('copilot do portfólio', () => {
    it('valida intents/parâmetros contra o catálogo fechado', () => {
      expect(isCopilotIntent('portfolio.overview')).toBe(true);
      expect(isCopilotIntent('DROP TABLE')).toBe(false);
      expect(validateCopilotQuery('portfolio.overview', undefined)).toEqual({
        intent: 'portfolio.overview',
        params: {},
      });
      expect(
        validateCopilotQuery('approvals.pending', {
          stage: 'CLIENTE',
          contractId: '5',
          limit: '10',
        })
      ).toEqual({
        intent: 'approvals.pending',
        params: { stage: 'CLIENTE', contractId: 5, limit: 10 },
      });
      expect(validateCopilotQuery('grds.pending_ack', { overdueOnly: true })).toEqual({
        intent: 'grds.pending_ack',
        params: { overdueOnly: true },
      });
      expect(validateCopilotQuery('documents.status_summary', {})).toEqual({
        intent: 'documents.status_summary',
        params: {},
      });
      expect(() => validateCopilotQuery('sql.livre', {})).toThrow(AiCopilotUnsupportedQueryError);
      expect(() => validateCopilotQuery('approvals.pending', [])).toThrow(AiCopilotInvalidQueryError);
      expect(() => validateCopilotQuery('approvals.pending', { limit: 999 })).toThrow(
        AiCopilotInvalidQueryError
      );
      expect(() => validateCopilotQuery('approvals.pending', { sql: 'select 1' })).toThrow(
        AiCopilotInvalidQueryError
      );
    });

    it('monta prompts/schema e interpreta a classificação do modelo', () => {
      expect(buildCopilotSystemPrompt()).toContain('NUNCA escreve SQL');
      expect(buildCopilotUserPrompt('Qual a situação?')).toContain('Qual a situação?');
      expect(getCopilotQuerySchema()).toMatchObject({ required: ['intent', 'params'] });
      expect(parseCopilotQueryResponse(JSON.stringify({ intent: 'grds.pending_ack', params: {} })))
        .toEqual({ intent: 'grds.pending_ack', params: {} });
      expect(() => parseCopilotQueryResponse(JSON.stringify({ intent: 'unsupported', params: {} })))
        .toThrow(AiCopilotUnsupportedQueryError);
      expect(() => parseCopilotQueryResponse(JSON.stringify({ intent: 'x', params: {} })))
        .toThrow(AiCopilotUnsupportedQueryError);
      expect(() => parseCopilotQueryResponse('não json')).toThrow(AiInsightsInvalidResponseError);
    });

    it('gera respostas determinísticas em português para cada intent', () => {
      expect(
        buildCopilotAnswer('portfolio.overview', {
          contracts: 2,
          documents: 5,
          pendingApprovals: 1,
          pendingGrds: 3,
          overdueGrds: 1,
        })
      ).toContain('2 contrato(s)');
      expect(buildCopilotAnswer('approvals.pending', { total: 0, items: [] })).toContain(
        'Não há aprovações pendentes'
      );
      expect(
        buildCopilotAnswer('approvals.pending', {
          total: 2,
          items: [
            {
              approvalId: 1,
              stage: 'VERIFICACAO',
              contractId: 1,
              contractCodigo: 'CT-1',
              codigoDocumento: 'DOC-1',
              titulo: 'Doc',
              versionLabel: 'R0',
              dueAt: null,
              requestedAt: '2026-12-22T10:00:00.000Z',
            },
          ],
        })
      ).toContain('CT-1/DOC-1 R0');
      expect(buildCopilotAnswer('grds.pending_ack', { total: 0, items: [] })).toContain(
        'Não há GRDs aguardando ciência'
      );
      expect(
        buildCopilotAnswer('grds.pending_ack', {
          total: 1,
          items: [
            {
              recipientId: 1,
              nome: 'Cliente',
              email: null,
              status: 'PENDENTE',
              tokenExpiresAt: '2026-12-30T10:00:00.000Z',
              transmittalId: 1,
              transmittalCodigo: 'TR-0001',
              assunto: 'Emissão',
              contractId: 1,
              contractCodigo: 'CT-1',
            },
          ],
        })
      ).toContain('prazo 2026-12-30');
      expect(
        buildCopilotAnswer('documents.status_summary', {
          totalDocuments: 3,
          withoutRevision: 1,
          revisionsByStatus: { APROVADO: 2 },
        })
      ).toContain('APROVADO: 2');
      expect(
        buildCopilotAnswer('documents.status_summary', {
          totalDocuments: 0,
          withoutRevision: 0,
          revisionsByStatus: {},
        })
      ).toContain('nenhuma');
    });
  });
});
