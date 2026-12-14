import { prisma } from '../../prisma';
import { SubscriptionService } from '../subscriptions/subscription.service';

export interface ClientInput {
  nome: string;
  cnpj?: string | null | undefined;
}

export class ClientQuotaExceededError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ClientQuotaExceededError';
  }
}

export class ClientCnpjConflictError extends Error {
  constructor() {
    super('Este CNPJ já está cadastrado.');
    this.name = 'ClientCnpjConflictError';
  }
}

/**
 * Regras de negócio dos clientes da consultoria (Fase 1A).
 * Toda operação exige a organização já validada pelo middleware de tenant.
 */
export class ClientService {
  static list(organizationId: number) {
    return prisma.client.findMany({
      where: { organizationId },
      orderBy: { nome: 'asc' },
      include: {
        _count: { select: { contracts: true, projects: true, memberships: true } },
      },
    });
  }

  static get(organizationId: number, clientId: number) {
    return prisma.client.findFirst({
      where: { id: clientId, organizationId },
      include: {
        projects: {
          orderBy: { nome: 'asc' },
          include: { _count: { select: { contracts: true } } },
        },
        _count: { select: { contracts: true, projects: true, memberships: true } },
      },
    });
  }

  static async create(organizationId: number, data: ClientInput) {
    const quota = await SubscriptionService.checkClientCreationLimit(organizationId);
    if (!quota.allowed) {
      throw new ClientQuotaExceededError(quota.reason ?? 'Limite de clientes do plano atingido.');
    }

    if (data.cnpj) {
      const existing = await prisma.client.findUnique({ where: { cnpj: data.cnpj } });
      if (existing) throw new ClientCnpjConflictError();
    }

    return prisma.client.create({
      data: {
        nome: data.nome,
        cnpj: data.cnpj ?? null,
        organizationId,
      },
      include: {
        _count: { select: { contracts: true, projects: true, memberships: true } },
      },
    });
  }

  static async update(organizationId: number, clientId: number, data: ClientInput) {
    const existing = await prisma.client.findFirst({
      where: { id: clientId, organizationId },
      select: { id: true },
    });
    if (!existing) return null;

    if (data.cnpj) {
      const cnpjOwner = await prisma.client.findUnique({ where: { cnpj: data.cnpj } });
      if (cnpjOwner && cnpjOwner.id !== clientId) throw new ClientCnpjConflictError();
    }

    return prisma.client.update({
      where: { id: clientId },
      data: {
        nome: data.nome,
        cnpj: data.cnpj ?? null,
      },
      include: {
        _count: { select: { contracts: true, projects: true, memberships: true } },
      },
    });
  }
}
