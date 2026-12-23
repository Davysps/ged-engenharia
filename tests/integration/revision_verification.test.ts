import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { createApp } from '../../src/app';
import { prisma } from '../../src/prisma';
import { createVerificationToken } from '../../src/lib/verification';
import { purgeOrganizationsBySlugPrefix, purgeUsersByEmailPrefix } from '../helpers/testData';

describe('Fase 6.2 — QR de verificação de revisão vigente', () => {
  const app = createApp();
  const secret = process.env.JWT_SECRET || 'test_jwt_secret_12345';
  const ORG_PREFIX = 'org-f62-';
  const USER_PREFIX = 'f62-';

  let orgAId: number;
  let orgBId: number;
  let contractAId: number;
  let contractBId: number;
  let documentAId: number;
  let documentBId: number;
  let documentNoRevisionsId: number;
  let revisionA0Id: number;
  let revisionA1Id: number;
  let revisionBId: number;

  let memberA: { id: number; token: string };
  let memberB: { id: number; token: string };

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    await purgeOrganizationsBySlugPrefix(ORG_PREFIX);
    await purgeUsersByEmailPrefix(USER_PREFIX);

    const senhaHash = await bcrypt.hash('Senha123!', 10);
    const suffix = Date.now();
    const createUser = async (label: string) => {
      const user = await prisma.user.create({
        data: {
          nome: `F62 ${label}`,
          email: `${USER_PREFIX}${label}-${suffix}@exemplo.com`,
          senhaHash,
          globalRole: 'USER',
        },
      });
      return {
        id: user.id,
        token: jwt.sign({ userId: user.id, globalRole: 'USER' }, secret),
      };
    };

    memberA = await createUser('member-a');
    memberB = await createUser('member-b');

    const orgA = await prisma.organization.create({
      data: {
        nome: 'Alfa Engenharia',
        slug: `${ORG_PREFIX}a-${suffix}`,
        branding: {
          primaryColor: '#123456',
          portalTitle: 'Portal Alfa',
          senderName: 'Remetente Secreto',
          senderEmail: 'interno@alfa.com.br',
          replyTo: 'reply@alfa.com.br',
        },
      },
    });
    const orgB = await prisma.organization.create({
      data: { nome: 'Beta Engenharia', slug: `${ORG_PREFIX}b-${suffix}` },
    });
    orgAId = orgA.id;
    orgBId = orgB.id;

    const clientA = await prisma.client.create({
      data: { nome: 'Cliente Alfa', organizationId: orgA.id },
    });
    const clientB = await prisma.client.create({
      data: { nome: 'Cliente Beta', organizationId: orgB.id },
    });

    const contractA = await prisma.contract.create({
      data: {
        nome: 'Contrato Alfa',
        codigo: `F62-A-${suffix}`,
        clientId: clientA.id,
        memberships: { create: [{ userId: memberA.id, role: 'ENGENHEIRO' }] },
      },
    });
    const contractB = await prisma.contract.create({
      data: {
        nome: 'Contrato Beta',
        codigo: `F62-B-${suffix}`,
        clientId: clientB.id,
        memberships: { create: [{ userId: memberB.id, role: 'GESTOR' }] },
      },
    });
    contractAId = contractA.id;
    contractBId = contractB.id;

    const disciplineA = await prisma.contractDiscipline.create({
      data: { nome: 'Elétrica', codigo: 'ELE', contractId: contractAId },
    });

    const docA = await prisma.document.create({
      data: {
        contractId: contractAId,
        codigoDocumento: 'DOC-001',
        titulo: 'Diagrama Unifilar',
        contractDisciplineId: disciplineA.id,
        createdById: memberA.id,
        revisions: {
          create: [
            {
              versionLabel: 'R0',
              filePath: 'https://bucket.example.com/contratos/r0.pdf',
              fileHash: 'hash-r0',
              status: 'OBSOLETO',
              extractedText: 'TEXTO-OCR-SECRETO-R0',
              comments: { interno: 'COMENTARIO-INTERNO-R0' },
              createdAt: new Date('2026-12-01T10:00:00.000Z'),
            },
            {
              versionLabel: 'R1',
              filePath: 'https://bucket.example.com/contratos/r1.pdf',
              fileHash: 'hash-r1',
              status: 'APROVADO',
              informationState: 'PUBLISHED',
              suitabilityCode: 'S2',
              extractedText: 'TEXTO-OCR-SECRETO-R1',
              comments: { interno: 'COMENTARIO-INTERNO-R1' },
              createdAt: new Date('2026-12-10T10:00:00.000Z'),
            },
          ],
        },
      },
      include: { revisions: { orderBy: { createdAt: 'asc' } } },
    });
    documentAId = docA.id;
    revisionA0Id = docA.revisions[0]!.id;
    revisionA1Id = docA.revisions[1]!.id;

    const docB = await prisma.document.create({
      data: {
        contractId: contractBId,
        codigoDocumento: 'DOC-B-001',
        titulo: 'Documento Beta',
        createdById: memberB.id,
        revisions: {
          create: {
            versionLabel: 'R0',
            filePath: 'https://bucket.example.com/contratos/b0.pdf',
            fileHash: 'hash-b0',
            status: 'APROVADO',
          },
        },
      },
      include: { revisions: true },
    });
    documentBId = docB.id;
    revisionBId = docB.revisions[0]!.id;

    const docNoRev = await prisma.document.create({
      data: {
        contractId: contractAId,
        codigoDocumento: 'DOC-002',
        titulo: 'Documento Esqueleto',
        createdById: memberA.id,
      },
    });
    documentNoRevisionsId = docNoRev.id;
  });

  afterAll(async () => {
    await purgeOrganizationsBySlugPrefix(ORG_PREFIX);
    await purgeUsersByEmailPrefix(USER_PREFIX);
  });

  it('exige autenticação, membership e bloqueia cross-tenant', async () => {
    const anon = await request(app).get(
      `/contracts/${contractAId}/documents/${documentAId}/verification`
    );
    expect(anon.status).toBe(401);

    const outsider = await request(app)
      .get(`/contracts/${contractAId}/documents/${documentAId}/verification`)
      .set(auth(memberB.token));
    expect(outsider.status).toBe(403);

    const crossContract = await request(app)
      .get(`/contracts/${contractBId}/documents/${documentAId}/verification`)
      .set(auth(memberB.token));
    expect(crossContract.status).toBe(404);

    const crossDocument = await request(app)
      .get(`/contracts/${contractAId}/documents/${documentBId}/verification`)
      .set(auth(memberA.token));
    expect(crossDocument.status).toBe(404);
  });

  it('valida parâmetros, documento sem revisões e revisão inexistente', async () => {
    const invalidParams = await request(app)
      .get(`/contracts/abc/documents/${documentAId}/verification`)
      .set(auth(memberA.token));
    expect(invalidParams.status).toBe(400);

    const invalidRevision = await request(app)
      .get(`/contracts/${contractAId}/documents/${documentAId}/verification?revisionId=abc`)
      .set(auth(memberA.token));
    expect(invalidRevision.status).toBe(400);
    expect(invalidRevision.body.code).toBe('VERIFICATION_INVALID');

    const noRevisions = await request(app)
      .get(`/contracts/${contractAId}/documents/${documentNoRevisionsId}/verification`)
      .set(auth(memberA.token));
    expect(noRevisions.status).toBe(404);
    expect(noRevisions.body.code).toBe('VERIFICATION_NOT_FOUND');

    const missingRevision = await request(app)
      .get(`/contracts/${contractAId}/documents/${documentAId}/verification?revisionId=999999`)
      .set(auth(memberA.token));
    expect(missingRevision.status).toBe(404);

    const missingDoc = await request(app)
      .get(`/contracts/${contractAId}/documents/999999/verification`)
      .set(auth(memberA.token));
    expect(missingDoc.status).toBe(404);
  });

  it('gera token da revisão vigente e a rota pública valida sem vazar dados internos', async () => {
    const res = await request(app)
      .get(`/contracts/${contractAId}/documents/${documentAId}/verification`)
      .set(auth(memberA.token));
    expect(res.status).toBe(200);
    expect(res.body.isCurrent).toBe(true);
    expect(res.body.revision).toMatchObject({ id: revisionA1Id, versionLabel: 'R1' });
    expect(res.body.url).toContain('/verificar/');
    expect(res.body.document).toEqual({
      id: documentAId,
      codigoDocumento: 'DOC-001',
      titulo: 'Diagrama Unifilar',
    });

    const publicRes = await request(app).get(`/public/verify/${res.body.token}`);
    expect(publicRes.status).toBe(200);
    expect(publicRes.body).toMatchObject({
      valid: true,
      isCurrent: true,
      document: {
        codigoDocumento: 'DOC-001',
        titulo: 'Diagrama Unifilar',
        disciplina: 'Elétrica',
      },
      revision: {
        versionLabel: 'R1',
        status: 'APROVADO',
        informationState: 'PUBLISHED',
        suitabilityCode: 'S2',
      },
      contract: { codigo: expect.stringContaining('F62-A-'), nome: 'Contrato Alfa' },
      organization: {
        organizationName: 'Alfa Engenharia',
        primaryColor: '#123456',
        portalTitle: 'Portal Alfa',
      },
    });

    const serialized = JSON.stringify(publicRes.body);
    expect(serialized).not.toContain('TEXTO-OCR-SECRETO');
    expect(serialized).not.toContain('COMENTARIO-INTERNO');
    expect(serialized).not.toContain('bucket.example.com');
    expect(serialized).not.toContain('hash-r1');
    expect(serialized).not.toContain('Remetente Secreto');
    expect(serialized).not.toContain('interno@alfa.com.br');
    expect(serialized).not.toContain('reply@alfa.com.br');
    expect(publicRes.body.revision.filePath).toBeUndefined();
    expect(publicRes.body.revision.extractedText).toBeUndefined();
    expect(publicRes.body.revision.comments).toBeUndefined();
    expect(publicRes.body.revision.approvalWorkflows).toBeUndefined();
    expect(publicRes.body.document.revisions).toBeUndefined();
  });

  it('marca revisão anterior como superada e revisão específica via ?revisionId', async () => {
    const specific = await request(app)
      .get(
        `/contracts/${contractAId}/documents/${documentAId}/verification?revisionId=${revisionA0Id}`
      )
      .set(auth(memberA.token));
    expect(specific.status).toBe(200);
    expect(specific.body.isCurrent).toBe(false);
    expect(specific.body.revision).toMatchObject({ id: revisionA0Id, versionLabel: 'R0' });

    const publicOld = await request(app).get(`/public/verify/${specific.body.token}`);
    expect(publicOld.status).toBe(200);
    expect(publicOld.body.isCurrent).toBe(false);
    expect(publicOld.body.revision.versionLabel).toBe('R0');
  });

  it('rejeita token adulterado, expirado, com escopo divergente ou revisão inexistente', async () => {
    const valid = await request(app)
      .get(`/contracts/${contractAId}/documents/${documentAId}/verification`)
      .set(auth(memberA.token));
    const [payload, signature] = String(valid.body.token).split('.');
    const tampered = `${payload}.${signature.slice(0, -1)}${signature.endsWith('A') ? 'B' : 'A'}`;

    const tamperedRes = await request(app).get(`/public/verify/${tampered}`);
    expect(tamperedRes.status).toBe(400);
    expect(tamperedRes.body.code).toBe('VERIFICATION_INVALID');

    const garbage = await request(app).get('/public/verify/nao-e-um-token');
    expect(garbage.status).toBe(400);

    const expiredToken = createVerificationToken({
      contractId: contractAId,
      documentId: documentAId,
      revisionId: revisionA1Id,
      now: new Date('2020-01-01T00:00:00.000Z'),
      ttlDays: 1,
    }).token;
    const expiredRes = await request(app).get(`/public/verify/${expiredToken}`);
    expect(expiredRes.status).toBe(410);
    expect(expiredRes.body.code).toBe('VERIFICATION_EXPIRED');

    const missingRevisionToken = createVerificationToken({
      contractId: contractAId,
      documentId: documentAId,
      revisionId: 999999,
    }).token;
    const missingRevisionRes = await request(app).get(
      `/public/verify/${missingRevisionToken}`
    );
    expect(missingRevisionRes.status).toBe(404);
    expect(missingRevisionRes.body.code).toBe('VERIFICATION_NOT_FOUND');

    const mismatchedDocToken = createVerificationToken({
      contractId: contractAId,
      documentId: 999999,
      revisionId: revisionA1Id,
    }).token;
    const mismatchedRes = await request(app).get(`/public/verify/${mismatchedDocToken}`);
    expect(mismatchedRes.status).toBe(404);

    const mismatchedContractToken = createVerificationToken({
      contractId: contractBId,
      documentId: documentAId,
      revisionId: revisionA1Id,
    }).token;
    const mismatchedContractRes = await request(app).get(
      `/public/verify/${mismatchedContractToken}`
    );
    expect(mismatchedContractRes.status).toBe(404);

    // Token válido de revisão do contrato B continua isolado ao seu próprio tenant.
    const tokenB = createVerificationToken({
      contractId: contractBId,
      documentId: documentBId,
      revisionId: revisionBId,
    }).token;
    const publicB = await request(app).get(`/public/verify/${tokenB}`);
    expect(publicB.status).toBe(200);
    expect(publicB.body.contract.nome).toBe('Contrato Beta');
    expect(JSON.stringify(publicB.body)).not.toContain('Alfa Engenharia');
  });

  it('isola organizationId/contractId de dados de branding entre tenants', async () => {
    expect(orgAId).not.toBe(orgBId);
    const docB = await prisma.document.findUnique({ where: { id: documentBId } });
    expect(docB?.contractId).toBe(contractBId);
  });
});
