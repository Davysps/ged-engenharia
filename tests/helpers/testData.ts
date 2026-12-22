import { Prisma } from '@prisma/client';
import { prisma } from '../../src/prisma';

/**
 * Limpeza de dados de teste em banco compartilhado.
 *
 * O CI roda os testes de integração contra um banco Neon persistente. Se uma
 * execução anterior falhou no meio, sobram organizações/clientes/contratos que
 * quebram contagens e violam FKs (RESTRICT) na limpeza seguinte. Estas funções
 * removem tudo que pertence a um prefixo de slug/e-mail antes e depois de cada
 * suíte, mantendo o banco de teste auto-recuperável.
 */
export async function purgeOrganizationsBySlugPrefix(prefix: string): Promise<void> {
  const organizations = await prisma.organization.findMany({
    where: { slug: { startsWith: prefix } },
    select: { id: true },
  });
  const organizationIds = organizations.map((org) => org.id);
  if (organizationIds.length === 0) return;

  const clients = await prisma.client.findMany({
    where: { organizationId: { in: organizationIds } },
    select: { id: true },
  });
  const clientIds = clients.map((client) => client.id);

  if (clientIds.length > 0) {
    const contracts = await prisma.contract.findMany({
      where: { clientId: { in: clientIds } },
      select: { id: true },
    });
    const contractIds = contracts.map((contract) => contract.id);

    if (contractIds.length > 0) {
      // AuditLog tem FK RESTRICT e é append-only na aplicação; aqui é teardown de teste.
      await prisma.$executeRaw`DELETE FROM "AuditLog" WHERE "contractId" IN (${Prisma.join(contractIds)})`;
      await prisma.webhookDelivery.deleteMany({ where: { contractId: { in: contractIds } } });
      await prisma.outboundWebhook.deleteMany({ where: { contractId: { in: contractIds } } });
      await prisma.emailOutbox.deleteMany({ where: { contractId: { in: contractIds } } });
      await prisma.aiExtractionSuggestion.deleteMany({ where: { contractId: { in: contractIds } } });
      await prisma.documentChunk.deleteMany({ where: { contractId: { in: contractIds } } });
      await prisma.aiUsageLog.deleteMany({ where: { contractId: { in: contractIds } } });
      await prisma.contractMembership.deleteMany({ where: { contractId: { in: contractIds } } });
      // Transmittals/GRDs têm FK RESTRICT com Contract e itens com Revision.
      // Destinatários e logs de distribuição caem por ON DELETE CASCADE.
      await prisma.transmittal.deleteMany({ where: { contractId: { in: contractIds } } });
      // WorkflowTemplate has RESTRICT FK to Contract/User (stages cascade on delete)
      await prisma.workflowTemplate.deleteMany({ where: { contractId: { in: contractIds } } });
      // Documents have FK (RESTRICT) to DocumentType/Contract — must delete first
      await prisma.document.deleteMany({ where: { contractId: { in: contractIds } } });
      // DocumentType has RESTRICT FK to Contract (fields cascade on delete)
      await prisma.documentType.deleteMany({ where: { contractId: { in: contractIds } } });
      // ContractDiscipline has RESTRICT FK to Contract — must delete before contracts
      await prisma.contractDiscipline.deleteMany({ where: { contractId: { in: contractIds } } });
      await prisma.contract.deleteMany({ where: { id: { in: contractIds } } });
    }

    await prisma.clientMembership.deleteMany({ where: { clientId: { in: clientIds } } });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  }

  await prisma.emailOutbox.deleteMany({ where: { organizationId: { in: organizationIds } } });
  await prisma.subscription.deleteMany({ where: { organizationId: { in: organizationIds } } });
  await prisma.organizationInvitation.deleteMany({ where: { organizationId: { in: organizationIds } } });
  await prisma.organizationMembership.deleteMany({ where: { organizationId: { in: organizationIds } } });
  await prisma.organization.deleteMany({ where: { id: { in: organizationIds } } });
}

export async function purgeUsersByEmailPrefix(prefix: string): Promise<void> {
  const users = await prisma.user.findMany({
    where: { email: { startsWith: prefix } },
    select: { id: true },
  });
  const userIds = users.map((user) => user.id);
  if (userIds.length === 0) return;

  await prisma.outboundWebhook.deleteMany({ where: { createdById: { in: userIds } } });
  await prisma.emailOutbox.deleteMany({ where: { toEmail: { startsWith: prefix } } });
  await prisma.contractMembership.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.clientMembership.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.workflowTemplate.deleteMany({ where: { createdById: { in: userIds } } });
  await prisma.organizationMembership.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
}
