import { randomUUID } from 'node:crypto';
import { Prisma, type AiUsageStatus } from '@prisma/client';
import { prisma } from '../../prisma';
import { resolveAiProvider } from '../../lib/ai/providerRegistry';
import { budgetCentsToMicroUsd, computeAiCostUsd, usdToMicroUsd } from '../../lib/ai/pricing';
import {
  AiProviderNotConfiguredError,
  type AiCompletionRequest,
  type AiCompletionResult,
  type AiEmbeddingRequest,
  type AiEmbeddingResult,
} from '../../lib/ai/types';
import { AuditService } from '../audit/audit.service';

export class AiContractNotFoundError extends Error {
  code = 'AI_CONTRACT_NOT_FOUND';
  constructor(message = 'Contrato não encontrado para o gateway de IA.') {
    super(message);
    this.name = 'AiContractNotFoundError';
  }
}

export class AiFeatureDisabledError extends Error {
  code = 'AI_FEATURE_DISABLED';
  constructor(
    message = 'A inteligência Bramen está desabilitada para este contrato/organização.'
  ) {
    super(message);
    this.name = 'AiFeatureDisabledError';
  }
}

export class AiBudgetExceededError extends Error {
  code = 'AI_BUDGET_EXCEEDED';
  readonly details: {
    budgetCents: number;
    usedUsd: number;
    source: AiBudgetSource;
    month: string;
  };

  constructor(
    message: string,
    details: { budgetCents: number; usedUsd: number; source: AiBudgetSource; month: string }
  ) {
    super(message);
    this.name = 'AiBudgetExceededError';
    this.details = details;
  }
}

export type AiBudgetSource = 'contract' | 'organization' | 'env';

export interface AiBudgetResolution {
  budgetCents: number;
  source: AiBudgetSource;
}

export interface AiContractContext {
  contractId: number;
  organizationId: number;
  contractEnabled: boolean | null;
  contractBudgetCents: number | null;
  organizationEnabled: boolean;
  organizationBudgetCents: number | null;
}

export interface AiMonthUsage {
  month: string;
  calls: number;
  successCalls: number;
  errorCalls: number;
  blockedCalls: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  costUsd: number;
}

export interface AiCompleteParams extends AiCompletionRequest {
  contractId: number;
  userId?: number | null | undefined;
  feature: string;
  metadata?: Record<string, unknown> | undefined;
  now?: Date | undefined;
}

export interface AiCompleteResult extends AiCompletionResult {
  usageLogId: number | null;
  costUsd: number;
  requestId: string;
}

export interface AiEmbedParams extends AiEmbeddingRequest {
  contractId: number;
  userId?: number | null | undefined;
  feature: string;
  metadata?: Record<string, unknown> | undefined;
  now?: Date | undefined;
}

export interface AiEmbedResult extends AiEmbeddingResult {
  usageLogId: number | null;
  costUsd: number;
  requestId: string;
}

export interface AiContractSettingsInput {
  enabled?: boolean | null | undefined;
  monthlyBudgetCents?: number | null | undefined;
}

export interface AiOrganizationSettingsInput {
  enabled?: boolean | undefined;
  monthlyBudgetCents?: number | null | undefined;
}

export interface ListAiUsageOptions {
  limit?: number | undefined;
  offset?: number | undefined;
  status?: AiUsageStatus | undefined;
  feature?: string | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
}

const DEFAULT_MONTHLY_BUDGET_CENTS = 5000;
const MAX_ERROR_MESSAGE_LENGTH = 1000;

const USAGE_SELECT = {
  id: true,
  organizationId: true,
  contractId: true,
  userId: true,
  feature: true,
  provider: true,
  model: true,
  status: true,
  promptTokens: true,
  completionTokens: true,
  totalTokens: true,
  costUsd: true,
  latencyMs: true,
  errorMessage: true,
  requestId: true,
  metadata: true,
  createdAt: true,
} satisfies Prisma.AiUsageLogSelect;

export function getEnvMonthlyBudgetCents(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.AI_MONTHLY_BUDGET_USD_CENTS ?? String(DEFAULT_MONTHLY_BUDGET_CENTS));
  return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : DEFAULT_MONTHLY_BUDGET_CENTS;
}

/** Resolve o teto mensal: contrato → organização → ambiente (DEC-030). */
export function resolveBudgetCents(
  contractBudgetCents: number | null | undefined,
  organizationBudgetCents: number | null | undefined,
  env: NodeJS.ProcessEnv = process.env
): AiBudgetResolution {
  if (typeof contractBudgetCents === 'number') {
    return { budgetCents: contractBudgetCents, source: 'contract' };
  }
  if (typeof organizationBudgetCents === 'number') {
    return { budgetCents: organizationBudgetCents, source: 'organization' };
  }
  return { budgetCents: getEnvMonthlyBudgetCents(env), source: 'env' };
}

export function effectiveAiEnabled(
  contractEnabled: boolean | null | undefined,
  organizationEnabled: boolean
): boolean {
  return contractEnabled ?? organizationEnabled;
}

export function getMonthRange(now: Date = new Date()): {
  start: Date;
  end: Date;
  label: string;
} {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const start = new Date(Date.UTC(year, month, 1));
  const end = new Date(Date.UTC(year, month + 1, 1));
  const label = `${year}-${String(month + 1).padStart(2, '0')}`;
  return { start, end, label };
}

function sanitizeErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.slice(0, MAX_ERROR_MESSAGE_LENGTH);
}

function toSafeMetadata(metadata: Record<string, unknown> | undefined): Prisma.InputJsonValue | undefined {
  if (!metadata) return undefined;
  try {
    return JSON.parse(JSON.stringify(metadata)) as Prisma.InputJsonValue;
  } catch {
    return undefined;
  }
}

export class AiService {
  static async getContractContext(contractId: number): Promise<AiContractContext | null> {
    const contract = await prisma.contract.findUnique({
      where: { id: contractId },
      select: {
        id: true,
        aiEnabled: true,
        aiMonthlyBudgetCents: true,
        client: {
          select: {
            organizationId: true,
            organization: {
              select: { id: true, aiEnabled: true, aiMonthlyBudgetCents: true },
            },
          },
        },
      },
    });
    if (!contract) return null;
    return {
      contractId: contract.id,
      organizationId: contract.client.organizationId,
      contractEnabled: contract.aiEnabled,
      contractBudgetCents: contract.aiMonthlyBudgetCents,
      organizationEnabled: contract.client.organization.aiEnabled,
      organizationBudgetCents: contract.client.organization.aiMonthlyBudgetCents,
    };
  }

  static async getMonthUsage(contractId: number, now: Date = new Date()): Promise<AiMonthUsage> {
    const { start, end, label } = getMonthRange(now);
    const groups = await prisma.aiUsageLog.groupBy({
      by: ['status'],
      where: { contractId, createdAt: { gte: start, lt: end } },
      _count: { _all: true },
      _sum: {
        promptTokens: true,
        completionTokens: true,
        totalTokens: true,
        costUsd: true,
      },
    });

    const usage: AiMonthUsage = {
      month: label,
      calls: 0,
      successCalls: 0,
      errorCalls: 0,
      blockedCalls: 0,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      costUsd: 0,
    };

    for (const group of groups) {
      const count = group._count._all ?? 0;
      usage.calls += count;
      if (group.status === 'SUCCESS') usage.successCalls += count;
      else if (group.status === 'ERROR') usage.errorCalls += count;
      else if (group.status === 'BLOCKED') usage.blockedCalls += count;
      usage.promptTokens += group._sum.promptTokens ?? 0;
      usage.completionTokens += group._sum.completionTokens ?? 0;
      usage.totalTokens += group._sum.totalTokens ?? 0;
      usage.costUsd += Number(group._sum.costUsd ?? 0);
    }
    usage.costUsd = Math.round(usage.costUsd * 1_000_000) / 1_000_000;
    return usage;
  }

  static async getStatus(contractId: number, now: Date = new Date()) {
    const context = await AiService.getContractContext(contractId);
    if (!context) throw new AiContractNotFoundError();

    const resolved = resolveAiProvider();
    const budget = resolveBudgetCents(context.contractBudgetCents, context.organizationBudgetCents);
    const usage = await AiService.getMonthUsage(contractId, now);
    const usedMicroUsd = usdToMicroUsd(usage.costUsd);
    const budgetMicroUsd = budgetCentsToMicroUsd(budget.budgetCents);
    const exceeded = budget.budgetCents >= 0 && usedMicroUsd >= budgetMicroUsd;
    const usedCents = Math.round(usage.costUsd * 100 * 10000) / 10000;

    return {
      contractId: context.contractId,
      organizationId: context.organizationId,
      enabled: effectiveAiEnabled(context.contractEnabled, context.organizationEnabled),
      contractEnabled: context.contractEnabled,
      organizationEnabled: context.organizationEnabled,
      provider: resolved.status,
      budget: {
        monthlyBudgetCents: budget.budgetCents,
        monthlyBudgetUsd: budget.budgetCents / 100,
        source: budget.source,
        usedUsd: usage.costUsd,
        usedCents,
        remainingUsd: Math.max(0, Math.round((budget.budgetCents / 100 - usage.costUsd) * 1_000_000) / 1_000_000),
        exceeded,
      },
      usage,
    };
  }

  static async updateContractSettings(
    contractId: number,
    userId: number,
    input: AiContractSettingsInput
  ) {
    const context = await AiService.getContractContext(contractId);
    if (!context) throw new AiContractNotFoundError();

    const data: Prisma.ContractUpdateInput = {};
    if (input.enabled !== undefined) data.aiEnabled = input.enabled;
    if (input.monthlyBudgetCents !== undefined) data.aiMonthlyBudgetCents = input.monthlyBudgetCents;

    const contract = await prisma.contract.update({
      where: { id: contractId },
      data,
      select: { id: true, aiEnabled: true, aiMonthlyBudgetCents: true },
    });

    await AuditService.log({
      userId,
      contractId,
      action: 'AI_SETTINGS_UPDATED',
      entity: 'Contract',
      entityId: contractId,
      details: {
        enabled: contract.aiEnabled,
        monthlyBudgetCents: contract.aiMonthlyBudgetCents,
      },
    });

    return {
      contractId: contract.id,
      enabled: contract.aiEnabled,
      monthlyBudgetCents: contract.aiMonthlyBudgetCents,
    };
  }

  static async updateOrganizationSettings(
    organizationId: number,
    input: AiOrganizationSettingsInput
  ) {
    const data: Prisma.OrganizationUpdateInput = {};
    if (input.enabled !== undefined) data.aiEnabled = input.enabled;
    if (input.monthlyBudgetCents !== undefined) data.aiMonthlyBudgetCents = input.monthlyBudgetCents;

    const organization = await prisma.organization.update({
      where: { id: organizationId },
      data,
      select: { id: true, aiEnabled: true, aiMonthlyBudgetCents: true },
    });

    return {
      organizationId: organization.id,
      enabled: organization.aiEnabled,
      monthlyBudgetCents: organization.aiMonthlyBudgetCents,
    };
  }

  static async listUsage(contractId: number, options: ListAiUsageOptions = {}) {
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
    const offset = Math.max(options.offset ?? 0, 0);

    const where: Prisma.AiUsageLogWhereInput = { contractId };
    if (options.status) where.status = options.status;
    if (options.feature) where.feature = options.feature;
    if (options.from || options.to) {
      where.createdAt = {
        ...(options.from ? { gte: options.from } : {}),
        ...(options.to ? { lte: options.to } : {}),
      };
    }

    const [total, rows] = await Promise.all([
      prisma.aiUsageLog.count({ where }),
      prisma.aiUsageLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: offset,
        take: limit,
        select: USAGE_SELECT,
      }),
    ]);

    const logs = rows.map((row) => ({
      ...row,
      costUsd: Number(row.costUsd),
    }));

    return { logs, total, limit, offset };
  }

  private static async safeLogUsage(data: {
    organizationId: number;
    contractId: number;
    userId?: number | null | undefined;
    feature: string;
    provider: string;
    model: string;
    status: AiUsageStatus;
    promptTokens?: number | undefined;
    completionTokens?: number | undefined;
    totalTokens?: number | undefined;
    costUsd?: number | undefined;
    latencyMs?: number | null | undefined;
    errorMessage?: string | null | undefined;
    requestId?: string | null | undefined;
    metadata?: Record<string, unknown> | undefined;
  }): Promise<number | null> {
    try {
      const safeMetadata = toSafeMetadata(data.metadata);
      const created = await prisma.aiUsageLog.create({
        data: {
          organizationId: data.organizationId,
          contractId: data.contractId,
          userId: data.userId ?? null,
          feature: data.feature,
          provider: data.provider,
          model: data.model,
          status: data.status,
          promptTokens: data.promptTokens ?? 0,
          completionTokens: data.completionTokens ?? 0,
          totalTokens: data.totalTokens ?? 0,
          costUsd: data.costUsd ?? 0,
          latencyMs: data.latencyMs ?? null,
          errorMessage: data.errorMessage ?? null,
          requestId: data.requestId ?? null,
          ...(safeMetadata !== undefined ? { metadata: safeMetadata } : {}),
        },
        select: { id: true },
      });
      return created.id;
    } catch (error) {
      // Log de custo nunca mascara a resposta do provedor nem bloqueia a operação.
      console.error('[AiService] Falha ao registrar uso de IA:', error);
      return null;
    }
  }

  private static async getUsedUsdInMonth(contractId: number, now: Date): Promise<number> {
    const { start, end } = getMonthRange(now);
    const aggregate = await prisma.aiUsageLog.aggregate({
      where: { contractId, createdAt: { gte: start, lt: end } },
      _sum: { costUsd: true },
    });
    return Number(aggregate._sum.costUsd ?? 0);
  }

  /**
   * Executa uma chamada de IA com feature flag, orçamento mensal e log de
   * custo. Lança erros tipados para o controller mapear em HTTP.
   */
  static async complete(params: AiCompleteParams): Promise<AiCompleteResult> {
    const now = params.now ?? new Date();
    const context = await AiService.getContractContext(params.contractId);
    if (!context) throw new AiContractNotFoundError();

    if (!effectiveAiEnabled(context.contractEnabled, context.organizationEnabled)) {
      throw new AiFeatureDisabledError();
    }

    const resolved = resolveAiProvider();
    const requestId = randomUUID();
    const metadata = params.metadata;

    if (!resolved.status.configured) {
      await AiService.safeLogUsage({
        organizationId: context.organizationId,
        contractId: context.contractId,
        userId: params.userId,
        feature: params.feature,
        provider: 'none',
        model: resolved.status.model,
        status: 'BLOCKED',
        errorMessage: 'AI_NOT_CONFIGURED',
        requestId,
        metadata,
      });
      throw new AiProviderNotConfiguredError();
    }

    const budget = resolveBudgetCents(context.contractBudgetCents, context.organizationBudgetCents);
    const month = getMonthRange(now);
    const usedUsd = await AiService.getUsedUsdInMonth(context.contractId, now);
    if (
      budget.budgetCents >= 0 &&
      usdToMicroUsd(usedUsd) >= budgetCentsToMicroUsd(budget.budgetCents)
    ) {
      await AiService.safeLogUsage({
        organizationId: context.organizationId,
        contractId: context.contractId,
        userId: params.userId,
        feature: params.feature,
        provider: resolved.provider.name,
        model: params.model?.trim() || resolved.status.model,
        status: 'BLOCKED',
        errorMessage: 'AI_BUDGET_EXCEEDED',
        requestId,
        metadata,
      });
      throw new AiBudgetExceededError(
        'Orçamento mensal de IA excedido para este contrato/organização.',
        { budgetCents: budget.budgetCents, usedUsd, source: budget.source, month: month.label }
      );
    }

    const startedAt = Date.now();
    const model = params.model?.trim() || resolved.status.model;
    try {
      const result = await resolved.provider.complete({
        system: params.system,
        messages: params.messages,
        temperature: params.temperature,
        maxOutputTokens: params.maxOutputTokens,
        responseMimeType: params.responseMimeType,
        responseSchema: params.responseSchema,
        model,
      });
      const latencyMs = Date.now() - startedAt;
      const costUsd = computeAiCostUsd(
        result.model,
        result.usage.promptTokens,
        result.usage.completionTokens
      );
      const usageLogId = await AiService.safeLogUsage({
        organizationId: context.organizationId,
        contractId: context.contractId,
        userId: params.userId,
        feature: params.feature,
        provider: result.provider,
        model: result.model,
        status: 'SUCCESS',
        promptTokens: result.usage.promptTokens,
        completionTokens: result.usage.completionTokens,
        totalTokens: result.usage.totalTokens,
        costUsd,
        latencyMs,
        requestId,
        metadata,
      });

      return {
        ...result,
        usageLogId,
        costUsd,
        requestId,
      };
    } catch (error) {
      const latencyMs = Date.now() - startedAt;
      await AiService.safeLogUsage({
        organizationId: context.organizationId,
        contractId: context.contractId,
        userId: params.userId,
        feature: params.feature,
        provider: resolved.provider.name,
        model,
        status: 'ERROR',
        latencyMs,
        errorMessage: sanitizeErrorMessage(error),
        requestId,
        metadata,
      });
      throw error;
    }
  }

  /**
   * Gera embeddings pelo mesmo gateway (feature flag, orçamento e log de custo
   * compartilhados com `complete`). Usado pelo índice semântico e pelo RAG.
   */
  static async embed(params: AiEmbedParams): Promise<AiEmbedResult> {
    const now = params.now ?? new Date();
    const context = await AiService.getContractContext(params.contractId);
    if (!context) throw new AiContractNotFoundError();

    if (!effectiveAiEnabled(context.contractEnabled, context.organizationEnabled)) {
      throw new AiFeatureDisabledError();
    }

    const resolved = resolveAiProvider();
    const requestId = randomUUID();
    const metadata = params.metadata;
    const requestedModel = params.model?.trim() || resolved.status.embeddingModel;

    if (!resolved.status.configured) {
      await AiService.safeLogUsage({
        organizationId: context.organizationId,
        contractId: context.contractId,
        userId: params.userId,
        feature: params.feature,
        provider: 'none',
        model: resolved.status.embeddingModel,
        status: 'BLOCKED',
        errorMessage: 'AI_NOT_CONFIGURED',
        requestId,
        metadata,
      });
      throw new AiProviderNotConfiguredError();
    }

    const budget = resolveBudgetCents(context.contractBudgetCents, context.organizationBudgetCents);
    const month = getMonthRange(now);
    const usedUsd = await AiService.getUsedUsdInMonth(context.contractId, now);
    if (
      budget.budgetCents >= 0 &&
      usdToMicroUsd(usedUsd) >= budgetCentsToMicroUsd(budget.budgetCents)
    ) {
      await AiService.safeLogUsage({
        organizationId: context.organizationId,
        contractId: context.contractId,
        userId: params.userId,
        feature: params.feature,
        provider: resolved.provider.name,
        model: requestedModel,
        status: 'BLOCKED',
        errorMessage: 'AI_BUDGET_EXCEEDED',
        requestId,
        metadata,
      });
      throw new AiBudgetExceededError(
        'Orçamento mensal de IA excedido para este contrato/organização.',
        { budgetCents: budget.budgetCents, usedUsd, source: budget.source, month: month.label }
      );
    }

    const startedAt = Date.now();
    try {
      const result = await resolved.provider.embed({
        texts: params.texts,
        model: requestedModel,
      });
      const latencyMs = Date.now() - startedAt;
      const costUsd = computeAiCostUsd(result.model, result.usage.promptTokens, 0);
      const usageLogId = await AiService.safeLogUsage({
        organizationId: context.organizationId,
        contractId: context.contractId,
        userId: params.userId,
        feature: params.feature,
        provider: result.provider,
        model: result.model,
        status: 'SUCCESS',
        promptTokens: result.usage.promptTokens,
        completionTokens: 0,
        totalTokens: result.usage.totalTokens,
        costUsd,
        latencyMs,
        requestId,
        metadata,
      });

      return {
        ...result,
        usageLogId,
        costUsd,
        requestId,
      };
    } catch (error) {
      const latencyMs = Date.now() - startedAt;
      await AiService.safeLogUsage({
        organizationId: context.organizationId,
        contractId: context.contractId,
        userId: params.userId,
        feature: params.feature,
        provider: resolved.provider.name,
        model: requestedModel,
        status: 'ERROR',
        latencyMs,
        errorMessage: sanitizeErrorMessage(error),
        requestId,
        metadata,
      });
      throw error;
    }
  }
}
