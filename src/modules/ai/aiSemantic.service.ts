import { Prisma } from '@prisma/client';
import { prisma } from '../../prisma';
import { AuditService } from '../audit/audit.service';
import { AiContractNotFoundError, AiService } from './ai.service';
import {
  AiRagInvalidResponseError,
  AiSemanticError,
  buildRagSystemPrompt,
  buildRagUserPrompt,
  getEmbeddingBatchSize,
  getRagResponseSchema,
  makeSnippet,
  parseRagResponse,
  splitTextIntoChunks,
  toVectorLiteral,
} from '../../lib/ai/semantic';

export class AiSemanticRevisionNotFoundError extends AiSemanticError {
  constructor(message = 'Revisão não encontrada neste contrato.') {
    super('AI_SEMANTIC_REVISION_NOT_FOUND', message, 404);
    this.name = 'AiSemanticRevisionNotFoundError';
  }
}

export class AiSemanticNoTextError extends AiSemanticError {
  constructor(
    message = 'A revisão não possui texto extraído (OCR) suficiente para indexação semântica.'
  ) {
    super('AI_SEMANTIC_NO_TEXT', message, 422);
    this.name = 'AiSemanticNoTextError';
  }
}

export interface IndexAiRevisionResult {
  revisionId: number;
  documentId: number;
  chunks: number;
  batches: number;
  provider: string;
  model: string;
  usage: {
    usageLogIds: number[];
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    costUsd: number;
  };
}

export interface SemanticSearchInput {
  query: string;
  limit?: number | undefined;
  documentId?: number | undefined;
  revisionId?: number | undefined;
  minSimilarity?: number | undefined;
}

export interface AskAiInput {
  question: string;
  limit?: number | undefined;
  documentId?: number | undefined;
  revisionId?: number | undefined;
  minSimilarity?: number | undefined;
}

interface SemanticSearchRow {
  chunkId: number;
  documentId: number;
  revisionId: number;
  chunkIndex: number;
  content: string;
  charStart: number;
  charEnd: number;
  similarity: number | string;
  codigoDocumento: string;
  titulo: string;
  versionLabel: string;
}

export interface SemanticSearchHit {
  chunkId: number;
  documentId: number;
  revisionId: number;
  chunkIndex: number;
  content: string;
  snippet: string;
  charStart: number;
  charEnd: number;
  similarity: number;
  document: {
    id: number;
    codigoDocumento: string;
    titulo: string;
  };
  revision: {
    id: number;
    versionLabel: string;
  };
}

interface RetrievalUsage {
  usageLogId: number | null;
  requestId: string;
  costUsd: number;
  provider: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

interface RetrievalResult {
  hits: SemanticSearchHit[];
  usage: RetrievalUsage;
}

function roundSimilarity(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 1_000_000) / 1_000_000;
}

function roundCost(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function clampLimit(value: number | undefined, fallback: number, max: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(Math.max(Math.floor(value), 1), max);
}

function clampMinSimilarity(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return 0;
  return Math.min(Math.max(value, 0), 1);
}

function mapRowToHit(row: SemanticSearchRow): SemanticSearchHit {
  return {
    chunkId: Number(row.chunkId),
    documentId: Number(row.documentId),
    revisionId: Number(row.revisionId),
    chunkIndex: Number(row.chunkIndex),
    content: row.content,
    snippet: makeSnippet(row.content),
    charStart: Number(row.charStart),
    charEnd: Number(row.charEnd),
    similarity: roundSimilarity(Number(row.similarity)),
    document: {
      id: Number(row.documentId),
      codigoDocumento: row.codigoDocumento,
      titulo: row.titulo,
    },
    revision: {
      id: Number(row.revisionId),
      versionLabel: row.versionLabel,
    },
  };
}

export class AiSemanticService {
  /**
   * Gera chunks + embeddings do texto OCR de uma revisão e substitui o índice
   * anterior da revisão de forma atômica. Os embeddings são calculados antes
   * da transação, então uma falha do provedor não apaga o índice existente.
   */
  static async indexRevision(
    contractId: number,
    revisionId: number,
    userId: number
  ): Promise<IndexAiRevisionResult> {
    const revision = await prisma.revision.findFirst({
      where: { id: revisionId, document: { contractId } },
      select: {
        id: true,
        documentId: true,
        versionLabel: true,
        extractedText: true,
      },
    });
    if (!revision) throw new AiSemanticRevisionNotFoundError();

    const text = revision.extractedText?.trim();
    if (!text) throw new AiSemanticNoTextError();

    const context = await AiService.getContractContext(contractId);
    if (!context) throw new AiContractNotFoundError();

    const chunks = splitTextIntoChunks(revision.extractedText ?? '');
    if (chunks.length === 0) throw new AiSemanticNoTextError();

    const batchSize = getEmbeddingBatchSize();
    const vectors: number[][] = [];
    const usageLogIds: number[] = [];
    let promptTokens = 0;
    let completionTokens = 0;
    let totalTokens = 0;
    let costUsd = 0;
    let provider = '';
    let model = '';
    let batches = 0;

    for (let offset = 0; offset < chunks.length; offset += batchSize) {
      const batch = chunks.slice(offset, offset + batchSize);
      const result = await AiService.embed({
        contractId,
        userId,
        feature: 'semantic.index',
        texts: batch.map((chunk) => chunk.content),
        metadata: {
          documentId: revision.documentId,
          revisionId: revision.id,
          batch: batches,
          batchChunks: batch.length,
          totalChunks: chunks.length,
        },
      });
      if (result.embeddings.length !== batch.length) {
        throw new AiRagInvalidResponseError(
          'Quantidade de embeddings diferente da quantidade de chunks.'
        );
      }
      for (const embedding of result.embeddings) vectors.push(embedding);
      if (result.usageLogId !== null) usageLogIds.push(result.usageLogId);
      promptTokens += result.usage.promptTokens;
      completionTokens += result.usage.completionTokens;
      totalTokens += result.usage.totalTokens;
      costUsd += result.costUsd;
      provider = result.provider;
      model = result.model;
      batches += 1;
    }

    const vectorLiterals = vectors.map((vector) => toVectorLiteral(vector));

    await prisma.$transaction(async (tx) => {
      await tx.documentChunk.deleteMany({
        where: { revisionId: revision.id, contractId },
      });
      for (let index = 0; index < chunks.length; index += 1) {
        const chunk = chunks[index]!;
        const vectorLiteral = vectorLiterals[index]!;
        await tx.$executeRaw`
          INSERT INTO "DocumentChunk"
            ("organizationId", "contractId", "documentId", "revisionId", "chunkIndex",
             "content", "charStart", "charEnd", "embedding")
          VALUES
            (${context.organizationId}, ${contractId}, ${revision.documentId}, ${revision.id},
             ${chunk.chunkIndex}, ${chunk.content}, ${chunk.charStart}, ${chunk.charEnd},
             ${vectorLiteral}::vector)
        `;
      }
    });

    const totalCostUsd = roundCost(costUsd);

    await AuditService.log({
      userId,
      contractId,
      action: 'AI_SEMANTIC_INDEXED',
      entity: 'Revision',
      entityId: revision.id,
      details: {
        documentId: revision.documentId,
        versionLabel: revision.versionLabel,
        chunks: chunks.length,
        batches,
        provider,
        model,
        usageLogIds,
        costUsd: totalCostUsd,
      },
    });

    return {
      revisionId: revision.id,
      documentId: revision.documentId,
      chunks: chunks.length,
      batches,
      provider,
      model,
      usage: {
        usageLogIds,
        promptTokens,
        completionTokens,
        totalTokens,
        costUsd: totalCostUsd,
      },
    };
  }

  private static async retrieve(
    contractId: number,
    userId: number,
    input: {
      query: string;
      limit: number;
      documentId?: number | undefined;
      revisionId?: number | undefined;
      minSimilarity: number;
      feature: string;
    }
  ): Promise<RetrievalResult> {
    const embeddingResult = await AiService.embed({
      contractId,
      userId,
      feature: input.feature,
      texts: [input.query],
      metadata: {
        limit: input.limit,
        minSimilarity: input.minSimilarity,
        ...(input.documentId !== undefined ? { documentId: input.documentId } : {}),
        ...(input.revisionId !== undefined ? { revisionId: input.revisionId } : {}),
      },
    });

    const embedding = embeddingResult.embeddings[0];
    if (!embedding) {
      throw new AiRagInvalidResponseError('Provedor não retornou embedding para a consulta.');
    }
    const vectorLiteral = toVectorLiteral(embedding);

    const filters: Prisma.Sql[] = [
      Prisma.sql`c."contractId" = ${contractId}`,
      Prisma.sql`c."embedding" IS NOT NULL`,
    ];
    if (input.documentId !== undefined) {
      filters.push(Prisma.sql`c."documentId" = ${input.documentId}`);
    }
    if (input.revisionId !== undefined) {
      filters.push(Prisma.sql`c."revisionId" = ${input.revisionId}`);
    }
    if (input.minSimilarity > 0) {
      filters.push(
        Prisma.sql`(1 - (c."embedding" <=> ${vectorLiteral}::vector)) >= ${input.minSimilarity}`
      );
    }

    const rows = await prisma.$queryRaw<SemanticSearchRow[]>(Prisma.sql`
      SELECT
        c."id" AS "chunkId",
        c."documentId" AS "documentId",
        c."revisionId" AS "revisionId",
        c."chunkIndex" AS "chunkIndex",
        c."content" AS "content",
        c."charStart" AS "charStart",
        c."charEnd" AS "charEnd",
        (1 - (c."embedding" <=> ${vectorLiteral}::vector)) AS "similarity",
        d."codigo_documento" AS "codigoDocumento",
        d."titulo" AS "titulo",
        r."versionLabel" AS "versionLabel"
      FROM "DocumentChunk" c
      JOIN "Document" d ON d."id" = c."documentId"
      JOIN "Revision" r ON r."id" = c."revisionId"
      WHERE ${Prisma.join(filters, ' AND ')}
      ORDER BY
        c."embedding" <=> ${vectorLiteral}::vector ASC,
        c."documentId" ASC,
        c."chunkIndex" ASC,
        c."id" ASC
      LIMIT ${input.limit}
    `);

    return {
      hits: rows.map(mapRowToHit),
      usage: {
        usageLogId: embeddingResult.usageLogId,
        requestId: embeddingResult.requestId,
        costUsd: embeddingResult.costUsd,
        provider: embeddingResult.provider,
        model: embeddingResult.model,
        promptTokens: embeddingResult.usage.promptTokens,
        completionTokens: embeddingResult.usage.completionTokens,
        totalTokens: embeddingResult.usage.totalTokens,
      },
    };
  }

  static async search(contractId: number, userId: number, input: SemanticSearchInput) {
    const limit = clampLimit(input.limit, 8, 20);
    const minSimilarity = clampMinSimilarity(input.minSimilarity);
    const retrieval = await AiSemanticService.retrieve(contractId, userId, {
      query: input.query,
      limit,
      minSimilarity,
      feature: 'semantic.search',
      ...(input.documentId !== undefined ? { documentId: input.documentId } : {}),
      ...(input.revisionId !== undefined ? { revisionId: input.revisionId } : {}),
    });

    return {
      query: input.query,
      limit,
      minSimilarity,
      total: retrieval.hits.length,
      results: retrieval.hits,
      usage: {
        usageLogId: retrieval.usage.usageLogId,
        requestId: retrieval.usage.requestId,
        costUsd: retrieval.usage.costUsd,
        provider: retrieval.usage.provider,
        model: retrieval.usage.model,
        promptTokens: retrieval.usage.promptTokens,
        totalTokens: retrieval.usage.totalTokens,
      },
    };
  }

  /**
   * Assistente RAG: recupera os chunks mais similares no contrato atual e
   * responde com citações validadas contra as fontes enviadas ao modelo.
   */
  static async ask(contractId: number, userId: number, input: AskAiInput) {
    const limit = clampLimit(input.limit, 5, 10);
    const minSimilarity = clampMinSimilarity(input.minSimilarity);
    const retrieval = await AiSemanticService.retrieve(contractId, userId, {
      query: input.question,
      limit,
      minSimilarity,
      feature: 'rag.retrieve',
      ...(input.documentId !== undefined ? { documentId: input.documentId } : {}),
      ...(input.revisionId !== undefined ? { revisionId: input.revisionId } : {}),
    });

    if (retrieval.hits.length === 0) {
      const answer = 'Não encontrei essa informação nos documentos disponíveis.';
      await AuditService.log({
        userId,
        contractId,
        action: 'AI_RAG_ANSWERED',
        entity: 'Contract',
        entityId: contractId,
        details: {
          questionLength: input.question.length,
          sourceCount: 0,
          citationCount: 0,
          provider: retrieval.usage.provider,
          model: retrieval.usage.model,
          usageLogId: retrieval.usage.usageLogId,
          noSources: true,
        },
      });
      return {
        answer,
        citations: [],
        usage: {
          retrieval: retrieval.usage,
          answer: null,
          totalCostUsd: retrieval.usage.costUsd,
        },
        provider: retrieval.usage.provider,
        model: retrieval.usage.model,
      };
    }

    const sources = retrieval.hits.map((hit, index) => ({
      index: index + 1,
      hit,
    }));

    const completion = await AiService.complete({
      contractId,
      userId,
      feature: 'rag.answer',
      system: buildRagSystemPrompt(),
      messages: [
        {
          role: 'user',
          content: buildRagUserPrompt(
            input.question,
            sources.map((source) => ({
              index: source.index,
              codigoDocumento: source.hit.document.codigoDocumento,
              titulo: source.hit.document.titulo,
              versionLabel: source.hit.revision.versionLabel,
              content: source.hit.content,
            }))
          ),
        },
      ],
      temperature: 0.1,
      maxOutputTokens: 1024,
      responseMimeType: 'application/json',
      responseSchema: getRagResponseSchema(),
      metadata: {
        questionLength: input.question.length,
        sourceCount: sources.length,
        sourceChunkIds: sources.map((source) => source.hit.chunkId),
        ...(input.documentId !== undefined ? { documentId: input.documentId } : {}),
        ...(input.revisionId !== undefined ? { revisionId: input.revisionId } : {}),
      },
    });

    const parsed = parseRagResponse(completion.text, sources.length);
    const citations = parsed.citationIndices
      .map((index) => sources[index - 1])
      .filter((source): source is NonNullable<typeof source> => Boolean(source))
      .map((source) => ({
        index: source.index,
        chunkId: source.hit.chunkId,
        documentId: source.hit.documentId,
        revisionId: source.hit.revisionId,
        chunkIndex: source.hit.chunkIndex,
        charStart: source.hit.charStart,
        charEnd: source.hit.charEnd,
        similarity: source.hit.similarity,
        codigoDocumento: source.hit.document.codigoDocumento,
        titulo: source.hit.document.titulo,
        versionLabel: source.hit.revision.versionLabel,
        snippet: source.hit.snippet,
      }));

    const answerUsage = {
      usageLogId: completion.usageLogId,
      requestId: completion.requestId,
      costUsd: completion.costUsd,
      provider: completion.provider,
      model: completion.model,
      promptTokens: completion.usage.promptTokens,
      completionTokens: completion.usage.completionTokens,
      totalTokens: completion.usage.totalTokens,
    };
    const totalCostUsd = roundCost(retrieval.usage.costUsd + completion.costUsd);

    await AuditService.log({
      userId,
      contractId,
      action: 'AI_RAG_ANSWERED',
      entity: 'Contract',
      entityId: contractId,
      details: {
        questionLength: input.question.length,
        sourceCount: sources.length,
        citationCount: citations.length,
        provider: completion.provider,
        model: completion.model,
        usageLogId: completion.usageLogId,
      },
    });

    return {
      answer: parsed.answer,
      citations,
      usage: {
        retrieval: retrieval.usage,
        answer: answerUsage,
        totalCostUsd,
      },
      provider: completion.provider,
      model: completion.model,
    };
  }
}
