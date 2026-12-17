import type { ContractRole, Prisma } from '@prisma/client';
import { prisma } from '../../prisma';
import { SubscriptionService } from '../subscriptions/subscription.service';

function isUniqueConstraintViolation(error: unknown, field: string): boolean {
  const candidate = error as { code?: unknown; meta?: unknown; message?: unknown } | null;
  if (!candidate || candidate.code !== 'P2002') return false;
  const details = `${JSON.stringify(candidate.meta ?? {})} ${String(candidate.message ?? '')}`.toLowerCase();
  return details.includes(field.toLowerCase());
}

export interface ContractInput {
  nome: string;
  codigo: string;
  clientId: number;
  projectId?: number | null | undefined;
  descricao?: string | null | undefined;
}

export interface ContractUpdateInput {
  nome?: string | undefined;
  descricao?: string | null | undefined;
  projectId?: number | null | undefined;
}

export interface ContractAccess {
  contractId: number;
  clientId: number;
  contractRole: ContractRole | null;
  isOrgAdmin: boolean;
}

/** Papéis do contrato que podem administrar o próprio contrato. */
export const CONTRACT_MANAGER_ROLES: ContractRole[] = ['GESTOR', 'COORDENADOR'];

export class ContractClientNotFoundError extends Error {
  constructor() {
    super('Cliente não encontrado nesta organização.');
    this.name = 'ContractClientNotFoundError';
  }
}

export class ContractProjectInvalidError extends Error {
  constructor() {
    super('Projeto não pertence ao cliente informado.');
    this.name = 'ContractProjectInvalidError';
  }
}

export class ContractCodigoConflictError extends Error {
  constructor() {
    super('Já existe um contrato com este código.');
    this.name = 'ContractCodigoConflictError';
  }
}

export class ContractUserNotFoundError extends Error {
  constructor() {
    super('Usuário não encontrado.');
    this.name = 'ContractUserNotFoundError';
  }
}

export class InternalUserQuotaExceededError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InternalUserQuotaExceededError';
  }
}

export class ContractLastManagerError extends Error {
  constructor() {
    super('O contrato precisa de pelo menos um gestor.');
    this.name = 'ContractLastManagerError';
  }
}

const contractInclude = {
  client: { select: { id: true, nome: true, cnpj: true } },
  project: { select: { id: true, nome: true } },
  _count: { select: { documents: true, disciplines: true, memberships: true } },
} satisfies Prisma.ContractInclude;

/**
 * Regras de negócio dos contratos (Fase 1A).
 *
 * O Contrato não é o tenant do SaaS — ele pertence a um `Client`, que pertence a
 * uma `Organization`. Todo filtro passa por `client.organizationId`, e a
 * visibilidade individual é dada por `ContractMembership` (administradores da
 * organização enxergam todos os contratos dela).
 */
export class ContractService {
  static canManage(access: ContractAccess): boolean {
    return access.isOrgAdmin || (access.contractRole !== null && CONTRACT_MANAGER_ROLES.includes(access.contractRole));
  }

  /** Resolve o contrato dentro da organização e o papel do usuário nele. */
  static async resolveAccess(
    organizationId: number,
    userId: number,
    contractId: number,
    isOrgAdmin: boolean
  ): Promise<ContractAccess | null> {
    const contract = await prisma.contract.findFirst({
      where: { id: contractId, client: { organizationId } },
      select: {
        id: true,
        clientId: true,
        memberships: { where: { userId }, select: { role: true } },
      },
    });

    if (!contract) return null;

    const contractRole = contract.memberships[0]?.role ?? null;
    if (!isOrgAdmin && !contractRole) return null;

    return { contractId: contract.id, clientId: contract.clientId, contractRole, isOrgAdmin };
  }

  static async list(organizationId: number, userId: number, isOrgAdmin: boolean, clientId?: number) {
    const where: Prisma.ContractWhereInput = { client: { organizationId } };
    if (clientId) where.clientId = clientId;
    if (!isOrgAdmin) where.memberships = { some: { userId } };

    const contracts = await prisma.contract.findMany({
      where,
      include: {
        ...contractInclude,
        memberships: { where: { userId }, select: { role: true } },
      },
      orderBy: { nome: 'asc' },
    });

    return contracts.map((contract) => ({
      ...contract,
      myRole: contract.memberships[0]?.role ?? null,
      memberships: undefined,
    }));
  }

  static async get(organizationId: number, userId: number, isOrgAdmin: boolean, contractId: number) {
    const contract = await prisma.contract.findFirst({
      where: {
        id: contractId,
        client: { organizationId },
        ...(isOrgAdmin ? {} : { memberships: { some: { userId } } }),
      },
      include: {
        ...contractInclude,
        memberships: {
          include: { user: { select: { id: true, nome: true, email: true } } },
          orderBy: { role: 'asc' },
        },
      },
    });

    if (!contract) return null;

    return {
      ...contract,
      myRole: contract.memberships.find((membership) => membership.userId === userId)?.role ?? null,
    };
  }

  static async create(organizationId: number, userId: number, data: ContractInput) {
    const client = await prisma.client.findFirst({
      where: { id: data.clientId, organizationId },
      select: { id: true },
    });
    if (!client) throw new ContractClientNotFoundError();

    if (data.projectId) {
      const project = await prisma.project.findFirst({
        where: { id: data.projectId, clientId: client.id },
        select: { id: true },
      });
      if (!project) throw new ContractProjectInvalidError();
    }

    const codigoOwner = await prisma.contract.findUnique({
      where: { codigo: data.codigo },
      select: { id: true },
    });
    if (codigoOwner) throw new ContractCodigoConflictError();

    try {
      return await prisma.contract.create({
        data: {
          nome: data.nome,
          codigo: data.codigo,
          clientId: client.id,
          projectId: data.projectId ?? null,
          descricao: data.descricao ?? null,
          // Quem cria o contrato passa a ser o gestor dele (mantém o modelo de
          // autorização por ContractMembership coerente com a criação).
          memberships: { create: { userId, role: 'GESTOR' } },
        },
        include: contractInclude,
      });
    } catch (error) {
      // Código do contrato é único globalmente; sob RLS o SELECT acima só
      // enxerga a própria organização, então o conflito cross-org vem da constraint.
      if (isUniqueConstraintViolation(error, 'codigo')) {
        throw new ContractCodigoConflictError();
      }
      throw error;
    }
  }

  static async update(contractId: number, data: ContractUpdateInput, clientId: number) {
    if (data.projectId) {
      const project = await prisma.project.findFirst({
        where: { id: data.projectId, clientId },
        select: { id: true },
      });
      if (!project) throw new ContractProjectInvalidError();
    }

    return prisma.contract.update({
      where: { id: contractId },
      data: {
        ...(data.nome !== undefined ? { nome: data.nome } : {}),
        ...(data.descricao !== undefined ? { descricao: data.descricao } : {}),
        ...(data.projectId !== undefined ? { projectId: data.projectId } : {}),
      },
      include: contractInclude,
    });
  }

  static listMembers(contractId: number) {
    return prisma.contractMembership.findMany({
      where: { contractId },
      include: { user: { select: { id: true, nome: true, email: true, isClient: true } } },
      orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
    });
  }

  /**
   * Adiciona (ou atualiza o papel de) um usuário no contrato.
   * Se o usuário ainda não pertence à organização, cria a membership interna
   * respeitando a cota de usuários internos do plano.
   */
  static async addMember(
    organizationId: number,
    contractId: number,
    email: string,
    role: ContractRole
  ) {
    const user = await prisma.user.findUnique({
      where: { email },
      select: { id: true, isClient: true },
    });
    if (!user) throw new ContractUserNotFoundError();

    const organizationMembership = await prisma.organizationMembership.findUnique({
      where: { organizationId_userId: { organizationId, userId: user.id } },
      select: { id: true },
    });

    if (!organizationMembership && !user.isClient) {
      const quota = await SubscriptionService.checkInternalUserLimit(organizationId);
      if (!quota.allowed) {
        throw new InternalUserQuotaExceededError(quota.reason ?? 'Limite de usuários internos atingido.');
      }
      await prisma.organizationMembership.create({
        data: { organizationId, userId: user.id, role: 'ORG_MEMBER' },
      });
    }

    return prisma.contractMembership.upsert({
      where: { userId_contractId: { userId: user.id, contractId } },
      update: { role },
      create: { userId: user.id, contractId, role },
      include: { user: { select: { id: true, nome: true, email: true, isClient: true } } },
    });
  }

  static async removeMember(contractId: number, memberUserId: number) {
    const membership = await prisma.contractMembership.findUnique({
      where: { userId_contractId: { userId: memberUserId, contractId } },
      select: { role: true },
    });
    if (!membership) return false;

    if (CONTRACT_MANAGER_ROLES.includes(membership.role)) {
      const managers = await prisma.contractMembership.count({
        where: { contractId, role: { in: CONTRACT_MANAGER_ROLES } },
      });
      if (managers <= 1) throw new ContractLastManagerError();
    }

    await prisma.contractMembership.delete({
      where: { userId_contractId: { userId: memberUserId, contractId } },
    });
    return true;
  }
}
