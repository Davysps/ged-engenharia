import { Prisma } from '@prisma/client';
import { prisma } from '../../prisma';
import { AuditService } from '../audit/audit.service';
import { AiContractNotFoundError, AiService, type AiCompleteResult } from './ai.service';
import {
  AiCopilotForbiddenQueryError,
  AiInsightsError,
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
  getDiffSummarySchema,
  getGrdPreflightSchema,
  getMdrMaxDocuments,
  getMdrResponseSchema,
  parseCommentConsolidationResponse,
  parseCopilotQueryResponse,
  parseDiffSummaryResponse,
  parseGrdPreflightResponse,
  parseMdrResponse,
  runGrdPreflightChecks,
  type CopilotApprovalItem,
  type CopilotIntent,
  type CopilotPendingGrdItem,
  type GrdPreflightCheck,
  type GrdPreflightRevisionInput,
  type MdrDocumentSnapshot,
} from '../../lib/ai/insights';

const MAX_COMMENT_SOURCES = 50;
const MAX_COMMENT_CHARS = 4000;

function buildUsage(completion: AiCompleteResult) {
  return {
    usageLogId: completion.usageLogId,
    requestId: completion.requestId,
    provider: completion.provider,
    model: completion.model,
    promptTokens: completion.usage.promptTokens,
    completionTokens: completion.usage.completionTokens,
    totalTokens: completion.usage.totalTokens,
    costUsd: completion.costUsd,
  };
}

export interface GrdPreflightInput {
  revisionIds: number[];
  supersedesTransmittalId?: number | null | undefined;
  supersededRevisions?: Array<{ revisionId: number; supersededRevisionId: number }> | undefined;
  acknowledgmentDueAt?: string | null | undefined;
  destinatario?: string | null | undefined;
  destinatarios?: Array<{ nome: string }> | undefined;
}

export class AiInsightsService {
  /**
   * MDR inteligente: monta o snapshot determinístico do MDR do contrato
   * (documentos, revisão atual e último carimbo) e pede à IA um parecer de
   * inconsistências. Códigos fora do snapshot são descartados no parser.
   */
  static async analyzeMdr(contractId: number, userId: number) {
    const contract = await prisma.contract.findUnique({
      where: { id: contractId },
      select: { id: true, codigo: true, nome: true },
    });
    if (!contract) throw new AiContractNotFoundError();

    const maxDocuments = getMdrMaxDocuments();
    const [totalDocuments, documents] = await Promise.all([
      prisma.document.count({ where: { contractId } }),
      prisma.document.findMany({
        where: { contractId },
        orderBy: { codigoDocumento: 'asc' },
        take: maxDocuments,
        select: {
          codigoDocumento: true,
          titulo: true,
          contractDiscipline: { select: { nome: true } },
          workPackage: { select: { nome: true } },
          revisions: {
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            select: {
              versionLabel: true,
              status: true,
              approvalWorkflows: {
                orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }],
                select: { status: true },
              },
            },
          },
        },
      }),
    ]);

    if (documents.length === 0) {
      throw new AiInsightsError(
        'AI_MDR_NO_DOCUMENTS',
        'O contrato não possui documentos no MDR para analisar.',
        422
      );
    }

    const snapshots: MdrDocumentSnapshot[] = documents.map((doc) => {
      const revisions = doc.revisions;
      const current = revisions.length > 0 ? revisions[revisions.length - 1] : null;
      const approvals = current?.approvalWorkflows ?? [];
      const lastApproval = approvals.length > 0 ? approvals[approvals.length - 1] : null;
      const workflowStatus = current
        ? lastApproval?.status ?? current.status
        : null;
      const approvalPending = approvals.some((approval) => approval.status === 'PENDENTE');
      return {
        codigoDocumento: doc.codigoDocumento,
        titulo: doc.titulo,
        disciplina: doc.contractDiscipline?.nome ?? null,
        pacote: doc.workPackage?.nome ?? null,
        currentRevision: current?.versionLabel ?? null,
        revisionStatus: current?.status ?? null,
        workflowStatus,
        approvalPending,
      };
    });

    const stats = buildMdrStats(snapshots);
    const completion = await AiService.complete({
      contractId,
      userId,
      feature: 'mdr.analyze',
      system: buildMdrSystemPrompt(),
      messages: [
        {
          role: 'user',
          content: buildMdrUserPrompt(
            { codigo: contract.codigo, nome: contract.nome },
            snapshots,
            stats
          ),
        },
      ],
      temperature: 0.1,
      maxOutputTokens: 2048,
      responseMimeType: 'application/json',
      responseSchema: getMdrResponseSchema(),
      metadata: {
        documents: snapshots.length,
        totalDocuments,
        truncated: totalDocuments > snapshots.length,
      },
    });

    const knownCodes = new Set(snapshots.map((doc) => doc.codigoDocumento));
    const parsed = parseMdrResponse(completion.text, knownCodes);
    const usage = buildUsage(completion);

    await AuditService.log({
      userId,
      contractId,
      action: 'AI_MDR_ANALYZED',
      entity: 'Contract',
      entityId: contractId,
      details: {
        documentCount: snapshots.length,
        totalDocuments,
        issueCount: parsed.issues.length,
        ignoredIssues: parsed.ignoredIssues,
        provider: completion.provider,
        model: completion.model,
        usageLogId: completion.usageLogId,
      },
    });

    return {
      contractId,
      contract: { id: contract.id, codigo: contract.codigo, nome: contract.nome },
      stats,
      documentsAnalyzed: snapshots.length,
      totalDocuments,
      truncated: totalDocuments > snapshots.length,
      summary: parsed.summary,
      issues: parsed.issues,
      recommendations: parsed.recommendations,
      ignoredIssues: parsed.ignoredIssues,
      usage,
      provider: completion.provider,
      model: completion.model,
    };
  }

  /**
   * Resumo de diferenças entre duas revisões do mesmo documento: o diff é
   * determinístico e o modelo apenas resume as linhas efetivamente alteradas.
   */
  static async summarizeRevisionDiff(
    contractId: number,
    userId: number,
    input: { baseRevisionId: number; targetRevisionId: number }
  ) {
    if (input.baseRevisionId === input.targetRevisionId) {
      throw new AiInsightsError(
        'AI_DIFF_SAME_REVISION',
        'Informe duas revisões distintas para comparar.',
        422
      );
    }

    const revisions = await prisma.revision.findMany({
      where: {
        id: { in: [input.baseRevisionId, input.targetRevisionId] },
        document: { contractId },
      },
      select: {
        id: true,
        documentId: true,
        versionLabel: true,
        extractedText: true,
        document: { select: { codigoDocumento: true, titulo: true } },
      },
    });
    const base = revisions.find((revision) => revision.id === input.baseRevisionId);
    const target = revisions.find((revision) => revision.id === input.targetRevisionId);
    if (!base || !target) {
      throw new AiInsightsError(
        'AI_DIFF_REVISION_NOT_FOUND',
        'Revisão base ou destino não encontrada neste contrato.',
        404
      );
    }
    if (base.documentId !== target.documentId) {
      throw new AiInsightsError(
        'AI_DIFF_DIFFERENT_DOCUMENT',
        'As revisões comparadas devem pertencer ao mesmo documento.',
        422
      );
    }

    const baseText = base.extractedText?.trim() ?? '';
    const targetText = target.extractedText?.trim() ?? '';
    if (!baseText || !targetText) {
      throw new AiInsightsError(
        'AI_DIFF_NO_TEXT',
        'As duas revisões precisam possuir texto OCR extraído para o resumo de diferenças.',
        422
      );
    }

    const diff = computeLineDiff(baseText, targetText);
    const diffText = formatDiffForPrompt(diff);

    const completion = await AiService.complete({
      contractId,
      userId,
      feature: 'diff.summary',
      system: buildDiffSummarySystemPrompt(),
      messages: [
        {
          role: 'user',
          content: buildDiffSummaryUserPrompt({
            codigoDocumento: base.document.codigoDocumento,
            titulo: base.document.titulo,
            fromVersion: base.versionLabel,
            toVersion: target.versionLabel,
            diffText,
            stats: diff.stats,
          }),
        },
      ],
      temperature: 0.1,
      maxOutputTokens: 1536,
      responseMimeType: 'application/json',
      responseSchema: getDiffSummarySchema(),
      metadata: {
        documentId: base.documentId,
        baseRevisionId: base.id,
        targetRevisionId: target.id,
        added: diff.stats.added,
        removed: diff.stats.removed,
        unchanged: diff.stats.unchanged,
        truncated: diff.stats.truncated,
      },
    });

    const parsed = parseDiffSummaryResponse(completion.text);
    const usage = buildUsage(completion);

    await AuditService.log({
      userId,
      contractId,
      action: 'AI_DIFF_SUMMARIZED',
      entity: 'Revision',
      entityId: target.id,
      details: {
        documentId: base.documentId,
        baseRevisionId: base.id,
        targetRevisionId: target.id,
        added: diff.stats.added,
        removed: diff.stats.removed,
        changeCount: parsed.changes.length,
        provider: completion.provider,
        model: completion.model,
        usageLogId: completion.usageLogId,
      },
    });

    return {
      contractId,
      documentId: base.documentId,
      document: {
        id: base.documentId,
        codigoDocumento: base.document.codigoDocumento,
        titulo: base.document.titulo,
      },
      baseRevision: { id: base.id, versionLabel: base.versionLabel },
      targetRevision: { id: target.id, versionLabel: target.versionLabel },
      stats: diff.stats,
      lines: diff.lines,
      summary: parsed.summary,
      changes: parsed.changes,
      usage,
      provider: completion.provider,
      model: completion.model,
    };
  }

  /**
   * Pré-flight de GRD: reproduz as travas determinísticas do gatekeeper de
   * emissão e usa a IA apenas para parecer/recomendações. `ready` é sempre
   * calculado no servidor a partir dos checks, nunca da resposta do modelo.
   */
  static async preflightGrd(contractId: number, userId: number, input: GrdPreflightInput) {
    const revisionRows = await prisma.revision.findMany({
      where: { id: { in: input.revisionIds }, document: { contractId } },
      select: {
        id: true,
        documentId: true,
        versionLabel: true,
        status: true,
        extractedText: true,
        document: { select: { codigoDocumento: true } },
        approvalWorkflows: {
          where: { status: 'PENDENTE' },
          select: { id: true },
        },
        transmittalItems: {
          select: {
            transmittal: {
              select: {
                id: true,
                codigo: true,
                _count: { select: { supersededByTransmittals: true } },
              },
            },
          },
        },
      },
    });

    const revisions: GrdPreflightRevisionInput[] = revisionRows.map((revision) => {
      const seenTransmittals = new Set<number>();
      const existingTransmittals: GrdPreflightRevisionInput['existingTransmittals'] = [];
      for (const item of revision.transmittalItems) {
        const transmittal = item.transmittal;
        if (seenTransmittals.has(transmittal.id)) continue;
        seenTransmittals.add(transmittal.id);
        existingTransmittals.push({
          id: transmittal.id,
          codigo: transmittal.codigo,
          superseded: transmittal._count.supersededByTransmittals > 0,
        });
      }
      return {
        id: revision.id,
        documentId: revision.documentId,
        codigoDocumento: revision.document.codigoDocumento,
        versionLabel: revision.versionLabel,
        status: revision.status,
        hasExtractedText: Boolean(revision.extractedText?.trim()),
        pendingApprovals: revision.approvalWorkflows.length,
        existingTransmittals,
      };
    });

    let supersededTransmittal:
      | { id: number; codigo: string; alreadySuperseded: boolean }
      | null = null;
    if (input.supersedesTransmittalId != null) {
      const candidate = await prisma.transmittal.findFirst({
        where: { id: input.supersedesTransmittalId, contractId },
        select: {
          id: true,
          codigo: true,
          _count: { select: { supersededByTransmittals: true } },
        },
      });
      if (candidate) {
        supersededTransmittal = {
          id: candidate.id,
          codigo: candidate.codigo,
          alreadySuperseded: candidate._count.supersededByTransmittals > 0,
        };
      }
    }

    let supersededRevisionRows: Array<{ id: number; documentId: number }> | undefined;
    if (input.supersededRevisions && input.supersededRevisions.length > 0) {
      const supersededIds = Array.from(
        new Set(input.supersededRevisions.map((pair) => pair.supersededRevisionId))
      );
      const rows = await prisma.revision.findMany({
        where: { id: { in: supersededIds }, document: { contractId } },
        select: { id: true, documentId: true },
      });
      supersededRevisionRows = rows.map((row) => ({ id: row.id, documentId: row.documentId }));
    }

    const recipientCount =
      input.destinatarios && input.destinatarios.length > 0
        ? input.destinatarios.length
        : input.destinatario?.trim()
          ? 1
          : 0;

    const checks = runGrdPreflightChecks({
      revisionIds: input.revisionIds,
      revisions,
      requestedSupersedesTransmittalId: input.supersedesTransmittalId ?? null,
      supersededTransmittal,
      supersededRevisions: input.supersededRevisions,
      supersededRevisionRows,
      acknowledgmentDueAt: input.acknowledgmentDueAt ?? null,
      recipientCount,
      legacyDestinatario: input.destinatario ?? null,
    });

    const errorCount = checks.filter((check) => check.severity === 'ERROR').length;
    const warningCount = checks.filter((check) => check.severity === 'WARNING').length;
    const ready = errorCount === 0;

    const completion = await AiService.complete({
      contractId,
      userId,
      feature: 'grd.preflight',
      system: buildGrdPreflightSystemPrompt(),
      messages: [
        {
          role: 'user',
          content: buildGrdPreflightUserPrompt({
            revisionIds: input.revisionIds,
            checks,
            revisions: revisions.map((revision) => ({
              id: revision.id,
              codigoDocumento: revision.codigoDocumento,
              versionLabel: revision.versionLabel,
              status: revision.status,
            })),
          }),
        },
      ],
      temperature: 0.1,
      maxOutputTokens: 1024,
      responseMimeType: 'application/json',
      responseSchema: getGrdPreflightSchema(),
      metadata: {
        revisionIds: input.revisionIds,
        ready,
        errorCount,
        warningCount,
      },
    });

    const parsed = parseGrdPreflightResponse(completion.text);
    const usage = buildUsage(completion);

    await AuditService.log({
      userId,
      contractId,
      action: 'AI_GRD_PREFLIGHT',
      entity: 'Contract',
      entityId: contractId,
      details: {
        revisionIds: input.revisionIds,
        ready,
        errorCount,
        warningCount,
        provider: completion.provider,
        model: completion.model,
        usageLogId: completion.usageLogId,
      },
    });

    return {
      contractId,
      ready,
      checks,
      errorCount,
      warningCount,
      summary: parsed.summary,
      recommendations: parsed.recommendations,
      revisions: revisions.map((revision) => ({
        id: revision.id,
        documentId: revision.documentId,
        codigoDocumento: revision.codigoDocumento,
        versionLabel: revision.versionLabel,
        status: revision.status,
      })),
      usage,
      provider: completion.provider,
      model: completion.model,
    };
  }

  /**
   * Consolidação de comentários de aprovação de uma revisão em temas e ações.
   * Só comentários reais da revisão no contrato atual são enviados; grupos sem
   * citação válida de `approvalId` são descartados.
   */
  static async consolidateComments(contractId: number, userId: number, revisionId: number) {
    const revision = await prisma.revision.findFirst({
      where: { id: revisionId, document: { contractId } },
      select: {
        id: true,
        documentId: true,
        versionLabel: true,
        document: { select: { codigoDocumento: true, titulo: true } },
        approvalWorkflows: {
          where: { comments: { not: null } },
          orderBy: [{ reviewedAt: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            stage: true,
            status: true,
            isClient: true,
            comments: true,
            reviewedAt: true,
            reviewer: { select: { nome: true } },
          },
        },
      },
    });
    if (!revision) {
      throw new AiInsightsError(
        'AI_COMMENTS_REVISION_NOT_FOUND',
        'Revisão não encontrada neste contrato.',
        404
      );
    }

    const allSources = revision.approvalWorkflows
      .map((approval) => ({
        approvalId: approval.id,
        stage: approval.stage,
        status: approval.status,
        reviewerName: approval.reviewer?.nome ?? null,
        isClient: approval.isClient,
        reviewedAt: approval.reviewedAt ? approval.reviewedAt.toISOString() : null,
        comments: (approval.comments ?? '').trim(),
      }))
      .filter((source) => source.comments.length > 0);

    if (allSources.length === 0) {
      throw new AiInsightsError(
        'AI_COMMENTS_NO_COMMENTS',
        'A revisão não possui comentários de aprovação para consolidar.',
        422
      );
    }

    const truncatedSources = allSources.length > MAX_COMMENT_SOURCES;
    const sources = allSources.slice(0, MAX_COMMENT_SOURCES).map((source) => ({
      ...source,
      comments: source.comments.slice(0, MAX_COMMENT_CHARS),
    }));
    const knownApprovalIds = new Set(sources.map((source) => source.approvalId));

    const completion = await AiService.complete({
      contractId,
      userId,
      feature: 'comments.consolidate',
      system: buildCommentConsolidationSystemPrompt(),
      messages: [
        {
          role: 'user',
          content: buildCommentConsolidationUserPrompt({
            codigoDocumento: revision.document.codigoDocumento,
            titulo: revision.document.titulo,
            versionLabel: revision.versionLabel,
            sources,
          }),
        },
      ],
      temperature: 0.1,
      maxOutputTokens: 1536,
      responseMimeType: 'application/json',
      responseSchema: getCommentConsolidationSchema(),
      metadata: {
        documentId: revision.documentId,
        revisionId: revision.id,
        sourceCount: sources.length,
        truncatedSources,
      },
    });

    const parsed = parseCommentConsolidationResponse(completion.text, knownApprovalIds);
    const usage = buildUsage(completion);

    await AuditService.log({
      userId,
      contractId,
      action: 'AI_COMMENTS_CONSOLIDATED',
      entity: 'Revision',
      entityId: revision.id,
      details: {
        documentId: revision.documentId,
        sourceCount: sources.length,
        groupCount: parsed.groups.length,
        ignoredCitations: parsed.ignoredCitations,
        provider: completion.provider,
        model: completion.model,
        usageLogId: completion.usageLogId,
      },
    });

    return {
      contractId,
      revisionId: revision.id,
      documentId: revision.documentId,
      document: {
        id: revision.documentId,
        codigoDocumento: revision.document.codigoDocumento,
        titulo: revision.document.titulo,
      },
      versionLabel: revision.versionLabel,
      sources,
      totalSources: allSources.length,
      truncatedSources,
      groups: parsed.groups,
      ignoredCitations: parsed.ignoredCitations,
      usage,
      provider: completion.provider,
      model: completion.model,
    };
  }

  /**
   * Copilot do portfólio: o modelo apenas classifica a pergunta em uma intent
   * do catálogo fechado; os dados são consultados no servidor com filtros
   * explícitos nos contratos acessíveis ao usuário dentro da organização.
   */
  static async copilot(contractId: number, userId: number, input: { question: string }) {
    const context = await AiService.getContractContext(contractId);
    if (!context) throw new AiContractNotFoundError();

    const membershipRows = await prisma.$queryRaw<Array<{ contractId: number }>>(Prisma.sql`
      SELECT cm."contractId" AS "contractId"
      FROM "ContractMembership" cm
      JOIN "Contract" ct ON ct."id" = cm."contractId"
      JOIN "Client" c ON c."id" = ct."clientId"
      WHERE cm."userId" = ${userId}
        AND c."organizationId" = ${context.organizationId}
      ORDER BY cm."contractId" ASC
    `);
    const accessibleIds = Array.from(
      new Set(membershipRows.map((row) => Number(row.contractId)))
    ).filter((id) => Number.isInteger(id) && id > 0);
    if (accessibleIds.length === 0 || !accessibleIds.includes(contractId)) {
      throw new AiCopilotForbiddenQueryError();
    }

    const completion = await AiService.complete({
      contractId,
      userId,
      feature: 'copilot.classify',
      system: buildCopilotSystemPrompt(),
      messages: [{ role: 'user', content: buildCopilotUserPrompt(input.question) }],
      temperature: 0,
      maxOutputTokens: 512,
      responseMimeType: 'application/json',
      responseSchema: getCopilotQuerySchema(),
      metadata: {
        questionLength: input.question.length,
        organizationId: context.organizationId,
      },
    });

    const query = parseCopilotQueryResponse(completion.text);
    const params = query.params as {
      stage?: 'VERIFICACAO' | 'APROVACAO' | 'CLIENTE';
      contractId?: number;
      limit?: number;
      overdueOnly?: boolean;
    };
    if (params.contractId !== undefined && !accessibleIds.includes(params.contractId)) {
      throw new AiCopilotForbiddenQueryError();
    }

    const scopedContractIds =
      params.contractId !== undefined ? [params.contractId] : accessibleIds;
    const now = new Date();
    let data: unknown;

    if (query.intent === 'portfolio.overview') {
      const [documentsRows, pendingApprovals, pendingGrds, overdueGrds] = await Promise.all([
        prisma.$queryRaw<Array<{ count: number }>>(Prisma.sql`
          SELECT COUNT(*)::int AS "count"
          FROM "Document"
          WHERE "contractId" IN (${Prisma.join(accessibleIds)})
        `),
        prisma.approvalWorkflow.count({
          where: {
            status: 'PENDENTE',
            revision: { document: { contractId: { in: accessibleIds } } },
          },
        }),
        prisma.transmittalRecipient.count({
          where: {
            status: 'PENDENTE',
            transmittal: { contractId: { in: accessibleIds } },
          },
        }),
        prisma.transmittalRecipient.count({
          where: {
            status: 'PENDENTE',
            tokenExpiresAt: { lt: now },
            transmittal: { contractId: { in: accessibleIds } },
          },
        }),
      ]);
      data = {
        contracts: accessibleIds.length,
        documents: Number(documentsRows[0]?.count ?? 0),
        pendingApprovals,
        pendingGrds,
        overdueGrds,
      };
    } else if (query.intent === 'approvals.pending') {
      const limit = Math.min(Math.max(params.limit ?? 10, 1), 50);
      const where: Prisma.ApprovalWorkflowWhereInput = {
        status: 'PENDENTE',
        revision: { document: { contractId: { in: scopedContractIds } } },
      };
      if (params.stage) where.stage = params.stage;
      const [total, rows] = await Promise.all([
        prisma.approvalWorkflow.count({ where }),
        prisma.approvalWorkflow.findMany({
          where,
          orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }],
          take: limit,
          select: {
            id: true,
            stage: true,
            dueAt: true,
            requestedAt: true,
            revision: {
              select: {
                versionLabel: true,
                document: {
                  select: {
                    codigoDocumento: true,
                    titulo: true,
                    contractId: true,
                    contract: { select: { codigo: true } },
                  },
                },
              },
            },
          },
        }),
      ]);
      const items: CopilotApprovalItem[] = rows.map((row) => ({
        approvalId: row.id,
        stage: row.stage,
        contractId: row.revision.document.contractId,
        contractCodigo: row.revision.document.contract.codigo,
        codigoDocumento: row.revision.document.codigoDocumento,
        titulo: row.revision.document.titulo,
        versionLabel: row.revision.versionLabel,
        dueAt: row.dueAt ? row.dueAt.toISOString() : null,
        requestedAt: row.requestedAt.toISOString(),
      }));
      data = { total, items };
    } else if (query.intent === 'grds.pending_ack') {
      const limit = Math.min(Math.max(params.limit ?? 10, 1), 50);
      const where: Prisma.TransmittalRecipientWhereInput = {
        status: 'PENDENTE',
        transmittal: { contractId: { in: scopedContractIds } },
      };
      if (params.overdueOnly) where.tokenExpiresAt = { lt: now };
      const [total, rows] = await Promise.all([
        prisma.transmittalRecipient.count({ where }),
        prisma.transmittalRecipient.findMany({
          where,
          orderBy: [{ tokenExpiresAt: 'asc' }, { id: 'asc' }],
          take: limit,
          select: {
            id: true,
            nome: true,
            email: true,
            status: true,
            tokenExpiresAt: true,
            transmittal: {
              select: {
                id: true,
                codigo: true,
                assunto: true,
                contractId: true,
                contract: { select: { codigo: true } },
              },
            },
          },
        }),
      ]);
      const items: CopilotPendingGrdItem[] = rows.map((row) => ({
        recipientId: row.id,
        nome: row.nome,
        email: row.email,
        status: row.status,
        tokenExpiresAt: row.tokenExpiresAt ? row.tokenExpiresAt.toISOString() : null,
        transmittalId: row.transmittal.id,
        transmittalCodigo: row.transmittal.codigo,
        assunto: row.transmittal.assunto,
        contractId: row.transmittal.contractId,
        contractCodigo: row.transmittal.contract.codigo,
      }));
      data = { total, items };
    } else {
      const [documentsRows, withoutRevisionRows, statusGroups] = await Promise.all([
        prisma.$queryRaw<Array<{ count: number }>>(Prisma.sql`
          SELECT COUNT(*)::int AS "count"
          FROM "Document"
          WHERE "contractId" IN (${Prisma.join(scopedContractIds)})
        `),
        prisma.$queryRaw<Array<{ count: number }>>(Prisma.sql`
          SELECT COUNT(*)::int AS "count"
          FROM "Document" d
          WHERE d."contractId" IN (${Prisma.join(scopedContractIds)})
            AND NOT EXISTS (
              SELECT 1 FROM "Revision" r WHERE r."documentId" = d."id"
            )
        `),
        prisma.revision.groupBy({
          by: ['status'],
          where: { document: { contractId: { in: scopedContractIds } } },
          _count: { _all: true },
        }),
      ]);
      const revisionsByStatus: Record<string, number> = {};
      for (const group of statusGroups) {
        revisionsByStatus[group.status] = group._count._all ?? 0;
      }
      data = {
        totalDocuments: Number(documentsRows[0]?.count ?? 0),
        withoutRevision: Number(withoutRevisionRows[0]?.count ?? 0),
        revisionsByStatus,
      };
    }

    const answer = buildCopilotAnswer(query.intent as CopilotIntent, data);
    const usage = buildUsage(completion);

    await AuditService.log({
      userId,
      contractId,
      action: 'AI_COPILOT_QUERIED',
      entity: 'Contract',
      entityId: contractId,
      details: {
        intent: query.intent,
        params,
        accessibleContracts: accessibleIds.length,
        scopedContracts: scopedContractIds.length,
        provider: completion.provider,
        model: completion.model,
        usageLogId: completion.usageLogId,
      },
    });

    return {
      question: input.question,
      query: { intent: query.intent, params },
      answer,
      data,
      usage,
      provider: completion.provider,
      model: completion.model,
    };
  }
}

export type { GrdPreflightCheck };
