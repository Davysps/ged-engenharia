import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { createApp } from '../../src/app';
import { prisma } from '../../src/prisma';
import { purgeOrganizationsBySlugPrefix, purgeUsersByEmailPrefix } from '../helpers/testData';

const originalSqsQueueUrl = process.env.AWS_SQS_OCR_QUEUE_URL;
process.env.AWS_SQS_OCR_QUEUE_URL = '';

describe('Workflow Templates API + máquina de estados (Fase 4.1)', () => {
  const app = createApp();
  const secret = process.env.JWT_SECRET || 'test_jwt_secret_12345';
  const ORG_PREFIX = 'org-wftpl-';
  const USER_PREFIX = 'wftpl-';

  let contractAId: number;
  let contractBId: number;
  let clientAId: number;
  let docTypeAId: number;
  let docTypeBId: number;

  let gestorA: { id: number; token: string };
  let coordA: { id: number; token: string };
  let engA: { id: number; token: string };
  let leitorA: { id: number; token: string };
  let gestorB: { id: number; token: string };
  let clienteA: { id: number; token: string };

  let templateAId: number;
  let templateBId: number;

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    await purgeOrganizationsBySlugPrefix(ORG_PREFIX);
    await purgeUsersByEmailPrefix(USER_PREFIX);

    const senhaHash = await bcrypt.hash('Senha123!', 10);
    const suffix = Date.now();

    const createUser = async (label: string, isClient = false) => {
      const user = await prisma.user.create({
        data: {
          nome: `WfTpl ${label}`,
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
    clienteA = await createUser('client-a', true);

    const orgA = await prisma.organization.create({
      data: { nome: 'Org WfTpl A', slug: `${ORG_PREFIX}a-${suffix}` },
    });
    const orgB = await prisma.organization.create({
      data: { nome: 'Org WfTpl B', slug: `${ORG_PREFIX}b-${suffix}` },
    });

    clientAId = (
      await prisma.client.create({
        data: { nome: 'Cliente WfTpl A', organizationId: orgA.id },
      })
    ).id;
    const clientB = await prisma.client.create({
      data: { nome: 'Cliente WfTpl B', organizationId: orgB.id },
    });

    await prisma.clientMembership.create({
      data: { clientId: clientAId, userId: clienteA.id, role: 'CLIENT_REVIEWER' },
    });

    contractAId = (
      await prisma.contract.create({
        data: {
          nome: 'Contrato WfTpl A',
          codigo: `WF-A-${suffix}`,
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
      })
    ).id;

    contractBId = (
      await prisma.contract.create({
        data: {
          nome: 'Contrato WfTpl B',
          codigo: `WF-B-${suffix}`,
          clientId: clientB.id,
          memberships: { create: [{ userId: gestorB.id, role: 'GESTOR' }] },
        },
      })
    ).id;

    docTypeAId = (
      await prisma.documentType.create({
        data: {
          contractId: contractAId,
          nome: 'Planta',
          codigo: 'PLT',
          numberingPattern: '{TIPO}-{SEQ:04d}',
        },
      })
    ).id;

    docTypeBId = (
      await prisma.documentType.create({
        data: {
          contractId: contractBId,
          nome: 'Planta B',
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

  it('exige autenticação, contractId e membership no contrato', async () => {
    const noAuth = await request(app).get(`/workflow-templates?contractId=${contractAId}`);
    expect(noAuth.status).toBe(401);

    const noContract = await request(app)
      .get('/workflow-templates')
      .set(auth(gestorA.token));
    expect(noContract.status).toBe(400);

    const invalidContract = await request(app)
      .get('/workflow-templates?contractId=abc')
      .set(auth(gestorA.token));
    expect(invalidContract.status).toBe(400);

    const outsider = await request(app)
      .get(`/workflow-templates?contractId=${contractAId}`)
      .set(auth(gestorB.token));
    expect(outsider.status).toBe(403);

    const outsiderCreate = await request(app)
      .post(`/workflow-templates?contractId=${contractAId}`)
      .set(auth(gestorB.token))
      .send({ nome: 'Hack', stages: [{ stage: 'VERIFICACAO' }] });
    expect(outsiderCreate.status).toBe(403);
  });

  it('cria template com estágios configurados e lista por contrato', async () => {
    const created = await request(app)
      .post(`/workflow-templates?contractId=${contractAId}`)
      .set(auth(gestorA.token))
      .send({
        nome: 'Fluxo Padrão',
        descricao: 'Verificação coordenada e aprovação do gestor',
        documentTypeId: docTypeAId,
        isDefault: true,
        stages: [
          {
            stage: 'VERIFICACAO',
            requiredRole: 'COORDENADOR',
            slaHours: 24,
            mode: 'PARALELO',
          },
          { stage: 'APROVACAO', requiredRole: 'GESTOR', slaHours: 48 },
          { stage: 'CLIENTE', slaHours: 72 },
        ],
      });

    expect(created.status).toBe(201);
    expect(created.body.nome).toBe('Fluxo Padrão');
    expect(created.body.isDefault).toBe(true);
    expect(created.body.isActive).toBe(true);
    expect(created.body.documentTypeId).toBe(docTypeAId);
    expect(created.body.stages.map((s: { stage: string }) => s.stage)).toEqual([
      'VERIFICACAO',
      'APROVACAO',
      'CLIENTE',
    ]);
    expect(created.body.stages.map((s: { ordem: number }) => s.ordem)).toEqual([1, 2, 3]);
    expect(created.body.stages[0]).toMatchObject({
      requiredRole: 'COORDENADOR',
      slaHours: 24,
      mode: 'PARALELO',
      isOptional: false,
    });
    templateAId = created.body.id;

    const list = await request(app)
      .get(`/workflow-templates?contractId=${contractAId}`)
      .set(auth(gestorA.token));
    expect(list.status).toBe(200);
    expect(list.body.templates).toHaveLength(1);
    expect(list.body.templates[0].id).toBe(templateAId);

    const detail = await request(app)
      .get(`/workflow-templates/${templateAId}?contractId=${contractAId}`)
      .set(auth(gestorA.token));
    expect(detail.status).toBe(200);
    expect(detail.body.stages).toHaveLength(3);
  });

  it('rejeita payloads inválidos e tipo de documento de outro contrato', async () => {
    const base = { nome: 'Inválido', stages: [{ stage: 'VERIFICACAO' }] };
    const invalid: Record<string, unknown>[] = [
      { ...base, nome: '' },
      { ...base, stages: [] },
      { ...base, stages: [{ stage: 'APROVACAO' }] },
      {
        ...base,
        stages: [{ stage: 'APROVACAO' }, { stage: 'VERIFICACAO' }],
      },
      {
        ...base,
        stages: [{ stage: 'VERIFICACAO' }, { stage: 'VERIFICACAO' }],
      },
      {
        ...base,
        stages: [{ stage: 'VERIFICACAO', slaHours: 0 }],
      },
      {
        ...base,
        stages: [{ stage: 'VERIFICACAO', requiredRole: 'INVALIDO' }],
      },
      {
        ...base,
        stages: [
          { stage: 'VERIFICACAO' },
          { stage: 'APROVACAO', requiredRole: 'ENGENHEIRO' },
        ],
      },
      {
        ...base,
        stages: [{ stage: 'VERIFICACAO' }, { stage: 'CLIENTE', requiredRole: 'GESTOR' }],
      },
      { ...base, stages: [{ stage: 'INEXISTENTE' }] },
    ];

    for (const payload of invalid) {
      const res = await request(app)
        .post(`/workflow-templates?contractId=${contractAId}`)
        .set(auth(gestorA.token))
        .send(payload);
      expect(res.status, JSON.stringify(payload)).toBe(400);
      expect(res.body.error).toBe('Dados inválidos.');
    }

    const foreignType = await request(app)
      .post(`/workflow-templates?contractId=${contractAId}`)
      .set(auth(gestorA.token))
      .send({ nome: 'Tipo Externo', documentTypeId: docTypeBId, stages: [{ stage: 'VERIFICACAO' }] });
    expect(foreignType.status).toBe(404);

    const badParam = await request(app)
      .get(`/workflow-templates/abc?contractId=${contractAId}`)
      .set(auth(gestorA.token));
    expect(badParam.status).toBe(400);

    const missing = await request(app)
      .get(`/workflow-templates/99999999?contractId=${contractAId}`)
      .set(auth(gestorA.token));
    expect(missing.status).toBe(404);
  });

  it('impede nome duplicado por contrato e isola templates entre contratos (negativo de tenant)', async () => {
    const dup = await request(app)
      .post(`/workflow-templates?contractId=${contractAId}`)
      .set(auth(gestorA.token))
      .send({ nome: 'Fluxo Padrão', stages: [{ stage: 'VERIFICACAO' }] });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('WORKFLOW_TEMPLATE_NAME_ALREADY_EXISTS');

    const other = await request(app)
      .post(`/workflow-templates?contractId=${contractBId}`)
      .set(auth(gestorB.token))
      .send({ nome: 'Fluxo Padrão', isDefault: true, stages: [{ stage: 'VERIFICACAO' }] });
    expect(other.status).toBe(201);
    expect(other.body.contractId).toBe(contractBId);
    templateBId = other.body.id;

    const foreignDetail = await request(app)
      .get(`/workflow-templates/${templateBId}?contractId=${contractAId}`)
      .set(auth(gestorA.token));
    expect(foreignDetail.status).toBe(404);

    const foreignUpdate = await request(app)
      .patch(`/workflow-templates/${templateBId}?contractId=${contractAId}`)
      .set(auth(gestorA.token))
      .send({ nome: 'Cross-Tenant' });
    expect(foreignUpdate.status).toBe(404);

    const foreignDelete = await request(app)
      .delete(`/workflow-templates/${templateBId}?contractId=${contractAId}`)
      .set(auth(gestorA.token));
    expect(foreignDelete.status).toBe(404);

    const stillThere = await prisma.workflowTemplate.findUnique({
      where: { id: templateBId },
      select: { nome: true, contractId: true },
    });
    expect(stillThere).toEqual({ nome: 'Fluxo Padrão', contractId: contractBId });

    const listA = await request(app)
      .get(`/workflow-templates?contractId=${contractAId}`)
      .set(auth(gestorA.token));
    expect(listA.body.templates.map((t: { id: number }) => t.id)).not.toContain(templateBId);
  });

  it('leitor apenas consulta e atualização substitui estágios mantendo default único', async () => {
    const leitorList = await request(app)
      .get(`/workflow-templates?contractId=${contractAId}`)
      .set(auth(leitorA.token));
    expect(leitorList.status).toBe(200);

    const leitorCreate = await request(app)
      .post(`/workflow-templates?contractId=${contractAId}`)
      .set(auth(leitorA.token))
      .send({ nome: 'Sem Permissão', stages: [{ stage: 'VERIFICACAO' }] });
    expect(leitorCreate.status).toBe(403);

    const leitorUpdate = await request(app)
      .patch(`/workflow-templates/${templateAId}?contractId=${contractAId}`)
      .set(auth(leitorA.token))
      .send({ nome: 'Alterado Indevidamente' });
    expect(leitorUpdate.status).toBe(403);

    const leitorDelete = await request(app)
      .delete(`/workflow-templates/${templateAId}?contractId=${contractAId}`)
      .set(auth(leitorA.token));
    expect(leitorDelete.status).toBe(403);

    // Coordenador (writer) cria segundo template default do mesmo escopo:
    // o anterior perde o default.
    const second = await request(app)
      .post(`/workflow-templates?contractId=${contractAId}`)
      .set(auth(coordA.token))
      .send({
        nome: 'Fluxo Simplificado',
        documentTypeId: docTypeAId,
        isDefault: true,
        stages: [{ stage: 'VERIFICACAO' }],
      });
    expect(second.status).toBe(201);
    expect(second.body.isDefault).toBe(true);

    const previous = await prisma.workflowTemplate.findUnique({
      where: { id: templateAId },
      select: { isDefault: true },
    });
    expect(previous?.isDefault).toBe(false);

    // Atualiza o segundo para incluir APROVACAO e volta a ser default.
    const updated = await request(app)
      .patch(`/workflow-templates/${second.body.id}?contractId=${contractAId}`)
      .set(auth(coordA.token))
      .send({
        nome: 'Fluxo Simplificado v2',
        stages: [{ stage: 'VERIFICACAO' }, { stage: 'APROVACAO', isOptional: true }],
      });
    expect(updated.status).toBe(200);
    expect(updated.body.nome).toBe('Fluxo Simplificado v2');
    expect(updated.body.stages.map((s: { stage: string }) => s.stage)).toEqual([
      'VERIFICACAO',
      'APROVACAO',
    ]);
    expect(updated.body.stages[1].isOptional).toBe(true);

    const conflict = await request(app)
      .patch(`/workflow-templates/${second.body.id}?contractId=${contractAId}`)
      .set(auth(coordA.token))
      .send({ nome: 'Fluxo Padrão' });
    expect(conflict.status).toBe(409);

    const removed = await request(app)
      .delete(`/workflow-templates/${second.body.id}?contractId=${contractAId}`)
      .set(auth(coordA.token));
    expect(removed.status).toBe(200);
    expect(removed.body.id).toBe(second.body.id);
  });

  it('aplica template no upload, SLA/papel exigido e transições até GRD/Cliente', async () => {
    // Reativa o template padrão completo (3 estágios) como default do tipo.
    const reactivated = await request(app)
      .patch(`/workflow-templates/${templateAId}?contractId=${contractAId}`)
      .set(auth(gestorA.token))
      .send({ isDefault: true, isActive: true });
    expect(reactivated.status).toBe(200);

    const uploaded = await request(app)
      .post('/documents/upload')
      .set(auth(gestorA.token))
      .send({
        contractId: contractAId,
        titulo: 'Planta com Template',
        documentTypeId: docTypeAId,
        fileKey: 'contratos/planta-template.pdf',
      });
    expect(uploaded.status).toBe(201);

    const revisionId = uploaded.body.revisions[0].id as number;
    let stamps = await prisma.approvalWorkflow.findMany({
      where: { revisionId },
      orderBy: { requestedAt: 'asc' },
    });
    expect(stamps).toHaveLength(1);
    expect(stamps[0].stage).toBe('VERIFICACAO');
    expect(stamps[0].requiredRole).toBe('COORDENADOR');
    expect(stamps[0].templateStageId).not.toBeNull();
    expect(stamps[0].dueAt).not.toBeNull();
    const slaMs = stamps[0].dueAt!.getTime() - stamps[0].requestedAt.getTime();
    expect(Math.round(slaMs / 3_600_000)).toBe(24);

    // Engenheiro não atende ao requiredRole COORDENADOR do template.
    const engDenied = await request(app)
      .post(`/approvals/${stamps[0].id}/action`)
      .set(auth(engA.token))
      .send({ status: 'APROVADO' });
    expect(engDenied.status).toBe(403);

    // Coordenador aprova a verificação → cria carimbo APROVACAO (GESTOR, 48h).
    const verifyOk = await request(app)
      .post(`/approvals/${stamps[0].id}/action`)
      .set(auth(coordA.token))
      .send({ status: 'APROVADO' });
    expect(verifyOk.status).toBe(200);

    stamps = await prisma.approvalWorkflow.findMany({
      where: { revisionId },
      orderBy: { requestedAt: 'asc' },
    });
    expect(stamps).toHaveLength(2);
    expect(stamps[1].stage).toBe('APROVACAO');
    expect(stamps[1].status).toBe('PENDENTE');
    expect(stamps[1].requiredRole).toBe('GESTOR');
    expect(stamps[1].templateStageId).not.toBeNull();
    const sla2Ms = stamps[1].dueAt!.getTime() - stamps[1].requestedAt.getTime();
    expect(Math.round(sla2Ms / 3_600_000)).toBe(48);

    // Coordenador não pode aprovar a coordenação quando template exige GESTOR.
    const coordDenied = await request(app)
      .post(`/approvals/${stamps[1].id}/action`)
      .set(auth(coordA.token))
      .send({ status: 'APROVADO' });
    expect(coordDenied.status).toBe(403);

    const approvalOk = await request(app)
      .post(`/approvals/${stamps[1].id}/action`)
      .set(auth(gestorA.token))
      .send({ status: 'APROVADO' });
    expect(approvalOk.status).toBe(200);

    const revisionAfterApproval = await prisma.revision.findUnique({
      where: { id: revisionId },
      select: { status: true },
    });
    expect(revisionAfterApproval?.status).toBe('APROVADO');

    stamps = await prisma.approvalWorkflow.findMany({
      where: { revisionId },
      orderBy: { requestedAt: 'asc' },
    });
    expect(stamps).toHaveLength(2);

    // Emissão da GRD cria o carimbo CLIENTE (estágio CLIENTE não opcional).
    const grd = await request(app)
      .post(`/contracts/${contractAId}/transmittals`)
      .set(auth(gestorA.token))
      .send({
        assunto: 'Emissão Inicial',
        proposito: 'PARA_APROVACAO',
        revisionIds: [revisionId],
      });
    expect(grd.status).toBe(202);

    stamps = await prisma.approvalWorkflow.findMany({
      where: { revisionId },
      orderBy: { requestedAt: 'asc' },
    });
    expect(stamps).toHaveLength(3);
    expect(stamps[2].stage).toBe('CLIENTE');
    expect(stamps[2].status).toBe('PENDENTE');

    const clientOk = await request(app)
      .post(`/approvals/${stamps[2].id}/action`)
      .set(auth(clienteA.token))
      .send({ status: 'APROVADO' });
    expect(clientOk.status).toBe(200);

    const finalStamps = await prisma.approvalWorkflow.findMany({
      where: { revisionId },
      orderBy: { requestedAt: 'asc' },
    });
    expect(finalStamps[2].status).toBe('APROVADO');
    expect(finalStamps[2].isClient).toBe(true);
  });

  it('pula estágio opcional e dispensa Análise do Cliente na GRD quando template permite', async () => {
    // Template default do contrato (sem tipo): somente VERIFICACAO + CLIENTE opcional.
    const simplified = await request(app)
      .post(`/workflow-templates?contractId=${contractAId}`)
      .set(auth(gestorA.token))
      .send({
        nome: 'Fluxo Direto (contrato)',
        isDefault: true,
        stages: [
          { stage: 'VERIFICACAO', slaHours: 12 },
          { stage: 'APROVACAO', isOptional: true },
          { stage: 'CLIENTE', isOptional: true },
        ],
      });
    expect(simplified.status).toBe(201);

    // Documento sem tipo usa o default do contrato.
    const uploaded = await request(app)
      .post('/documents/upload')
      .set(auth(gestorA.token))
      .send({
        contractId: contractAId,
        titulo: 'Documento Sem Tipo',
        codigoDocumento: `WF-SEM-TIPO-${Date.now()}`,
        fileKey: 'contratos/sem-tipo.pdf',
      });
    expect(uploaded.status).toBe(201);

    const revisionId = uploaded.body.revisions[0].id as number;
    let stamps = await prisma.approvalWorkflow.findMany({
      where: { revisionId },
      orderBy: { requestedAt: 'asc' },
    });
    expect(stamps).toHaveLength(1);
    expect(stamps[0].stage).toBe('VERIFICACAO');
    expect(stamps[0].requiredRole).toBeNull();
    expect(stamps[0].templateStageId).not.toBeNull();

    // Verificação limpa: APROVACAO opcional é pulada → revisão APROVADO direto.
    const approve = await request(app)
      .post(`/approvals/${stamps[0].id}/action`)
      .set(auth(gestorA.token))
      .send({ status: 'APROVADO' });
    expect(approve.status).toBe(200);

    const revision = await prisma.revision.findUnique({
      where: { id: revisionId },
      select: { status: true },
    });
    expect(revision?.status).toBe('APROVADO');

    stamps = await prisma.approvalWorkflow.findMany({
      where: { revisionId },
      orderBy: { requestedAt: 'asc' },
    });
    expect(stamps).toHaveLength(1);

    // GRD sem estágio CLIENTE obrigatório → não cria carimbo CLIENTE.
    const grd = await request(app)
      .post(`/contracts/${contractAId}/transmittals`)
      .set(auth(gestorA.token))
      .send({
        assunto: 'Emissão Direta',
        proposito: 'PARA_CONHECIMENTO',
        revisionIds: [revisionId],
      });
    expect(grd.status).toBe(202);

    const afterGrd = await prisma.approvalWorkflow.findMany({
      where: { revisionId },
      orderBy: { requestedAt: 'asc' },
    });
    expect(afterGrd).toHaveLength(1);
  });
});
