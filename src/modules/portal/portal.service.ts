import { prisma } from '../../prisma';
import { runWithTenant } from '../../lib/tenantContext';
import {
  findClientMembershipOrganizationIds,
  resolveDocumentScope,
  resolveTransmittalRecipientScopeById,
} from '../../lib/db/adminBootstrap';
import { parseStoredChecklist } from '../../lib/approvalChecklist';
import { DocumentService } from '../documents/document.service';
import { AuditService } from '../audit/audit.service';
import { WebhookService } from '../webhooks/webhook.service';
import { sseHub } from './sseHub';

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

export type PortalClientRole = 'CLIENT_ADMIN' | 'CLIENT_REVIEWER' | 'CLIENT_VIEWER';

export interface PortalInboxApprovalItem {
  type: 'CLIENT_APPROVAL';
  id: string;
  approvalId: number;
  contractId: number;
  contractCodigo: string;
  contractNome: string;
  documentId: number;
  codigoDocumento: string;
  titulo: string;
  disciplina: string | null;
  revisionId: number;
  versionLabel: string;
  date: string;
  requestedAt: string;
  dueAt: string | null;
  checklist: { label: string; checked: boolean }[];
  canDecide: boolean;
}

export interface PortalInboxGrdItem {
  type: 'GRD_ACKNOWLEDGMENT';
  id: string;
  recipientId: number;
  transmittalId: number;
  codigo: string;
  assunto: string;
  proposito: string;
  contractId: number;
  contractCodigo: string;
  contractNome: string;
  recipientName: string;
  acknowledgmentDueAt: string | null;
  tokenExpiresAt: string | null;
  date: string;
  documents: { codigoDocumento: string; titulo: string; versionLabel: string }[];
  canAcknowledge: boolean;
}

export type PortalInboxItem = PortalInboxApprovalItem | PortalInboxGrdItem;

export interface PortalInboxResult {
  items: PortalInboxItem[];
  summary: {
    pendingApprovals: number;
    pendingGrdAcknowledgments: number;
  };
  generatedAt: string;
}

export class PortalError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'PortalError';
    this.status = status;
    this.code = code;
  }
}

interface ClientScopeEntry {
  clientId: number;
  clientNome: string;
  role: PortalClientRole;
  organizationId: number;
  contracts: { id: number; codigo: string; nome: string }[];
}

const CLIENT_DECISION_ROLES: PortalClientRole[] = ['CLIENT_ADMIN', 'CLIENT_REVIEWER'];

function canClientDecide(role: PortalClientRole): boolean {
  return CLIENT_DECISION_ROLES.includes(role);
}

export class PortalService {
  static async getActor(userId: number) {
    return prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, isClient: true, email: true, nome: true },
    });
  }

  static async isClientUser(userId: number): Promise<boolean> {
    const actor = await prisma.user.findUnique({
      where: { id: userId },
      select: { isClient: true },
    });
    return actor?.isClient ?? false;
  }

  /** Escopo de clientes/contratos do ator externo, agrupado por organização. */
  private static async getClientScope(userId: number): Promise<ClientScopeEntry[]> {
    const organizationIds = await findClientMembershipOrganizationIds(userId);
    if (organizationIds.length === 0) return [];

    const scopes = await Promise.all(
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
                  contracts: {
                    orderBy: { createdAt: 'asc' },
                    select: { id: true, codigo: true, nome: true },
                  },
                },
              },
            },
          });
          return memberships.map((membership) => ({
            clientId: membership.client.id,
            clientNome: membership.client.nome,
            role: membership.role as PortalClientRole,
            organizationId,
            contracts: membership.client.contracts,
          }));
        })
      )
    );
    return scopes.flat();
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

    return summaries.flat().sort((a, b) => a.client.id - b.client.id);
  }

  /** Contratos que o ator externo pode acompanhar via SSE. */
  static async listClientContractIds(userId: number): Promise<number[]> {
    const scope = await this.getClientScope(userId);
    const ids = new Set<number>();
    for (const entry of scope) {
      for (const contract of entry.contracts) ids.add(contract.id);
    }
    return Array.from(ids);
  }

  /**
   * Caixa de entrada do portal: pendências de análise do cliente (carimbos
   * exclusivamente do estágio CLIENTE) e GRDs com acknowledgment pendente
   * para o e-mail do usuário. Nunca expõe carimbos internos.
   */
  static async listInbox(userId: number): Promise<PortalInboxResult> {
    const actor = await this.getActor(userId);
    if (!actor || !actor.isClient) {
      throw new PortalError(403, 'PORTAL_ONLY_FOR_CLIENTS', 'Este recurso é exclusivo do portal do cliente.');
    }

    const scope = await this.getClientScope(userId);
    const items: PortalInboxItem[] = [];

    const byOrganization = new Map<number, ClientScopeEntry[]>();
    for (const entry of scope) {
      const list = byOrganization.get(entry.organizationId) ?? [];
      list.push(entry);
      byOrganization.set(entry.organizationId, list);
    }

    for (const [organizationId, entries] of byOrganization.entries()) {
      const contractInfo = new Map<
        number,
        { codigo: string; nome: string; role: PortalClientRole; clientId: number }
      >();
      for (const entry of entries) {
        for (const contract of entry.contracts) {
          contractInfo.set(contract.id, {
            codigo: contract.codigo,
            nome: contract.nome,
            role: entry.role,
            clientId: entry.clientId,
          });
        }
      }
      const contractIds = Array.from(contractInfo.keys());
      if (contractIds.length === 0) continue;

      const organizationItems = await runWithTenant({ userId, organizationId }, async () => {
        const collected: PortalInboxItem[] = [];

        const pendingApprovals = await prisma.approvalWorkflow.findMany({
          where: {
            stage: 'CLIENTE',
            status: 'PENDENTE',
            revision: { document: { contractId: { in: contractIds } } },
          },
          orderBy: { requestedAt: 'desc' },
          select: {
            id: true,
            requestedAt: true,
            dueAt: true,
            checklist: true,
            revision: {
              select: {
                id: true,
                versionLabel: true,
                document: {
                  select: {
                    id: true,
                    codigoDocumento: true,
                    titulo: true,
                    contractId: true,
                    contractDiscipline: { select: { nome: true } },
                  },
                },
              },
            },
          },
        });

        for (const approval of pendingApprovals) {
          const contract = contractInfo.get(approval.revision.document.contractId);
          if (!contract) continue;
          collected.push({
            type: 'CLIENT_APPROVAL',
            id: `approval-${approval.id}`,
            approvalId: approval.id,
            contractId: approval.revision.document.contractId,
            contractCodigo: contract.codigo,
            contractNome: contract.nome,
            documentId: approval.revision.document.id,
            codigoDocumento: approval.revision.document.codigoDocumento,
            titulo: approval.revision.document.titulo,
            disciplina: approval.revision.document.contractDiscipline?.nome ?? null,
            revisionId: approval.revision.id,
            versionLabel: approval.revision.versionLabel,
            date: approval.requestedAt.toISOString(),
            requestedAt: approval.requestedAt.toISOString(),
            dueAt: approval.dueAt ? approval.dueAt.toISOString() : null,
            checklist: parseStoredChecklist(approval.checklist).map((item) => ({
              label: item.label,
              checked: item.checked,
            })),
            canDecide: canClientDecide(contract.role),
          });
        }

        if (actor.email) {
          const pendingGrds = await prisma.transmittalRecipient.findMany({
            where: {
              status: 'PENDENTE',
              email: { equals: actor.email, mode: 'insensitive' },
              transmittal: { contractId: { in: contractIds } },
            },
            orderBy: { createdAt: 'desc' },
            select: {
              id: true,
              nome: true,
              createdAt: true,
              tokenExpiresAt: true,
              transmittal: {
                select: {
                  id: true,
                  codigo: true,
                  assunto: true,
                  proposito: true,
                  contractId: true,
                  acknowledgmentDueAt: true,
                  items: {
                    orderBy: { id: 'asc' },
                    select: { codigoDocumento: true, titulo: true, versionLabel: true },
                  },
                },
              },
            },
          });

          for (const recipient of pendingGrds) {
            const contract = contractInfo.get(recipient.transmittal.contractId);
            if (!contract) continue;
            collected.push({
              type: 'GRD_ACKNOWLEDGMENT',
              id: `grd-${recipient.id}`,
              recipientId: recipient.id,
              transmittalId: recipient.transmittal.id,
              codigo: recipient.transmittal.codigo,
              assunto: recipient.transmittal.assunto,
              proposito: recipient.transmittal.proposito,
              contractId: recipient.transmittal.contractId,
              contractCodigo: contract.codigo,
              contractNome: contract.nome,
              recipientName: recipient.nome,
              acknowledgmentDueAt: recipient.transmittal.acknowledgmentDueAt
                ? recipient.transmittal.acknowledgmentDueAt.toISOString()
                : null,
              tokenExpiresAt: recipient.tokenExpiresAt ? recipient.tokenExpiresAt.toISOString() : null,
              date: recipient.createdAt.toISOString(),
              documents: recipient.transmittal.items.map((item) => ({
                codigoDocumento: item.codigoDocumento ?? '',
                titulo: item.titulo ?? '',
                versionLabel: item.versionLabel ?? '',
              })),
              canAcknowledge: canClientDecide(contract.role),
            });
          }
        }

        return collected;
      });

      items.push(...organizationItems);
    }

    items.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

    return {
      items,
      summary: {
        pendingApprovals: items.filter((item) => item.type === 'CLIENT_APPROVAL').length,
        pendingGrdAcknowledgments: items.filter((item) => item.type === 'GRD_ACKNOWLEDGMENT').length,
      },
      generatedAt: new Date().toISOString(),
    };
  }

  /**
   * Revisão de documento no portal: retorna o documento somente se o ator
   * externo tem ClientMembership no cliente dono e o documento tem carimbo
   * CLIENTE. O DocumentService já sanitiza os carimbos internos.
   */
  static async getPortalDocument(userId: number, documentId: number) {
    const actor = await this.getActor(userId);
    if (!actor || !actor.isClient) {
      throw new PortalError(403, 'PORTAL_ONLY_FOR_CLIENTS', 'Este recurso é exclusivo do portal do cliente.');
    }

    const scope = await resolveDocumentScope(documentId);
    if (!scope) return null;

    return runWithTenant(
      { userId, contractId: scope.contractId, organizationId: scope.organizationId },
      async () => {
        const membership = await prisma.clientMembership.findFirst({
          where: { clientId: scope.clientId, userId },
          select: { role: true },
        });
        if (!membership) return null;

        const document = await DocumentService.findDocumentById(documentId, userId, { isClient: true });
        if (!document) return null;

        return {
          ...document,
          clientRole: membership.role as PortalClientRole,
        };
      }
    );
  }

  /**
   * Ciência de recebimento de GRD pelo portal (destinatário cujo e-mail
   * coincide com o do usuário autenticado e com papel de decisão).
   */
  static async acknowledgeGrdRecipient(
    userId: number,
    recipientId: number,
    input: { nome?: string | undefined; note?: string | null | undefined },
    ipAddress: string | null
  ) {
    const actor = await this.getActor(userId);
    if (!actor || !actor.isClient) {
      throw new PortalError(403, 'PORTAL_ONLY_FOR_CLIENTS', 'Este recurso é exclusivo do portal do cliente.');
    }

    const scope = await resolveTransmittalRecipientScopeById(recipientId);
    if (!scope) {
      throw new PortalError(404, 'ACK_LINK_NOT_FOUND', 'Destinatário de GRD não encontrado.');
    }

    return runWithTenant(
      { userId, contractId: scope.contractId, organizationId: scope.organizationId },
      async () => {
        const membership = await prisma.clientMembership.findFirst({
          where: { userId, client: { contracts: { some: { id: scope.contractId } } } },
          select: { role: true },
        });
        if (!membership) {
          throw new PortalError(403, 'CLIENT_MEMBERSHIP_REQUIRED', 'Acesso negado: você não é membro deste cliente.');
        }
        const role = membership.role as PortalClientRole;
        if (!canClientDecide(role)) {
          throw new PortalError(
            403,
            'CLIENT_VIEWER_READ_ONLY',
            'Seu perfil no portal é somente leitura; não é permitido confirmar recebimento.'
          );
        }

        const recipient = await prisma.transmittalRecipient.findUnique({
          where: { id: recipientId },
          select: {
            id: true,
            nome: true,
            email: true,
            status: true,
            tokenExpiresAt: true,
            viewedAt: true,
            transmittalId: true,
            transmittal: { select: { codigo: true, assunto: true, contractId: true } },
          },
        });
        if (!recipient) {
          throw new PortalError(404, 'ACK_LINK_NOT_FOUND', 'Destinatário de GRD não encontrado.');
        }
        if (!recipient.email || !actor.email || recipient.email.toLowerCase() !== actor.email.toLowerCase()) {
          throw new PortalError(
            403,
            'ACK_RECIPIENT_MISMATCH',
            'Este recebimento pertence a outro destinatário.'
          );
        }
        if (recipient.status === 'CONFIRMADO') {
          throw new PortalError(409, 'ACK_ALREADY_CONFIRMED', 'Este recebimento já foi confirmado.');
        }
        if (recipient.status === 'REVOGADO') {
          throw new PortalError(410, 'ACK_LINK_REVOKED', 'Link de acknowledgment revogado.');
        }

        const now = new Date();
        if (recipient.status === 'EXPIRADO' || (recipient.tokenExpiresAt && recipient.tokenExpiresAt < now)) {
          if (recipient.status === 'PENDENTE') {
            const expired = await prisma.transmittalRecipient.updateMany({
              where: { id: recipient.id, status: 'PENDENTE' },
              data: { status: 'EXPIRADO' },
            });
            if (expired.count > 0) {
              await prisma.transmittalDistributionLog.create({
                data: {
                  transmittalId: recipient.transmittalId,
                  recipientId: recipient.id,
                  action: 'EXPIRED',
                  ipAddress,
                  details: {
                    tokenExpiresAt: recipient.tokenExpiresAt?.toISOString() ?? null,
                    via: 'PORTAL',
                  },
                },
              });
            }
          }
          throw new PortalError(410, 'ACK_LINK_EXPIRED', 'Prazo para confirmação expirado.');
        }

        const acknowledgmentName = input.nome?.trim() || recipient.nome;
        const acknowledgmentNote = input.note?.trim() || null;

        const confirmed = await prisma.$transaction(async (tx) => {
          const updated = await tx.transmittalRecipient.updateMany({
            where: { id: recipient.id, status: 'PENDENTE' },
            data: {
              status: 'CONFIRMADO',
              acknowledgedAt: now,
              acknowledgmentName,
              acknowledgmentIp: ipAddress,
              acknowledgmentNote,
              viewedAt: recipient.viewedAt ?? now,
            },
          });
          if (updated.count === 0) return null;

          await tx.transmittalDistributionLog.create({
            data: {
              transmittalId: recipient.transmittalId,
              recipientId: recipient.id,
              action: 'ACKNOWLEDGED',
              ipAddress,
              details: {
                acknowledgmentName,
                note: acknowledgmentNote,
                via: 'PORTAL',
              },
            },
          });

          return tx.transmittalRecipient.findUnique({
            where: { id: recipient.id },
            select: {
              id: true,
              nome: true,
              email: true,
              organizacao: true,
              tipo: true,
              status: true,
              tokenExpiresAt: true,
              viewedAt: true,
              acknowledgedAt: true,
              acknowledgmentName: true,
              acknowledgmentIp: true,
              acknowledgmentNote: true,
            },
          });
        });

        if (!confirmed) {
          throw new PortalError(409, 'ACK_ALREADY_CONFIRMED', 'Este recebimento já foi confirmado.');
        }

        AuditService.log({
          userId,
          contractId: scope.contractId,
          action: 'ACKNOWLEDGE_GRD',
          entity: 'TransmittalRecipient',
          entityId: recipient.id,
          details: {
            transmittalId: recipient.transmittalId,
            codigo: recipient.transmittal.codigo,
            via: 'PORTAL',
          },
          ipAddress,
        });

        await WebhookService.emitEventSafe(scope.contractId, 'grd.acknowledged', {
          transmittalId: recipient.transmittalId,
          codigo: recipient.transmittal.codigo,
          recipientId: recipient.id,
          recipientEmail: recipient.email,
          acknowledgmentName,
          acknowledgedAt: now.toISOString(),
          via: 'PORTAL',
        });

        sseHub.publishToContract(scope.contractId, 'inbox.updated', {
          type: 'GRD_ACKNOWLEDGED',
          transmittalId: recipient.transmittalId,
          codigo: recipient.transmittal.codigo,
          recipientId: recipient.id,
        });

        return {
          recipient: confirmed,
          transmittal: {
            codigo: recipient.transmittal.codigo,
            assunto: recipient.transmittal.assunto,
          },
        };
      }
    );
  }
}
