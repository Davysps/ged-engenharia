import { Prisma, type AiExtractionStatus } from '@prisma/client';
import { prisma } from '../../prisma';
import { AuditService } from '../audit/audit.service';
import {
  AiContractNotFoundError,
  AiService,
} from './ai.service';
import {
  buildExtractionSystemPrompt,
  buildExtractionUserPrompt,
  getExtractionResponseSchema,
  mapReviewedFieldsToDocument,
  mergeDocumentCarimboMetadata,
  mergeReviewedFields,
  parseExtractionResponse,
  type ExtractedField,
} from '../../lib/ai/extraction';

export class AiExtractionNotFoundError extends Error {
  code = 'AI_EXTRACTION_NOT_FOUND';
  constructor(message = 'Sugestão de extração não encontrada.') {
    super(message);
    this.name = 'AiExtractionNotFoundError';
  }
}

export class AiExtractionRevisionNotFoundError extends Error {
  code = 'AI_EXTRACTION_REVISION_NOT_FOUND';
  constructor(message = 'Revisão não encontrada neste contrato.') {
    super(message);
    this.name = 'AiExtractionRevisionNotFoundError';
  }
}

export class AiExtractionNoTextError extends Error {
  code = 'AI_EXTRACTION_NO_TEXT';
  constructor(
    message = 'A revisão não possui texto extraído (OCR) suficiente para a extração do carimbo.'
  ) {
    super(message);
    this.name = 'AiExtractionNoTextError';
  }
}

export class AiExtractionAlreadyReviewedError extends Error {
  code = 'AI_EXTRACTION_ALREADY_REVIEWED';
  constructor(message = 'Esta sugestão de extração já foi revisada.') {
    super(message);
    this.name = 'AiExtractionAlreadyReviewedError';
  }
}

export class AiExtractionCodeConflictError extends Error {
  code = 'AI_EXTRACTION_CODE_CONFLICT';
  constructor(message = 'Já existe outro documento neste contrato com o código proposto.') {
    super(message);
    this.name = 'AiExtractionCodeConflictError';
  }
}

export interface AiExtractionRow {
  id: number;
  organizationId: number;
  contractId: number;
  documentId: number;
  revisionId: number;
  usageLogId: number | null;
  status: AiExtractionStatus;
  provider: string;
  model: string;
  fields: Prisma.JsonValue;
  reviewedById: number | null;
  reviewedAt: Date | null;
  reviewNote: string | null;
  appliedFields: Prisma.JsonValue | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface SerializedAiExtraction extends Omit<AiExtractionRow, 'fields' | 'appliedFields'> {
  fields: ExtractedField[];
  appliedFields: Partial<Record<string, string>> | null;
}

export interface ListAiExtractionsOptions {
  limit?: number | undefined;
  offset?: number | undefined;
  status?: AiExtractionStatus | undefined;
  documentId?: number | undefined;
  revisionId?: number | undefined;
}

export interface AcceptAiExtractionInput {
  fields?: Record<string, unknown> | undefined;
  note?: string | undefined;
}

export interface RejectAiExtractionInput {
  note?: string | undefined;
}

const SUGGESTION_SELECT = {
  id: true,
  organizationId: true,
  contractId: true,
  documentId: true,
  revisionId: true,
  usageLogId: true,
  status: true,
  provider: true,
  model: true,
  fields: true,
  reviewedById: true,
  reviewedAt: true,
  reviewNote: true,
  appliedFields: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.AiExtractionSuggestionSelect;

const DOCUMENT_SELECT = {
  id: true,
  contractId: true,
  codigoDocumento: true,
  titulo: true,
  projectNumber: true,
  extractedRevision: true,
  contractDisciplineId: true,
  metadata: true,
} satisfies Prisma.DocumentSelect;

function asExtractedFields(value: Prisma.JsonValue): ExtractedField[] {
  if (!Array.isArray(value)) return [];
  const fields: ExtractedField[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const entry = item as Record<string, unknown>;
    if (typeof entry.key !== 'string' || typeof entry.value !== 'string') continue;
    fields.push({
      key: entry.key as ExtractedField['key'],
      label: typeof entry.label === 'string' ? entry.label : entry.key,
      value: entry.value,
      confidence: typeof entry.confidence === 'number' ? entry.confidence : 0,
    });
  }
  return fields;
}

function asStringRecord(value: Prisma.JsonValue | null): Partial<Record<string, string>> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const result: Partial<Record<string, string>> = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (typeof raw === 'string') result[key] = raw;
  }
  return result;
}

export function serializeAiExtraction(row: AiExtractionRow): SerializedAiExtraction {
  return {
    ...row,
    fields: asExtractedFields(row.fields),
    appliedFields: asStringRecord(row.appliedFields),
  };
}

export class AiExtractionService {
  /**
   * Chama o gateway de IA (feature `stamp.extract`) para propor campos do
   * carimbo/legenda de uma revisão. Nada é alterado no documento.
   */
  static async createExtraction(contractId: number, userId: number, revisionId: number) {
    const revision = await prisma.revision.findFirst({
      where: { id: revisionId, document: { contractId } },
      select: {
        id: true,
        documentId: true,
        versionLabel: true,
        extractedText: true,
      },
    });
    if (!revision) throw new AiExtractionRevisionNotFoundError();

    const text = revision.extractedText?.trim();
    if (!text) throw new AiExtractionNoTextError();

    const context = await AiService.getContractContext(contractId);
    if (!context) throw new AiContractNotFoundError();

    const result = await AiService.complete({
      contractId,
      userId,
      feature: 'stamp.extract',
      system: buildExtractionSystemPrompt(),
      messages: [
        {
          role: 'user',
          content: buildExtractionUserPrompt(text),
        },
      ],
      temperature: 0,
      maxOutputTokens: 2048,
      responseMimeType: 'application/json',
      responseSchema: getExtractionResponseSchema(),
      metadata: {
        documentId: revision.documentId,
        revisionId: revision.id,
        versionLabel: revision.versionLabel,
      },
    });

    const fields = parseExtractionResponse(result.text);

    const created = await prisma.aiExtractionSuggestion.create({
      data: {
        organizationId: context.organizationId,
        contractId,
        documentId: revision.documentId,
        revisionId: revision.id,
        usageLogId: result.usageLogId,
        status: 'PENDING',
        provider: result.provider,
        model: result.model,
        fields: fields as unknown as Prisma.InputJsonValue,
      },
      select: SUGGESTION_SELECT,
    });

    await AuditService.log({
      userId,
      contractId,
      action: 'AI_EXTRACTION_CREATED',
      entity: 'AiExtractionSuggestion',
      entityId: created.id,
      details: {
        documentId: revision.documentId,
        revisionId: revision.id,
        provider: result.provider,
        model: result.model,
        fieldsCount: fields.length,
        usageLogId: result.usageLogId,
      },
    });

    return {
      suggestion: serializeAiExtraction(created),
      usage: {
        usageLogId: result.usageLogId,
        requestId: result.requestId,
        costUsd: result.costUsd,
        provider: result.provider,
        model: result.model,
        totalTokens: result.usage.totalTokens,
      },
    };
  }

  static async listExtractions(contractId: number, options: ListAiExtractionsOptions = {}) {
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
    const offset = Math.max(options.offset ?? 0, 0);
    const where: Prisma.AiExtractionSuggestionWhereInput = { contractId };
    if (options.status) where.status = options.status;
    if (options.documentId !== undefined) where.documentId = options.documentId;
    if (options.revisionId !== undefined) where.revisionId = options.revisionId;

    const [total, rows] = await Promise.all([
      prisma.aiExtractionSuggestion.count({ where }),
      prisma.aiExtractionSuggestion.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: offset,
        take: limit,
        select: SUGGESTION_SELECT,
      }),
    ]);

    return {
      suggestions: rows.map(serializeAiExtraction),
      total,
      limit,
      offset,
    };
  }

  static async getExtraction(contractId: number, id: number): Promise<SerializedAiExtraction> {
    const row = await prisma.aiExtractionSuggestion.findFirst({
      where: { id, contractId },
      select: SUGGESTION_SELECT,
    });
    if (!row) throw new AiExtractionNotFoundError();
    return serializeAiExtraction(row);
  }

  /**
   * Aceite humano: aplica os campos (propostos e/ou editados) ao documento e
   * marca a sugestão como `ACCEPTED` de forma transacional.
   */
  static async acceptExtraction(
    contractId: number,
    id: number,
    userId: number,
    input: AcceptAiExtractionInput = {}
  ) {
    const row = await prisma.aiExtractionSuggestion.findFirst({
      where: { id, contractId },
      select: SUGGESTION_SELECT,
    });
    if (!row) throw new AiExtractionNotFoundError();
    if (row.status !== 'PENDING') throw new AiExtractionAlreadyReviewedError();

    const proposed = asExtractedFields(row.fields);
    const reviewed = mergeReviewedFields(proposed, input.fields);
    const mapping = mapReviewedFieldsToDocument(reviewed);

    const document = await prisma.document.findFirst({
      where: { id: row.documentId, contractId },
      select: DOCUMENT_SELECT,
    });
    if (!document) throw new AiExtractionNotFoundError('Documento da sugestão não encontrado.');

    const nextCode = mapping.documentData.codigoDocumento;
    if (nextCode && nextCode !== document.codigoDocumento) {
      const conflict = await prisma.document.findFirst({
        where: { contractId, codigoDocumento: nextCode, id: { not: document.id } },
        select: { id: true },
      });
      if (conflict) throw new AiExtractionCodeConflictError();
    }

    let contractDisciplineId: number | undefined;
    if (reviewed.disciplina) {
      const discipline = await prisma.contractDiscipline.findFirst({
        where: {
          contractId,
          OR: [
            { codigo: { equals: reviewed.disciplina, mode: 'insensitive' } },
            { nome: { equals: reviewed.disciplina, mode: 'insensitive' } },
          ],
        },
        select: { id: true },
      });
      if (discipline) contractDisciplineId = discipline.id;
    }

    const mergedMetadata = mergeDocumentCarimboMetadata(document.metadata, mapping.metadataEntries);
    const updateData: Prisma.DocumentUpdateInput = {
      ...mapping.documentData,
      ...(contractDisciplineId !== undefined
        ? { contractDiscipline: { connect: { id: contractDisciplineId } } }
        : {}),
      ...(mergedMetadata !== null
        ? { metadata: mergedMetadata as Prisma.InputJsonValue }
        : {}),
    };

    const reviewedAt = new Date();
    const appliedFields = mapping.appliedFields;

    const result = await prisma.$transaction(async (tx) => {
      const updatedDocument = await tx.document.update({
        where: { id: document.id },
        data: updateData,
        select: DOCUMENT_SELECT,
      });
      const marked = await tx.aiExtractionSuggestion.updateMany({
        where: { id: row.id, contractId, status: 'PENDING' },
        data: {
          status: 'ACCEPTED',
          appliedFields: appliedFields as unknown as Prisma.InputJsonValue,
          reviewedById: userId,
          reviewedAt,
          reviewNote: input.note ?? null,
        },
      });
      if (marked.count !== 1) throw new AiExtractionAlreadyReviewedError();
      const suggestion = await tx.aiExtractionSuggestion.findUniqueOrThrow({
        where: { id: row.id },
        select: SUGGESTION_SELECT,
      });
      return { document: updatedDocument, suggestion };
    });

    await AuditService.log({
      userId,
      contractId,
      action: 'AI_EXTRACTION_ACCEPTED',
      entity: 'AiExtractionSuggestion',
      entityId: row.id,
      details: {
        documentId: document.id,
        revisionId: row.revisionId,
        appliedFields,
        ...(contractDisciplineId !== undefined ? { contractDisciplineId } : {}),
      },
    });

    return {
      suggestion: serializeAiExtraction(result.suggestion),
      document: result.document,
    };
  }

  static async rejectExtraction(
    contractId: number,
    id: number,
    userId: number,
    input: RejectAiExtractionInput = {}
  ): Promise<SerializedAiExtraction> {
    const row = await prisma.aiExtractionSuggestion.findFirst({
      where: { id, contractId },
      select: SUGGESTION_SELECT,
    });
    if (!row) throw new AiExtractionNotFoundError();
    if (row.status !== 'PENDING') throw new AiExtractionAlreadyReviewedError();

    const marked = await prisma.aiExtractionSuggestion.updateMany({
      where: { id: row.id, contractId, status: 'PENDING' },
      data: {
        status: 'REJECTED',
        reviewedById: userId,
        reviewedAt: new Date(),
        reviewNote: input.note ?? null,
      },
    });
    if (marked.count !== 1) throw new AiExtractionAlreadyReviewedError();

    const updated = await prisma.aiExtractionSuggestion.findUniqueOrThrow({
      where: { id: row.id },
      select: SUGGESTION_SELECT,
    });

    await AuditService.log({
      userId,
      contractId,
      action: 'AI_EXTRACTION_REJECTED',
      entity: 'AiExtractionSuggestion',
      entityId: row.id,
      details: {
        documentId: row.documentId,
        revisionId: row.revisionId,
        ...(input.note ? { note: input.note } : {}),
      },
    });

    return serializeAiExtraction(updated);
  }
}
