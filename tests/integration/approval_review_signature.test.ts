import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { createApp } from '../../src/app';
import { prisma } from '../../src/prisma';
import { purgeOrganizationsBySlugPrefix, purgeUsersByEmailPrefix } from '../helpers/testData';
import { computeApprovalSignature } from '../../src/lib/approvalSignature';
import { parseStoredChecklist } from '../../src/lib/approvalChecklist';

// Evita disparar mensagens reais para a fila SQS durante os testes locais.
const originalSqsQueueUrl = process.env.AWS_SQS_OCR_QUEUE_URL;
process.env.AWS_SQS_OCR_QUEUE_URL = '';

describe('Revisão com checklist e assinatura eletrônica do parecer (Fase 4.2)', () => {
  const app = createApp();
  const secret = process.env.JWT_SECRET || 'test_jwt_secret_12345';
  const ORG_PREFIX = 'org-revsign-';
  const USER_PREFIX = 'revsign-';

  let contractAId: number;
  let contractBId: number;
  let docTypeAId: number;

  let gestorA: { id: number; token: string };
  let coordA: { id: number; token: string };
  let engA: { id: number; token: string };
  let gestorB: { id: number; token: string };

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    await purgeOrganizationsBySlugPrefix(ORG_PREFIX);
    await purgeUsersByEmailPrefix(USER_PREFIX);

    const senhaHash = await bcrypt.hash('Senha123!', 10);
    const suffix = Date.now();

    const createUser = async (label: string) => {
      const user = await prisma.user.create({
        data: {
          nome: `RevSign ${label}`,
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

    gestorA = await createUser('gestor-a');
    coordA = await createUser('coord-a');
    engA = await createUser('eng-a');
    gestorB = await createUser('gestor-b');

    const orgA = await prisma.organization.create({
      data: { nome: 'Org RevSign A', slug: `${ORG_PREFIX}a-${suffix}` },
    });
    const orgB = await prisma.organization.create({
      data: { nome: 'Org RevSign B', slug: `${ORG_PREFIX}b-${suffix}` },
    });

    const clientA = await prisma.client.create({
      data: { nome: 'Cliente RevSign A', organizationId: orgA.id },
    });
    const clientB = await prisma.client.create({
      data: { nome: 'Cliente RevSign B', organizationId: orgB.id },
    });

    contractAId = (
      await prisma.contract.create({
        data: {
          nome: 'Contrato RevSign A',
          codigo: `RS-A-${suffix}`,
          clientId: clientA.id,
          memberships: {
            create: [
              { userId: gestorA.id, role: 'GESTOR' },
              { userId: coordA.id, role: 'COORDENADOR' },
              { userId: engA.id, role: 'ENGENHEIRO' },
            ],
          },
        },
      })
    ).id;

    contractBId = (
      await prisma.contract.create({
        data: {
          nome: 'Contrato RevSign B',
          codigo: `RS-B-${suffix}`,
          clientId: clientB.id,
          memberships: { create: [{ userId: gestorB.id, role: 'GESTOR' }] },
        },
      })
    ).id;

    docTypeAId = (
      await prisma.documentType.create({
        data: {
          contractId: contractAId,
          nome: 'Planta RevSign',
          codigo: 'PLT',
          numberingPattern: '{TIPO}-{SEQ:04d}',
        },
      })
    ).id;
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

  let templateId: number;
  let checklistRevisionId: number;
  let checklistStampId: number;
  let checklistRevisionFileHash: string;

  it('valida checklist no template e copia os itens para o carimbo inicial', async () => {
    const invalidPayloads = [
      {
        nome: 'Checklist Duplicado',
        stages: [
          {
            stage: 'VERIFICACAO',
            checklist: ['Norma verificada', 'Norma verificada'],
          },
        ],
      },
      {
        nome: 'Checklist Longo',
        stages: [
          {
            stage: 'VERIFICACAO',
            checklist: Array.from({ length: 21 }, (_, i) => `Item ${i}`),
          },
        ],
      },
      {
        nome: 'Checklist Vazio',
        stages: [{ stage: 'VERIFICACAO', checklist: ['   '] }],
      },
    ];
    for (const payload of invalidPayloads) {
      const res = await request(app)
        .post(`/workflow-templates?contractId=${contractAId}`)
        .set(auth(gestorA.token))
        .send(payload);
      expect(res.status, JSON.stringify(payload)).toBe(400);
    }

    const created = await request(app)
      .post(`/workflow-templates?contractId=${contractAId}`)
      .set(auth(gestorA.token))
      .send({
        nome: 'Fluxo com Checklist',
        documentTypeId: docTypeAId,
        isDefault: true,
        stages: [
          {
            stage: 'VERIFICACAO',
            requiredRole: 'ENGENHEIRO',
            slaHours: 24,
            checklist: ['  Norma verificada  ', 'Cotas conferidas'],
          },
          {
            stage: 'APROVACAO',
            requiredRole: 'COORDENADOR',
            checklist: ['Aprovação técnica registrada'],
          },
          { stage: 'CLIENTE' },
        ],
      });
    expect(created.status).toBe(201);
    expect(created.body.stages[0].checklist).toEqual(['Norma verificada', 'Cotas conferidas']);
    expect(created.body.stages[1].checklist).toEqual(['Aprovação técnica registrada']);
    expect(created.body.stages[2].checklist).toEqual([]);
    templateId = created.body.id;

    const uploaded = await request(app)
      .post('/documents/upload')
      .set(auth(gestorA.token))
      .send({
        contractId: contractAId,
        titulo: 'Planta com Checklist',
        documentTypeId: docTypeAId,
        fileKey: 'contratos/planta-checklist.pdf',
      });
    expect(uploaded.status).toBe(201);
    checklistRevisionId = uploaded.body.revisions[0].id;

    const revision = await prisma.revision.findUniqueOrThrow({
      where: { id: checklistRevisionId },
      select: { fileHash: true },
    });
    checklistRevisionFileHash = revision.fileHash;

    const stamps = await prisma.approvalWorkflow.findMany({
      where: { revisionId: checklistRevisionId },
      orderBy: { requestedAt: 'asc' },
    });
    expect(stamps).toHaveLength(1);
    checklistStampId = stamps[0].id;
    expect(stamps[0].stage).toBe('VERIFICACAO');
    expect(stamps[0].requiredRole).toBe('ENGENHEIRO');
    expect(stamps[0].templateStageId).not.toBeNull();
    expect(stamps[0].checklist).toEqual([
      { label: 'Norma verificada', checked: false },
      { label: 'Cotas conferidas', checked: false },
    ]);
    expect(stamps[0].signatureHash).toBeNull();
    expect(stamps[0].dueAt).not.toBeNull();
    expect(Math.round((stamps[0].dueAt!.getTime() - stamps[0].requestedAt.getTime()) / 3_600_000)).toBe(24);

    const pending = await request(app)
      .get(`/approvals?contractId=${contractAId}`)
      .set(auth(coordA.token));
    expect(pending.status).toBe(200);
    const item = pending.body.find((entry: { id: number }) => entry.id === checklistStampId);
    expect(item).toMatchObject({
      stage: 'VERIFICACAO',
      requiredRole: 'ENGENHEIRO',
      checklist: [
        { label: 'Norma verificada', checked: false },
        { label: 'Cotas conferidas', checked: false },
      ],
    });
    expect(typeof item.dueAt).toBe('string');
  });

  it('bloqueia decisão cross-tenant, papel incorreto e checklist inválido ou incompleto', async () => {
    const crossTenant = await request(app)
      .post(`/approvals/${checklistStampId}/action`)
      .set(auth(gestorB.token))
      .send({ status: 'APROVADO' });
    expect(crossTenant.status).toBe(403);

    const wrongRole = await request(app)
      .post(`/approvals/${checklistStampId}/action`)
      .set(auth(gestorA.token))
      .send({ status: 'APROVADO' });
    expect(wrongRole.status).toBe(403);

    const malformedItem = await request(app)
      .post(`/approvals/${checklistStampId}/action`)
      .set(auth(engA.token))
      .send({
        status: 'APROVADO',
        checklist: [{ label: 'Norma verificada' }],
      });
    expect(malformedItem.status).toBe(400);

    const unknownLabel = await request(app)
      .post(`/approvals/${checklistStampId}/action`)
      .set(auth(engA.token))
      .send({
        status: 'APROVADO',
        checklist: [
          { label: 'Norma verificada', checked: true },
          { label: 'Cotas conferidas', checked: true },
          { label: 'Item intruso', checked: true },
        ],
      });
    expect(unknownLabel.status).toBe(400);
    expect(unknownLabel.body.error).toContain('Item intruso');

    const missingChecklist = await request(app)
      .post(`/approvals/${checklistStampId}/action`)
      .set(auth(engA.token))
      .send({ status: 'APROVADO' });
    expect(missingChecklist.status).toBe(400);
    expect(missingChecklist.body.error).toContain('Norma verificada');

    const partialChecklist = await request(app)
      .post(`/approvals/${checklistStampId}/action`)
      .set(auth(engA.token))
      .send({
        status: 'APROVADO',
        checklist: [{ label: 'Norma verificada', checked: true }],
      });
    expect(partialChecklist.status).toBe(400);
    expect(partialChecklist.body.error).toContain('Cotas conferidas');

    const invalidMultipartJson = await request(app)
      .post(`/approvals/${checklistStampId}/action`)
      .set(auth(engA.token))
      .field('status', 'APROVADO')
      .field('checklist', '{nao-e-json');
    expect(invalidMultipartJson.status).toBe(400);

    const untouched = await prisma.approvalWorkflow.findUniqueOrThrow({
      where: { id: checklistStampId },
    });
    expect(untouched.status).toBe('PENDENTE');
    expect(untouched.signatureHash).toBeNull();
    expect(untouched.reviewerId).toBeNull();
    expect(untouched.checklist).toEqual([
      { label: 'Norma verificada', checked: false },
      { label: 'Cotas conferidas', checked: false },
    ]);
  });

  it('assina o parecer, exige checklist concluído para aprovação limpa e cria o próximo carimbo do template', async () => {
    const approved = await request(app)
      .post(`/approvals/${checklistStampId}/action`)
      .set(auth(engA.token))
      .field('status', 'APROVADO')
      .field(
        'checklist',
        JSON.stringify([
          { label: 'Norma verificada', checked: true },
          { label: 'Cotas conferidas', checked: true },
        ])
      );
    expect(approved.status).toBe(200);
    expect(approved.body.stage).toBe('VERIFICACAO');
    expect(approved.body.signatureHash).toMatch(/^[a-f0-9]{64}$/);

    const stamp = await prisma.approvalWorkflow.findUniqueOrThrow({
      where: { id: checklistStampId },
    });
    expect(stamp.status).toBe('APROVADO');
    expect(stamp.reviewerId).toBe(engA.id);
    expect(stamp.reviewedAt).not.toBeNull();
    expect(stamp.signerIp).toBeTruthy();
    expect(stamp.checklist).toEqual([
      { label: 'Norma verificada', checked: true },
      { label: 'Cotas conferidas', checked: true },
    ]);
    expect(stamp.signatureHash).toBe(approved.body.signatureHash);
    expect(stamp.signatureHash).toBe(
      computeApprovalSignature({
        contractId: contractAId,
        approvalId: stamp.id,
        revisionId: checklistRevisionId,
        fileHash: checklistRevisionFileHash,
        stage: 'VERIFICACAO',
        status: 'APROVADO',
        reviewerId: engA.id,
        reviewedAt: stamp.reviewedAt!,
        ip: stamp.signerIp,
        comments: null,
        checklist: parseStoredChecklist(stamp.checklist),
      })
    );

    const stamps = await prisma.approvalWorkflow.findMany({
      where: { revisionId: checklistRevisionId },
      orderBy: { requestedAt: 'asc' },
    });
    expect(stamps).toHaveLength(2);
    const nextStamp = stamps[1];
    expect(nextStamp.stage).toBe('APROVACAO');
    expect(nextStamp.status).toBe('PENDENTE');
    expect(nextStamp.requiredRole).toBe('COORDENADOR');
    expect(nextStamp.templateStageId).not.toBeNull();
    expect(nextStamp.dueAt).toBeNull();
    expect(nextStamp.signatureHash).toBeNull();
    expect(nextStamp.checklist).toEqual([
      { label: 'Aprovação técnica registrada', checked: false },
    ]);

    const queue = await request(app)
      .get(`/approvals?contractId=${contractAId}`)
      .set(auth(coordA.token));
    expect(queue.status).toBe(200);
    const queued = queue.body.find((entry: { id: number }) => entry.id === nextStamp.id);
    expect(queued?.checklist).toEqual([
      { label: 'Aprovação técnica registrada', checked: false },
    ]);

    // Aprovação limpa na coordenação também exige checklist concluído
    const blocked = await request(app)
      .post(`/approvals/${nextStamp.id}/action`)
      .set(auth(coordA.token))
      .send({ status: 'APROVADO' });
    expect(blocked.status).toBe(400);
    expect(blocked.body.error).toContain('Aprovação técnica registrada');

    // Reprovação com ressalva é permitida mesmo com checklist não marcado
    const rejected = await request(app)
      .post(`/approvals/${nextStamp.id}/action`)
      .set(auth(coordA.token))
      .send({ status: 'REPROVADO', comments: 'Revisar cotas do projeto.' });
    expect(rejected.status).toBe(200);

    const reviewed = await prisma.approvalWorkflow.findUniqueOrThrow({
      where: { id: nextStamp.id },
    });
    expect(reviewed.status).toBe('REPROVADO');
    expect(reviewed.reviewerId).toBe(coordA.id);
    expect(reviewed.comments).toBe('Revisar cotas do projeto.');
    expect(reviewed.checklist).toEqual([
      { label: 'Aprovação técnica registrada', checked: false },
    ]);
    expect(reviewed.signatureHash).toBe(
      computeApprovalSignature({
        contractId: contractAId,
        approvalId: reviewed.id,
        revisionId: checklistRevisionId,
        fileHash: checklistRevisionFileHash,
        stage: 'APROVACAO',
        status: 'REPROVADO',
        reviewerId: coordA.id,
        reviewedAt: reviewed.reviewedAt!,
        ip: reviewed.signerIp,
        comments: 'Revisar cotas do projeto.',
        checklist: parseStoredChecklist(reviewed.checklist),
      })
    );
    expect(reviewed.signatureHash).not.toBe(stamp.signatureHash);

    const revision = await prisma.revision.findUniqueOrThrow({
      where: { id: checklistRevisionId },
      select: { status: true },
    });
    expect(revision.status).toBe('REJEITADO');
  });

  it('mantém o fluxo legado sem template e grava assinatura sem checklist', async () => {
    const suffix = Date.now();
    const uploaded = await request(app)
      .post('/documents/upload')
      .set(auth(gestorB.token))
      .send({
        contractId: contractBId,
        titulo: 'Documento Legado',
        codigoDocumento: `LEG-${suffix}`,
        fileKey: 'contratos/documento-legado.pdf',
      });
    expect(uploaded.status).toBe(201);
    const revisionId = uploaded.body.revisions[0].id;

    const revision = await prisma.revision.findUniqueOrThrow({
      where: { id: revisionId },
      select: { fileHash: true },
    });

    let stamps = await prisma.approvalWorkflow.findMany({
      where: { revisionId },
      orderBy: { requestedAt: 'asc' },
    });
    expect(stamps).toHaveLength(1);
    expect(stamps[0]).toMatchObject({
      stage: 'VERIFICACAO',
      templateStageId: null,
      requiredRole: null,
      dueAt: null,
      checklist: null,
    });

    const approveVerify = await request(app)
      .post(`/approvals/${stamps[0].id}/action`)
      .set(auth(gestorB.token))
      .send({ status: 'APROVADO' });
    expect(approveVerify.status).toBe(200);
    expect(approveVerify.body.signatureHash).toMatch(/^[a-f0-9]{64}$/);

    const reviewedVerify = await prisma.approvalWorkflow.findUniqueOrThrow({
      where: { id: stamps[0].id },
    });
    expect(reviewedVerify.checklist).toBeNull();
    expect(reviewedVerify.signatureHash).toBe(
      computeApprovalSignature({
        contractId: contractBId,
        approvalId: reviewedVerify.id,
        revisionId,
        fileHash: revision.fileHash,
        stage: 'VERIFICACAO',
        status: 'APROVADO',
        reviewerId: gestorB.id,
        reviewedAt: reviewedVerify.reviewedAt!,
        ip: reviewedVerify.signerIp,
        comments: null,
        checklist: null,
      })
    );

    stamps = await prisma.approvalWorkflow.findMany({
      where: { revisionId },
      orderBy: { requestedAt: 'asc' },
    });
    expect(stamps).toHaveLength(2);
    expect(stamps[1]).toMatchObject({
      stage: 'APROVACAO',
      status: 'PENDENTE',
      templateStageId: null,
      requiredRole: null,
      dueAt: null,
      checklist: null,
    });

    const approveCoord = await request(app)
      .post(`/approvals/${stamps[1].id}/action`)
      .set(auth(gestorB.token))
      .send({ status: 'APROVADO' });
    expect(approveCoord.status).toBe(200);

    const finalRevision = await prisma.revision.findUniqueOrThrow({
      where: { id: revisionId },
      select: { status: true },
    });
    expect(finalRevision.status).toBe('APROVADO');
  });
});
