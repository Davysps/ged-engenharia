import { adminPrisma } from './adminPool';

/**
 * Resoluções estreitas de escopo para o bootstrap de RLS (DEC-023).
 *
 * Cada função devolve apenas os IDs necessários para montar o contexto de
 * tenant (organizationId/contractId). Nenhuma delas concede acesso: a
 * autorização continua sendo feita pelos services/middlewares já existentes
 * com o client sujeito ao RLS.
 */

export interface ContractScope {
  contractId: number;
  organizationId: number;
}

export interface ContractClientScope extends ContractScope {
  clientId: number;
}

export interface DocumentScope extends ContractScope {
  documentId: number;
  clientId: number;
}

export interface TimeLogScope extends ContractScope {
  documentId: number;
  timeLogId: number;
}

export async function resolveContractScope(contractId: number): Promise<ContractScope | null> {
  if (!Number.isInteger(contractId) || contractId <= 0) return null;
  const contract = await adminPrisma.contract.findUnique({
    where: { id: contractId },
    select: { id: true, client: { select: { organizationId: true } } },
  });
  if (!contract) return null;
  return { contractId: contract.id, organizationId: contract.client.organizationId };
}

export async function resolveContractClientScope(
  contractId: number
): Promise<ContractClientScope | null> {
  if (!Number.isInteger(contractId) || contractId <= 0) return null;
  const contract = await adminPrisma.contract.findUnique({
    where: { id: contractId },
    select: { id: true, clientId: true, client: { select: { organizationId: true } } },
  });
  if (!contract) return null;
  return {
    contractId: contract.id,
    clientId: contract.clientId,
    organizationId: contract.client.organizationId,
  };
}

export async function resolveApprovalClientScope(
  approvalId: number
): Promise<ContractClientScope | null> {
  if (!Number.isInteger(approvalId) || approvalId <= 0) return null;
  const workflow = await adminPrisma.approvalWorkflow.findUnique({
    where: { id: approvalId },
    select: {
      revision: {
        select: {
          document: {
            select: {
              contractId: true,
              contract: {
                select: { clientId: true, client: { select: { organizationId: true } } },
              },
            },
          },
        },
      },
    },
  });
  if (!workflow) return null;
  const contract = workflow.revision.document.contract;
  return {
    contractId: workflow.revision.document.contractId,
    clientId: contract.clientId,
    organizationId: contract.client.organizationId,
  };
}

export async function resolveDocumentScope(documentId: number): Promise<DocumentScope | null> {
  if (!Number.isInteger(documentId) || documentId <= 0) return null;
  const document = await adminPrisma.document.findUnique({
    where: { id: documentId },
    select: {
      id: true,
      contractId: true,
      contract: {
        select: {
          clientId: true,
          client: { select: { organizationId: true } },
        },
      },
    },
  });
  if (!document) return null;
  return {
    documentId: document.id,
    contractId: document.contractId,
    clientId: document.contract.clientId,
    organizationId: document.contract.client.organizationId,
  };
}

export async function resolveApprovalScope(approvalId: number): Promise<ContractScope | null> {
  if (!Number.isInteger(approvalId) || approvalId <= 0) return null;
  const workflow = await adminPrisma.approvalWorkflow.findUnique({
    where: { id: approvalId },
    select: {
      revision: {
        select: {
          document: {
            select: {
              contractId: true,
              contract: { select: { client: { select: { organizationId: true } } } },
            },
          },
        },
      },
    },
  });
  if (!workflow) return null;
  const contract = workflow.revision.document.contract;
  return {
    contractId: workflow.revision.document.contractId,
    organizationId: contract.client.organizationId,
  };
}

export async function resolveTransmittalScope(transmittalId: number): Promise<ContractScope | null> {
  if (!Number.isInteger(transmittalId) || transmittalId <= 0) return null;
  const transmittal = await adminPrisma.transmittal.findUnique({
    where: { id: transmittalId },
    select: {
      id: true,
      contractId: true,
      contract: { select: { client: { select: { organizationId: true } } } },
    },
  });
  if (!transmittal) return null;
  return {
    contractId: transmittal.contractId,
    organizationId: transmittal.contract.client.organizationId,
  };
}

export interface TransmittalRecipientScope extends ContractScope {
  transmittalId: number;
  recipientId: number;
}

/** Resolve o escopo de tenant de um link público de acknowledgment de GRD. */
export async function resolveTransmittalRecipientScope(
  tokenHash: string
): Promise<TransmittalRecipientScope | null> {
  if (!tokenHash) return null;
  const recipient = await adminPrisma.transmittalRecipient.findUnique({
    where: { tokenHash },
    select: {
      id: true,
      transmittalId: true,
      transmittal: {
        select: {
          contractId: true,
          contract: { select: { client: { select: { organizationId: true } } } },
        },
      },
    },
  });
  if (!recipient) return null;
  return {
    recipientId: recipient.id,
    transmittalId: recipient.transmittalId,
    contractId: recipient.transmittal.contractId,
    organizationId: recipient.transmittal.contract.client.organizationId,
  };
}

/** Resolve o escopo de tenant de um destinatário de GRD acessado pelo portal (id interno). */
export async function resolveTransmittalRecipientScopeById(
  recipientId: number
): Promise<TransmittalRecipientScope | null> {
  if (!Number.isInteger(recipientId) || recipientId <= 0) return null;
  const recipient = await adminPrisma.transmittalRecipient.findUnique({
    where: { id: recipientId },
    select: {
      id: true,
      transmittalId: true,
      transmittal: {
        select: {
          contractId: true,
          contract: { select: { clientId: true, client: { select: { organizationId: true } } } },
        },
      },
    },
  });
  if (!recipient) return null;
  return {
    recipientId: recipient.id,
    transmittalId: recipient.transmittalId,
    contractId: recipient.transmittal.contractId,
    organizationId: recipient.transmittal.contract.client.organizationId,
  };
}

export async function resolveTimeLogScope(timeLogId: number): Promise<TimeLogScope | null> {
  if (!Number.isInteger(timeLogId) || timeLogId <= 0) return null;
  const timeLog = await adminPrisma.timeLog.findUnique({
    where: { id: timeLogId },
    select: {
      id: true,
      documentId: true,
      document: {
        select: {
          contractId: true,
          contract: { select: { client: { select: { organizationId: true } } } },
        },
      },
    },
  });
  if (!timeLog || !timeLog.document || timeLog.documentId === null) return null;
  return {
    timeLogId: timeLog.id,
    documentId: timeLog.documentId,
    contractId: timeLog.document.contractId,
    organizationId: timeLog.document.contract.client.organizationId,
  };
}

export async function resolveClientInvitationOrganizationId(
  tokenHash: string
): Promise<number | null> {
  const invitation = await adminPrisma.clientInvitation.findUnique({
    where: { tokenHash },
    select: { client: { select: { organizationId: true } } },
  });
  return invitation?.client.organizationId ?? null;
}

export async function resolveOrganizationInvitationOrganizationId(
  tokenHash: string
): Promise<number | null> {
  const invitation = await adminPrisma.organizationInvitation.findUnique({
    where: { tokenHash },
    select: { organizationId: true },
  });
  return invitation?.organizationId ?? null;
}

/** Organizações em que o usuário tem `OrganizationMembership`. */
export async function findUserOrganizationIds(userId: number): Promise<number[]> {
  const rows = await adminPrisma.organizationMembership.findMany({
    where: { userId },
    select: { organizationId: true },
  });
  return Array.from(new Set(rows.map((row) => row.organizationId)));
}

/** Organizações alcançadas por contratos em que o usuário é membro. */
export async function findContractMembershipOrganizationIds(userId: number): Promise<number[]> {
  const rows = await adminPrisma.contractMembership.findMany({
    where: { userId },
    select: { contract: { select: { client: { select: { organizationId: true } } } } },
  });
  const ids = rows.map((row) => row.contract.client.organizationId);
  return Array.from(new Set(ids));
}

/** Organizações alcançadas pelos clientes em que o usuário é membro do portal. */
export async function findClientMembershipOrganizationIds(userId: number): Promise<number[]> {
  const rows = await adminPrisma.clientMembership.findMany({
    where: { userId },
    select: { client: { select: { organizationId: true } } },
  });
  const ids = rows.map((row) => row.client.organizationId);
  return Array.from(new Set(ids));
}

export interface UserMembershipInfo {
  id: number;
  isClient: boolean;
  hasOrganizationMembership: boolean;
}

/**
 * Dados mínimos do usuário para decidir se ele é do time interno (possui
 * `OrganizationMembership` em qualquer organização) antes de vinculá-lo ao
 * portal do cliente. A checagem é global de propósito; sob RLS o pool da
 * aplicação só enxergaria a organização ativa.
 */
export async function findUserMembershipInfoByEmail(
  email: string
): Promise<UserMembershipInfo | null> {
  const user = await adminPrisma.user.findUnique({
    where: { email },
    select: {
      id: true,
      isClient: true,
      _count: { select: { organizationMemberships: true } },
    },
  });
  if (!user) return null;
  return {
    id: user.id,
    isClient: user.isClient,
    hasOrganizationMembership: user._count.organizationMemberships > 0,
  };
}

export async function userHasOrganizationMembership(userId: number): Promise<boolean> {
  const membership = await adminPrisma.organizationMembership.findFirst({
    where: { userId },
    select: { id: true },
  });
  return membership !== null;
}

export interface PublicOrganizationBrandingScope {
  id: number;
  nome: string;
  slug: string;
  branding: unknown;
}

/**
 * Resolução pública por slug para white-label (login/portal). Retorna apenas
 * organizações ativas e os campos necessários para a marca pública.
 */
export async function resolveActiveOrganizationBrandingBySlug(
  slug: string
): Promise<PublicOrganizationBrandingScope | null> {
  const normalized = slug.trim().toLowerCase();
  if (!/^[a-z0-9-]{2,50}$/.test(normalized)) return null;
  const organization = await adminPrisma.organization.findUnique({
    where: { slug: normalized },
    select: { id: true, nome: true, slug: true, ativo: true, branding: true },
  });
  if (!organization || !organization.ativo) return null;
  return {
    id: organization.id,
    nome: organization.nome,
    slug: organization.slug,
    branding: organization.branding,
  };
}
