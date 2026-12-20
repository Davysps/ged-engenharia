import { prisma } from '../../prisma';
import { SubscriptionService } from '../subscriptions/subscription.service';
import { findUserMembershipInfoByEmail } from '../../lib/db/adminBootstrap';
import type { ClientRole } from '@prisma/client';

function isUniqueConstraintViolation(error: unknown, field: string): boolean {
  const candidate = error as { code?: unknown; meta?: unknown; message?: unknown } | null;
  if (!candidate || candidate.code !== 'P2002') return false;
  const details = `${JSON.stringify(candidate.meta ?? {})} ${String(candidate.message ?? '')}`.toLowerCase();
  return details.includes(field.toLowerCase());
}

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

export class ClientMemberUserNotFoundError extends Error {
  constructor() {
    super('Usuário não encontrado. O convite por e-mail será habilitado na próxima etapa.');
    this.name = 'ClientMemberUserNotFoundError';
  }
}

export class ClientMemberIsInternalError extends Error {
  constructor() {
    super('Este usuário é do time interno e não pode acessar o portal do cliente.');
    this.name = 'ClientMemberIsInternalError';
  }
}

export class ClientMemberNotFoundError extends Error {
  constructor() {
    super('Usuário não é membro deste cliente.');
    this.name = 'ClientMemberNotFoundError';
  }
}

export class ClientLastAdminError extends Error {
  constructor() {
    super('O cliente precisa de pelo menos um administrador no portal.');
    this.name = 'ClientLastAdminError';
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

    try {
      return await prisma.client.create({
        data: {
          nome: data.nome,
          cnpj: data.cnpj ?? null,
          organizationId,
        },
        include: {
          _count: { select: { contracts: true, projects: true, memberships: true } },
        },
      });
    } catch (error) {
      // CNPJ é único globalmente; sob RLS o SELECT acima só enxerga a própria
      // organização, então conflitos cross-org são detectados pela constraint.
      if (data.cnpj && isUniqueConstraintViolation(error, 'cnpj')) {
        throw new ClientCnpjConflictError();
      }
      throw error;
    }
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

    try {
      return await prisma.client.update({
        where: { id: clientId },
        data: {
          nome: data.nome,
          cnpj: data.cnpj ?? null,
        },
        include: {
          _count: { select: { contracts: true, projects: true, memberships: true } },
        },
      });
    } catch (error) {
      if (data.cnpj && isUniqueConstraintViolation(error, 'cnpj')) {
        throw new ClientCnpjConflictError();
      }
      throw error;
    }
  }

  /** Garante que o cliente existe na organização antes de tocar nos vínculos. */
  private static async assertClient(organizationId: number, clientId: number): Promise<boolean> {
    const client = await prisma.client.findFirst({
      where: { id: clientId, organizationId },
      select: { id: true },
    });
    return client !== null;
  }

  static async listMembers(organizationId: number, clientId: number) {
    if (!(await this.assertClient(organizationId, clientId))) return null;

    return prisma.clientMembership.findMany({
      where: { clientId },
      include: { user: { select: { id: true, nome: true, email: true } } },
      orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
    });
  }

  /**
   * Vincula um usuário já existente ao portal do cliente.
   * Usuários do time interno (com membership de organização) não podem ser
   * vinculados: o portal é exclusivo do cliente externo.
   */
  static async addMember(organizationId: number, clientId: number, email: string, role: ClientRole) {
    if (!(await this.assertClient(organizationId, clientId))) return null;

    const user = await findUserMembershipInfoByEmail(email);
    if (!user) throw new ClientMemberUserNotFoundError();
    if (user.hasOrganizationMembership) throw new ClientMemberIsInternalError();

    if (!user.isClient) {
      await prisma.user.update({ where: { id: user.id }, data: { isClient: true } });
    }

    return prisma.clientMembership.upsert({
      where: { clientId_userId: { clientId, userId: user.id } },
      update: { role },
      create: { clientId, userId: user.id, role },
      include: { user: { select: { id: true, nome: true, email: true } } },
    });
  }

  static async updateMember(
    organizationId: number,
    clientId: number,
    userId: number,
    role: ClientRole
  ) {
    if (!(await this.assertClient(organizationId, clientId))) return null;

    const membership = await prisma.clientMembership.findUnique({
      where: { clientId_userId: { clientId, userId } },
      select: { role: true },
    });
    if (!membership) throw new ClientMemberNotFoundError();

    if (membership.role === 'CLIENT_ADMIN' && role !== 'CLIENT_ADMIN') {
      await this.assertNotLastAdmin(clientId);
    }

    return prisma.clientMembership.update({
      where: { clientId_userId: { clientId, userId } },
      data: { role },
      include: { user: { select: { id: true, nome: true, email: true } } },
    });
  }

  static async removeMember(organizationId: number, clientId: number, userId: number) {
    if (!(await this.assertClient(organizationId, clientId))) return null;

    const membership = await prisma.clientMembership.findUnique({
      where: { clientId_userId: { clientId, userId } },
      select: { role: true },
    });
    if (!membership) throw new ClientMemberNotFoundError();

    if (membership.role === 'CLIENT_ADMIN') {
      await this.assertNotLastAdmin(clientId);
    }

    await prisma.clientMembership.delete({ where: { clientId_userId: { clientId, userId } } });
    return true;
  }

  private static async assertNotLastAdmin(clientId: number): Promise<void> {
    const admins = await prisma.clientMembership.count({
      where: { clientId, role: 'CLIENT_ADMIN' },
    });
    if (admins <= 1) throw new ClientLastAdminError();
  }
}
