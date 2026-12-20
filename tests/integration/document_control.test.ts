import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { createApp } from '../../src/app';
import { prisma } from '../../src/prisma';
import { purgeOrganizationsBySlugPrefix, purgeUsersByEmailPrefix } from '../helpers/testData';

// Evita disparar mensagens reais para a fila SQS durante os testes locais.
// Em CI a variável já não é definida e sendToOcrQueue retorna sem efeito.
const originalSqsQueueUrl = process.env.AWS_SQS_OCR_QUEUE_URL;
process.env.AWS_SQS_OCR_QUEUE_URL = '';

describe('Document Control 2.0 — Revision Enhancements (Fase 3.3)', () => {
  const app = createApp();
  const secret = process.env.JWT_SECRET || 'test_jwt_secret_12345';
  const ORG_PREFIX = 'org-docctrl-';
  const USER_PREFIX = 'docctrl-';

  let contractAId: number;
  let contractBId: number;
  let typeAId: number;
  let typeBId: number;
  let typeInactiveId: number;
  let discAId: number;

  let gestorA: { id: number; token: string };
  let coordA: { id: number; token: string };
  let engA: { id: number; token: string };
  let leitorA: { id: number; token: string };
  let gestorB: { id: number; token: string };
  let clientA: { id: number; token: string };

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  const createDocWithRevision = async (params: {
    codigo: string;
    status: 'EM_REVISAO' | 'APROVADO' | 'OBSOLETO';
    approval?: { stage: 'CLIENTE' | 'VERIFICACAO'; status: 'PENDENTE' | 'APROVADO' };
    documentTypeId?: number | null;
  }) => {
    return prisma.document.create({
      data: {
        contractId: contractAId,
        codigoDocumento: params.codigo,
        titulo: `Documento ${params.codigo}`,
        documentTypeId: params.documentTypeId ?? null,
        createdById: gestorA.id,
        revisions: {
          create: {
            versionLabel: 'R0',
            filePath: `https://bucket.example.com/contratos/${params.codigo}.pdf`,
            fileHash: `hash-${params.codigo}`,
            status: params.status,
            ...(params.approval
              ? {
                  approvalWorkflows: {
                    create: {
                      requesterId: gestorA.id,
                      stage: params.approval.stage,
                      status: params.approval.status,
                    },
                  },
                }
              : {}),
          },
        },
      },
      include: { revisions: true },
    });
  };

  beforeAll(async () => {
    await purgeOrganizationsBySlugPrefix(ORG_PREFIX);
    await purgeUsersByEmailPrefix(USER_PREFIX);

    const senhaHash = await bcrypt.hash('Senha123!', 10);
    const suffix = Date.now();

    const createUser = async (label: string, isClient = false) => {
      const user = await prisma.user.create({
        data: {
          nome: `DocCtrl ${label}`,
          email: `${USER_PREFIX}${label}-${suffix}@exemplo.com`,
          senhaHash,
          globalRole: 'USER',
          isClient,
        },
      });
      return {
        id: user.id,
        token: jwt.sign({ userId: user.id, globalRole: 'USER' }, secret),
      };
    };

    gestorA = await createUser('gestor-a');
    coordA = await createUser('coord-a');
    engA = await createUser('eng-a');
    leitorA = await createUser('leitor-a');
    gestorB = await createUser('gestor-b');
    clientA = await createUser('client-a', true);

    const orgA = await prisma.organization.create({
      data: { nome: 'Org DocCtrl A', slug: `${ORG_PREFIX}a-${suffix}` },
    });
    const orgB = await prisma.organization.create({
      data: { nome: 'Org DocCtrl B', slug: `${ORG_PREFIX}b-${suffix}` },
    });
    const clientAId = (
      await prisma.client.create({
        data: { nome: 'Cliente DocCtrl A', organizationId: orgA.id },
      })
    ).id;
    const clientB = await prisma.client.create({
      data: { nome: 'Cliente DocCtrl B', organizationId: orgB.id },
    });

    await prisma.clientMembership.create({
      data: { clientId: clientAId, userId: clientA.id, role: 'CLIENT_REVIEWER' },
    });

    const contractA = await prisma.contract.create({
      data: {
        nome: 'Contrato DocCtrl A',
        codigo: `DC-A-${suffix}`,
        clientId: clientAId,
        memberships: {
          create: [
            { userId: gestorA.id, role: 'GESTOR' },
            { userId: coordA.id, role: 'COORDENADOR' },
            { userId: engA.id, role: 'ENGENHEIRO' },
            { userId: leitorA.id, role: 'LEITOR' },
          ],
        },
      },
    });
    contractAId = contractA.id;

    const contractB = await prisma.contract.create({
      data: {
        nome: 'Contrato DocCtrl B',
        codigo: `DC-B-${suffix}`,
        clientId: clientB.id,
        memberships: { create: [{ userId: gestorB.id, role: 'GESTOR' }] },
      },
    });
    contractBId = contractB.id;

    const discA = await prisma.contractDiscipline.create({
      data: { contractId: contractAId, nome: 'Mecânica', codigo: 'MEC' },
    });
    discAId = discA.id;

    const typeA = await prisma.documentType.create({
      data: {
        contractId: contractAId,
        nome: 'Planta',
        codigo: 'PLT',
        numberingPattern: '{DISC}-{TIPO}-{SEQ:04d}',
        format: 'A1',
        fields: {
          create: [
            {
              nome: 'Sistema',
              key: 'sistema',
              tipo: 'enum',
              obrigatorio: true,
              opcoes: ['Água', 'Esgoto'],
              ordem: 1,
            },
            {
              nome: 'Área',
              key: 'area',
              tipo: 'number',
              obrigatorio: false,
              opcoes: [],
              ordem: 2,
            },
          ],
        },
      },
    });
    typeAId = typeA.id;

    const typeB = await prisma.documentType.create({
      data: {
        contractId: contractBId,
        nome: 'Planta B',
        codigo: 'PLT',
        numberingPattern: '{TIPO}-{SEQ:03d}',
      },
    });
    typeBId = typeB.id;

    const typeInactive = await prisma.documentType.create({
      data: {
        contractId: contractAId,
        nome: 'Inativo',
        codigo: 'INA',
        numberingPattern: '{TIPO}-{SEQ:04d}',
        isActive: false,
      },
    });
    typeInactiveId = typeInactive.id;
  });

  afterAll(async () => {
    await purgeOrganizationsBySlugPrefix(ORG_PREFIX);
    await purgeUsersByEmailPrefix(USER_PREFIX);
    if (originalSqsQueueUrl === undefined) {
      delete process.env.AWS_SQS_OCR_QUEUE_URL;
    } else {
      process.env.AWS_SQS_OCR_QUEUE_URL = originalSqsQueueUrl;
    }
  });

  it('cria documento com numeração automática, metadados dinâmicos e campos ISO 19650', async () => {
    const create = await request(app)
      .post('/documents/upload')
      .set(auth(gestorA.token))
      .send({
        contractId: contractAId,
        titulo: 'Planta de Água',
        documentTypeId: typeAId,
        contractDisciplineId: discAId,
        metadata: { sistema: 'Água', area: 120.5 },
        format: 'A1',
        informationState: 'SHARED',
        suitabilityCode: 'S2',
        classification: 'RESTRITO',
        pageCount: 3,
        thumbnailUrl: 'https://cdn.example.com/thumb.png',
        originalFileName: 'planta-agua.pdf',
        convertedFrom: 'dwg',
        fileKey: 'contratos/planta-agua.pdf',
      });

    expect(create.status).toBe(201);
    expect(create.body.codigoDocumento).toBe('MEC-PLT-0001');
    expect(create.body.documentTypeId).toBe(typeAId);
    expect(create.body.contractDisciplineId).toBe(discAId);
    expect(create.body.metadata).toEqual({ sistema: 'Água', area: 120.5 });
    expect(create.body.revisions).toHaveLength(1);

    const revision = create.body.revisions[0];
    expect(revision.versionLabel).toBe('R0');
    expect(revision.informationState).toBe('SHARED');
    expect(revision.suitabilityCode).toBe('S2');
    expect(revision.classification).toBe('RESTRITO');
    expect(revision.format).toBe('A1');
    expect(revision.pageCount).toBe(3);
    expect(revision.thumbnailUrl).toBe('https://cdn.example.com/thumb.png');
    expect(revision.originalFileName).toBe('planta-agua.pdf');
    expect(revision.convertedFrom).toBe('dwg');

    // Segunda subida do mesmo tipo/disciplina incrementa a sequência.
    const second = await request(app)
      .post('/documents/upload')
      .set(auth(gestorA.token))
      .send({
        contractId: contractAId,
        titulo: 'Planta de Esgoto',
        documentTypeId: typeAId,
        contractDisciplineId: discAId,
        metadata: { sistema: 'Esgoto' },
        fileKey: 'contratos/planta-esgoto.pdf',
      });
    expect(second.status).toBe(201);
    expect(second.body.codigoDocumento).toBe('MEC-PLT-0002');
    // Sem format explícito herda o formato padrão do DocumentType (A1).
    expect(second.body.revisions[0].format).toBe('A1');
    // Defaults ISO 19650.
    expect(second.body.revisions[0].informationState).toBe('WIP');
    expect(second.body.revisions[0].suitabilityCode).toBe('S1');
    expect(second.body.revisions[0].classification).toBeNull();

    // Detalhe retorna tipo de documento com campos dinâmicos e revisão.
    const detail = await request(app)
      .get(`/documents/${create.body.id}`)
      .set(auth(gestorA.token));
    expect(detail.status).toBe(200);
    expect(detail.body.documentType.id).toBe(typeAId);
    expect(detail.body.documentType.fields.map((f: { key: string }) => f.key)).toEqual([
      'sistema',
      'area',
    ]);
    expect(detail.body.revisions[0].informationState).toBe('SHARED');
  });

  it('cria documento casca (sem arquivo) com código automático e metadados válidos', async () => {
    // Sem disciplina → token {DISC} usa fallback "GERAL".
    const shell = await request(app)
      .post('/documents/upload')
      .set(auth(gestorA.token))
      .send({
        contractId: contractAId,
        titulo: 'Documento Casca',
        documentTypeId: typeAId,
        metadata: { sistema: 'Água' },
      });

    expect(shell.status).toBe(201);
    expect(shell.body.codigoDocumento).toBe('GERAL-PLT-0001');
    expect(shell.body.revisions).toEqual([]);

    const persisted = await prisma.document.findUnique({
      where: { id: shell.body.id },
      include: { revisions: true },
    });
    expect(persisted?.revisions).toHaveLength(0);
    expect(persisted?.metadata).toEqual({ sistema: 'Água' });
  });

  it('rejeita metadados inválidos e tipo de documento inválido/cross-tenant', async () => {
    const base = {
      contractId: contractAId,
      titulo: 'Documento Inválido',
      documentTypeId: typeAId,
      fileKey: 'contratos/invalido.pdf',
    };

    const invalidMetadataCases: Array<Record<string, unknown>> = [
      { ...base },
      { ...base, metadata: { sistema: 'Óleo' } },
      { ...base, metadata: { sistema: 'Água', extra: 'não permitido' } },
      { ...base, metadata: { sistema: 'Água', area: 'não é número' } },
    ];
    for (const payload of invalidMetadataCases) {
      const res = await request(app)
        .post('/documents/upload')
        .set(auth(gestorA.token))
        .send(payload);
      expect(res.status, JSON.stringify(payload.metadata)).toBe(400);
      expect(res.body.code).toBe('DOCUMENT_METADATA_INVALID');
    }

    // Tipo de outro contrato (cross-tenant) é rejeitado.
    const foreignType = await request(app)
      .post('/documents/upload')
      .set(auth(gestorA.token))
      .send({ ...base, documentTypeId: typeBId });
    expect(foreignType.status).toBe(400);
    expect(foreignType.body.code).toBe('DOCUMENT_TYPE_INVALID');

    // Tipo inativo é rejeitado.
    const inactiveType = await request(app)
      .post('/documents/upload')
      .set(auth(gestorA.token))
      .send({ ...base, documentTypeId: typeInactiveId, metadata: {} });
    expect(inactiveType.status).toBe(400);
    expect(inactiveType.body.code).toBe('DOCUMENT_TYPE_INVALID');

    // Formato e código de adequação inválidos.
    const badFormat = await request(app)
      .post('/documents/upload')
      .set(auth(gestorA.token))
      .send({ ...base, metadata: { sistema: 'Água' }, format: 'A9' });
    expect(badFormat.status).toBe(400);

    const badSuitability = await request(app)
      .post('/documents/upload')
      .set(auth(gestorA.token))
      .send({ ...base, metadata: { sistema: 'Água' }, suitabilityCode: 'S9' });
    expect(badSuitability.status).toBe(400);

    // Sem código nem tipo → 400.
    const neither = await request(app)
      .post('/documents/upload')
      .set(auth(gestorA.token))
      .send({ contractId: contractAId, titulo: 'Sem código' });
    expect(neither.status).toBe(400);

    // Código duplicado no contrato → 409.
    const duplicated = await request(app)
      .post('/documents/upload')
      .set(auth(gestorA.token))
      .send({
        contractId: contractAId,
        titulo: 'Duplicado',
        codigoDocumento: 'MEC-PLT-0001',
        fileKey: 'contratos/dup.pdf',
      });
    expect(duplicated.status).toBe(409);
    expect(duplicated.body.code).toBe('DOCUMENT_CODE_ALREADY_EXISTS');

    // Usuário de outro contrato não cria documento no contrato A.
    const crossTenantUser = await request(app)
      .post('/documents/upload')
      .set(auth(gestorB.token))
      .send({
        contractId: contractAId,
        titulo: 'Cross Tenant',
        documentTypeId: typeAId,
        metadata: { sistema: 'Água' },
      });
    expect(crossTenantUser.status).toBe(403);

    // Leitor do contrato não pode criar documentos.
    const leitor = await request(app)
      .post('/documents/upload')
      .set(auth(leitorA.token))
      .send({
        contractId: contractAId,
        titulo: 'Leitor',
        documentTypeId: typeAId,
        metadata: { sistema: 'Água' },
      });
    expect(leitor.status).toBe(403);
  });

  it('submete revisão oficial (R+1) e R0 de casca com campos ISO 19650', async () => {
    const shell = await createDocWithRevision({
      codigo: `SHELL-REV-${Date.now()}`,
      status: 'EM_REVISAO',
      documentTypeId: typeAId,
    });
    // Remove a revisão criada para simular documento casca de verdade.
    await prisma.revision.deleteMany({ where: { documentId: shell.id } });

    const r0 = await request(app)
      .post(`/documents/${shell.id}/revisions`)
      .set(auth(gestorA.token))
      .send({
        fileKey: 'contratos/shell-r0.pdf',
        informationState: 'SHARED',
        suitabilityCode: 'S3',
        classification: 'INTERNO',
        format: 'A0',
        pageCount: 5,
        thumbnailUrl: 'https://cdn.example.com/shell.png',
        originalFileName: 'folha.pdf',
        convertedFrom: 'dwg',
      });

    expect(r0.status).toBe(201);
    expect(r0.body.versionLabel).toBe('R0');
    expect(r0.body.informationState).toBe('SHARED');
    expect(r0.body.suitabilityCode).toBe('S3');
    expect(r0.body.classification).toBe('INTERNO');
    expect(r0.body.format).toBe('A0');
    expect(r0.body.pageCount).toBe(5);
    expect(r0.body.thumbnailUrl).toBe('https://cdn.example.com/shell.png');
    expect(r0.body.originalFileName).toBe('folha.pdf');
    expect(r0.body.convertedFrom).toBe('dwg');

    // Documento com ciclo CLIENTE concluído aceita nova revisão oficial.
    const publishable = await createDocWithRevision({
      codigo: `PUB-${Date.now()}`,
      status: 'APROVADO',
      approval: { stage: 'CLIENTE', status: 'APROVADO' },
      documentTypeId: typeAId,
    });

    const r1 = await request(app)
      .post(`/documents/${publishable.id}/revisions`)
      .set(auth(gestorA.token))
      .send({ fileKey: 'contratos/pub-r1.pdf' });

    expect(r1.status).toBe(201);
    expect(r1.body.versionLabel).toBe('R1');
    expect(r1.body.informationState).toBe('WIP');
    expect(r1.body.suitabilityCode).toBe('S1');
    // Sem format explícito herda o formato do DocumentType do documento (A1).
    expect(r1.body.format).toBe('A1');
    expect(r1.body.classification).toBeNull();
    expect(r1.body.pageCount).toBeNull();

    const oldRevision = await prisma.revision.findUnique({
      where: { id: publishable.revisions[0]!.id },
      select: { status: true },
    });
    expect(oldRevision?.status).toBe('OBSOLETO');

    // Gatekeeper: sem novo ciclo do cliente concluído, R2 é bloqueada.
    const blockedByGatekeeper = await request(app)
      .post(`/documents/${publishable.id}/revisions`)
      .set(auth(gestorA.token))
      .send({ fileKey: 'contratos/pub-r2.pdf' });
    expect(blockedByGatekeeper.status).toBe(403);

    // Validações Zod do payload de revisão.
    const emptyFileKey = await request(app)
      .post(`/documents/${publishable.id}/revisions`)
      .set(auth(gestorA.token))
      .send({ fileKey: '   ' });
    expect(emptyFileKey.status).toBe(400);

    const badFormat = await request(app)
      .post(`/documents/${publishable.id}/revisions`)
      .set(auth(gestorA.token))
      .send({ fileKey: 'contratos/x.pdf', format: 'A9' });
    expect(badFormat.status).toBe(400);

    const badSuitability = await request(app)
      .post(`/documents/${publishable.id}/revisions`)
      .set(auth(gestorA.token))
      .send({ fileKey: 'contratos/x.pdf', suitabilityCode: 'S9' });
    expect(badSuitability.status).toBe(400);

    const badState = await request(app)
      .post(`/documents/${publishable.id}/revisions`)
      .set(auth(gestorA.token))
      .send({ fileKey: 'contratos/x.pdf', informationState: 'DRAFT' });
    expect(badState.status).toBe(400);

    // Leitor não pode submeter revisões (requireDocumentWriteRole).
    const leitorUpload = await request(app)
      .post(`/documents/${publishable.id}/revisions`)
      .set(auth(leitorA.token))
      .send({ fileKey: 'contratos/x.pdf' });
    expect(leitorUpload.status).toBe(403);

    // Usuário de outro contrato não enxerga o documento (teste negativo de tenant).
    const crossTenant = await request(app)
      .post(`/documents/${publishable.id}/revisions`)
      .set(auth(gestorB.token))
      .send({ fileKey: 'contratos/x.pdf' });
    expect(crossTenant.status).toBe(404);
  });

  it('gerencia check-out/check-in com RBAC, lock exclusivo e auditoria', async () => {
    const doc = await createDocWithRevision({
      codigo: `LOCK-${Date.now()}`,
      status: 'EM_REVISAO',
      documentTypeId: typeAId,
    });
    const revId = doc.revisions[0]!.id;
    const checkoutPath = `/documents/${doc.id}/revisions/${revId}/checkout`;
    const checkinPath = `/documents/${doc.id}/revisions/${revId}/checkin`;

    // Leitor não pode fazer check-out.
    const leitorCheckout = await request(app)
      .post(checkoutPath)
      .set(auth(leitorA.token));
    expect(leitorCheckout.status).toBe(403);
    expect(leitorCheckout.body.code).toBe('REVISION_ACCESS_DENIED');

    // Usuário do portal do cliente não tem membership no contrato → 404.
    const clientCheckout = await request(app)
      .post(checkoutPath)
      .set(auth(clientA.token));
    expect(clientCheckout.status).toBe(404);

    // Usuário de outro contrato → 404 (isolamento de tenant).
    const crossTenantCheckout = await request(app)
      .post(checkoutPath)
      .set(auth(gestorB.token));
    expect(crossTenantCheckout.status).toBe(404);

    // Parâmetros inválidos → 400.
    const invalidParams = await request(app)
      .post(`/documents/${doc.id}/revisions/abc/checkout`)
      .set(auth(gestorA.token));
    expect(invalidParams.status).toBe(400);

    // Revisão inexistente → 404.
    const notFound = await request(app)
      .post(`/documents/${doc.id}/revisions/99999999/checkout`)
      .set(auth(gestorA.token));
    expect(notFound.status).toBe(404);
    expect(notFound.body.code).toBe('REVISION_NOT_FOUND');

    // ENGENHEIRO faz check-out.
    const checkout = await request(app)
      .post(checkoutPath)
      .set(auth(engA.token));
    expect(checkout.status).toBe(200);
    expect(checkout.body.checkedOutById).toBe(engA.id);
    expect(checkout.body.checkedOutAt).not.toBeNull();

    // Idempotente para o próprio dono.
    const checkoutAgain = await request(app)
      .post(checkoutPath)
      .set(auth(engA.token));
    expect(checkoutAgain.status).toBe(200);

    // Outro usuário não pode fazer check-out da mesma revisão → 409.
    const conflict = await request(app)
      .post(checkoutPath)
      .set(auth(coordA.token));
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe('REVISION_ALREADY_CHECKED_OUT');

    // Nova revisão bloqueada enquanto há check-out ativo.
    const uploadWhileLocked = await request(app)
      .post(`/documents/${doc.id}/revisions`)
      .set(auth(gestorA.token))
      .send({ fileKey: 'contratos/nova.pdf' });
    expect(uploadWhileLocked.status).toBe(409);
    expect(uploadWhileLocked.body.code).toBe('REVISION_CHECKED_OUT');

    // Correção interna por outro usuário bloqueada pelo check-out.
    const internalWhileLocked = await request(app)
      .post(`/documents/${doc.id}/revisions/${revId}/internal-update`)
      .set(auth(coordA.token))
      .attach('file', Buffer.from('%PDF-1.4 teste'), 'corrigido.pdf');
    expect(internalWhileLocked.status).toBe(409);
    expect(internalWhileLocked.body.code).toBe('REVISION_CHECKED_OUT');

    // Check-in por quem não é o dono do lock → 403.
    const checkinOther = await request(app)
      .post(checkinPath)
      .set(auth(coordA.token));
    expect(checkinOther.status).toBe(403);
    expect(checkinOther.body.code).toBe('REVISION_ACCESS_DENIED');

    // Check-in pelo dono → 200 e libera a revisão.
    const checkin = await request(app)
      .post(checkinPath)
      .set(auth(engA.token));
    expect(checkin.status).toBe(200);
    expect(checkin.body.checkedOutById).toBeNull();
    expect(checkin.body.checkedOutAt).toBeNull();

    // Segundo check-in → 409.
    const checkinAgain = await request(app)
      .post(checkinPath)
      .set(auth(engA.token));
    expect(checkinAgain.status).toBe(409);
    expect(checkinAgain.body.code).toBe('REVISION_NOT_CHECKED_OUT');

    // Auditoria registrada para check-out e check-in.
    const auditActions = await prisma.auditLog.findMany({
      where: { contractId: contractAId, entityId: revId, entity: 'Revision' },
      select: { action: true },
    });
    expect(auditActions.map((log) => log.action)).toEqual(
      expect.arrayContaining(['REVISION_CHECKOUT', 'REVISION_CHECKIN'])
    );
  });

  it('bloqueia check-out em revisão não editável ou que não é a mais recente', async () => {
    const approved = await createDocWithRevision({
      codigo: `APROV-${Date.now()}`,
      status: 'APROVADO',
    });
    const approvedRevId = approved.revisions[0]!.id;

    const notEditable = await request(app)
      .post(`/documents/${approved.id}/revisions/${approvedRevId}/checkout`)
      .set(auth(gestorA.token));
    expect(notEditable.status).toBe(409);
    expect(notEditable.body.code).toBe('REVISION_NOT_EDITABLE');

    const twoRevs = await createDocWithRevision({
      codigo: `TWO-${Date.now()}`,
      status: 'EM_REVISAO',
    });
    const olderRevId = twoRevs.revisions[0]!.id;
    await prisma.revision.create({
      data: {
        documentId: twoRevs.id,
        versionLabel: 'R1',
        filePath: 'https://bucket.example.com/contratos/two-r1.pdf',
        fileHash: 'hash-two-r1',
        status: 'EM_REVISAO',
      },
    });

    const notLatest = await request(app)
      .post(`/documents/${twoRevs.id}/revisions/${olderRevId}/checkout`)
      .set(auth(gestorA.token));
    expect(notLatest.status).toBe(409);
    expect(notLatest.body.code).toBe('REVISION_NOT_EDITABLE');
  });

  it('impede remover tipo de documento vinculado a documentos (409 DOCUMENT_TYPE_IN_USE)', async () => {
    const inUse = await request(app)
      .delete(`/document-types/${typeAId}?contractId=${contractAId}`)
      .set(auth(gestorA.token));
    expect(inUse.status).toBe(409);
    expect(inUse.body.code).toBe('DOCUMENT_TYPE_IN_USE');

    const stillExists = await prisma.documentType.findUnique({
      where: { id: typeAId },
      select: { id: true },
    });
    expect(stillExists?.id).toBe(typeAId);
  });
});
