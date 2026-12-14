import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../../src/prisma';
import bcrypt from 'bcrypt';

describe('AuditLog Immutability & Compliance (Phase 4)', () => {
  let userId: number;
  let orgId: number;
  let clientId: number;
  let contractId: number;
  let auditLogId: number;

  beforeAll(async () => {
    const senhaHash = await bcrypt.hash('Senha123!', 10);
    const user = await prisma.user.create({
      data: {
        nome: 'Usuario Auditoria',
        email: `audit-test-${Date.now()}@exemplo.com`,
        senhaHash,
      },
    });
    userId = user.id;

    const org = await prisma.organization.create({
      data: { nome: 'Organizacao Auditoria', slug: `org-audit-${Date.now()}` },
    });
    orgId = org.id;

    const client = await prisma.client.create({
      data: {
        nome: 'Cliente Auditoria',
        organizationId: org.id,
      },
    });
    clientId = client.id;

    const contract = await prisma.contract.create({
      data: {
        nome: 'Contrato Auditoria',
        codigo: `AUDIT-CONT-${Date.now()}`,
        clientId: client.id,
      },
    });
    contractId = contract.id;

    // Criar um registro inicial de auditoria
    const log = await prisma.auditLog.create({
      data: {
        userId,
        contractId,
        action: 'TEST_AUDIT_ACTION',
        entity: 'DOCUMENT',
        entityId: 1,
        details: { info: 'Registro inicial imutável' },
      },
    });
    auditLogId = log.id;
  });

  afterAll(async () => {
    // AuditLog é append-only na aplicação; o teardown usa SQL bruto para limpar o registro do teste.
    if (auditLogId) {
      await prisma.$executeRaw`DELETE FROM "AuditLog" WHERE "id" = ${auditLogId}`;
    }
    if (contractId) {
      await prisma.contract.deleteMany({ where: { id: contractId } });
    }
    if (clientId) {
      await prisma.client.deleteMany({ where: { id: clientId } });
    }
    if (orgId) {
      await prisma.organization.deleteMany({ where: { id: orgId } });
    }
    if (userId) {
      await prisma.user.deleteMany({ where: { id: userId } });
    }
  });

  it('Tentativa de UPDATE em AuditLog deve ser terminantemente bloqueada com erro', async () => {
    await expect(
      prisma.auditLog.update({
        where: { id: auditLogId },
        data: { action: 'MODIFIED_ACTION' },
      })
    ).rejects.toThrow(/Operações de modificação ou exclusão em AuditLog são estritamente proibidas/);
  });

  it('Tentativa de UPDATE MANY em AuditLog deve ser terminantemente bloqueada com erro', async () => {
    await expect(
      prisma.auditLog.updateMany({
        where: { id: auditLogId },
        data: { action: 'MASS_ALTER' },
      })
    ).rejects.toThrow(/Operações de modificação ou exclusão em AuditLog são estritamente proibidas/);
  });

  it('Tentativa de DELETE em AuditLog deve ser terminantemente bloqueada com erro', async () => {
    await expect(
      prisma.auditLog.delete({
        where: { id: auditLogId },
      })
    ).rejects.toThrow(/Operações de modificação ou exclusão em AuditLog são estritamente proibidas/);
  });

  it('Tentativa de DELETE MANY em AuditLog deve ser terminantemente bloqueada com erro', async () => {
    await expect(
      prisma.auditLog.deleteMany({
        where: { id: auditLogId },
      })
    ).rejects.toThrow(/Operações de modificação ou exclusão em AuditLog são estritamente proibidas/);
  });

  it('Leitura e consulta de AuditLog permanecem íntegras', async () => {
    const log = await prisma.auditLog.findUnique({
      where: { id: auditLogId },
    });
    expect(log).not.toBeNull();
    expect(log?.action).toBe('TEST_AUDIT_ACTION');
    expect(log?.entity).toBe('DOCUMENT');
  });
});
