import { prisma } from '../../prisma';
import { runWithTenant } from '../../lib/tenantContext';
import { findClientMembershipOrganizationIds } from '../../lib/db/adminBootstrap';

export interface PortalContractSummary {
  id: number;
  codigo: string;
  nome: string;
  descricao: string | null;
  totalDocuments: number;
  pendingClientApprovals: number;
}

export interface PortalClientSummary {
  client: { id: number; nome: string; cnpj: string | null };
  role: string;
  organization: { nome: string; slug: string };
  contracts: PortalContractSummary[];
}

/**
 * Portal do cliente (Fase 1B).
 *
 * O ator externo só enxerga os clientes onde possui `ClientMembership` e os
 * contratos desses clientes. Nenhum dado da consultoria é exposto aqui: os
 * documentos continuam filtrados em `DocumentService` (apenas estágio CLIENTE).
 */
export class PortalService {
  static async isClientUser(userId: number): Promise<boolean> {
    const actor = await prisma.user.findUnique({
      where: { id: userId },
      select: { isClient: true },
    });
    return actor?.isClient ?? false;
  }

  static async listClientContracts(userId: number): Promise<PortalClientSummary[]> {
    const organizationIds = await findClientMembershipOrganizationIds(userId);
    if (organizationIds.length === 0) return [];

    const summaries = await Promise.all(
      organizationIds.map((organizationId) =>
        runWithTenant({ userId, organizationId }, async () => {
          const memberships = await prisma.clientMembership.findMany({
            where: { userId, client: { organizationId } },
            orderBy: { clientId: 'asc' },
            select: {
              role: true,
              client: {
                select: {
                  id: true,
                  nome: true,
                  cnpj: true,
                  organization: { select: { nome: true, slug: true } },
                  contracts: {
                    orderBy: { createdAt: 'asc' },
                    select: {
                      id: true,
                      codigo: true,
                      nome: true,
                      descricao: true,
                      _count: { select: { documents: true } },
                    },
                  },
                },
              },
            },
          });

          if (memberships.length === 0) return [];

          const contractIds = memberships.flatMap((membership) =>
            membership.client.contracts.map((contract) => contract.id)
          );

          const pendingByContract = new Map<number, number>();
          if (contractIds.length > 0) {
            const pendingDocs = await prisma.document.findMany({
              where: {
                contractId: { in: contractIds },
                revisions: {
                  some: {
                    approvalWorkflows: { some: { stage: 'CLIENTE', status: 'PENDENTE' } },
                  },
                },
              },
              select: { contractId: true },
            });
            for (const doc of pendingDocs) {
              pendingByContract.set(doc.contractId, (pendingByContract.get(doc.contractId) ?? 0) + 1);
            }
          }

          return memberships.map((membership) => ({
            client: {
              id: membership.client.id,
              nome: membership.client.nome,
              cnpj: membership.client.cnpj,
            },
            role: membership.role,
            organization: membership.client.organization,
            contracts: membership.client.contracts.map((contract) => ({
              id: contract.id,
              codigo: contract.codigo,
              nome: contract.nome,
              descricao: contract.descricao,
              totalDocuments: contract._count.documents,
              pendingClientApprovals: pendingByContract.get(contract.id) ?? 0,
            })),
          }));
        })
      )
    );

    return summaries
      .flat()
      .sort((a, b) => a.client.id - b.client.id);
  }
}
