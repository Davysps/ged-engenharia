import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { createHash } from 'node:crypto';
import { createApp } from '../../src/app';
import { prisma } from '../../src/prisma';
import { purgeOrganizationsBySlugPrefix, purgeUsersByEmailPrefix } from '../helpers/testData';

const originalTransmittalQueue = process.env.AWS_SQS_TRANSMITTAL_QUEUE_URL;
process.env.AWS_SQS_TRANSMITTAL_QUEUE_URL = '';
process.env.GED_INTERNAL_SECRET ??= 'grd-v2-internal-secret';

describe('GRD 2.0 — destinatários, snapshot, acknowledgment e distribuição (Fase 4.3)', () => {
  const app = createApp();
  const secret = process.env.JWT_SECRET || 'test_jwt_secret_12345';
  const ORG_PREFIX = 'org-grdv2-';
  const USER_PREFIX = 'grdv2-';

  let contractAId: number;
  let contractBId: number;

  let gestorA: { id: number; token: string };
  let engA: { id: number; token: string };
  let leitorA: { id: number; token: string };
  let gestorB: { id: number; token: string };

  let revA1R0Id: number;
  let revA1R1Id: number;
  let revA2R0Id: number;
  let revA3PendingId: number;
  let revBId: number;

  let transmittalBId: number;
  let firstTransmittalId: number;
  let firstToken: string;
  let secondTransmittalId: number;
  let secondToken1: string;
  let secondToken2: string;
  let secondSnapshotHash: string;
  let secondCreatedAt: string;

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  const tokenFromUrl = (url: string): string => url.split('/').pop() as string;

  beforeAll(async () => {
    await purgeOrganizationsBySlugPrefix(ORG_PREFIX);
    await purgeUsersByEmailPrefix(USER_PREFIX);

    const senhaHash = await bcrypt.hash('Senha123!', 10);
    const suffix = Date.now();

    const createUser = async (label: string) => {
      const user = await prisma.user.create({
        data: {
          nome: `GRD v2 ${label}`,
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
    engA = await createUser('eng-a');
    leitorA = await createUser('leitor-a');
    gestorB = await createUser('gestor-b');

    const orgA = await prisma.organization.create({
      data: { nome: 'Org GRD v2 A', slug: `${ORG_PREFIX}a-${suffix}` },
    });
    const orgB = await prisma.organization.create({
      data: { nome: 'Org GRD v2 B', slug: `${ORG_PREFIX}b-${suffix}` },
    });

    const clientA = await prisma.client.create({
      data: { nome: 'Cliente GRD v2 A', organizationId: orgA.id },
    });
    const clientB = await prisma.client.create({
      data: { nome: 'Cliente GRD v2 B', organizationId: orgB.id },
    });

    contractAId = (
      await prisma.contract.create({
        data: {
          nome: 'Contrato GRD v2 A',
          codigo: `GRD-A-${suffix}`,
          clientId: clientA.id,
          memberships: {
            create: [
              { userId: gestorA.id, role: 'GESTOR' },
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
          nome: 'Contrato GRD v2 B',
          codigo: `GRD-B-${suffix}`,
          clientId: clientB.id,
          memberships: { create: [{ userId: gestorB.id, role: 'GESTOR' }] },
        },
      })
    ).id;

    const disciplineA = await prisma.contractDiscipline.create({
      data: { contractId: contractAId, nome: 'Civil', codigo: 'CIV' },
    });

    const docA1 = await prisma.document.create({
      data: {
        contractId: contractAId,
        codigoDocumento: `GRD-DOC-1-${suffix}`,
        titulo: 'Planta de Fundações',
        createdById: gestorA.id,
        contractDisciplineId: disciplineA.id,
        revisions: {
          create: [
            {
              versionLabel: 'R0',
              filePath: `contratos/${'a'.repeat(32)}.pdf`,
              fileHash: 'hash-a1-r0',
              status: 'APROVADO',
              format: 'A2',
              informationState: 'PUBLISHED',
              suitabilityCode: 'S2',
              originalFileName: 'fundacoes-r0.pdf',
              pageCount: 2,
            },
            {
              versionLabel: 'R1',
              filePath: `contratos/${'b'.repeat(32)}.pdf`,
              fileHash: 'hash-a1-r1',
              status: 'APROVADO',
              format: 'A2',
              informationState: 'PUBLISHED',
              suitabilityCode: 'S3',
              originalFileName: 'fundacoes-r1.pdf',
              pageCount: 3,
            },
          ],
        },
      },
      include: { revisions: { orderBy: { id: 'asc' } } },
    });
    revA1R0Id = docA1.revisions[0].id;
    revA1R1Id = docA1.revisions[1].id;

    const docA2 = await prisma.document.create({
      data: {
        contractId: contractAId,
        codigoDocumento: `GRD-DOC-2-${suffix}`,
        titulo: 'Diagrama Unifilar',
        createdById: gestorA.id,
        revisions: {
          create: {
            versionLabel: 'R0',
            filePath: `contratos/${'c'.repeat(32)}.pdf`,
            fileHash: 'hash-a2-r0',
            status: 'APROVADO',
          },
        },
      },
      include: { revisions: true },
    });
    revA2R0Id = docA2.revisions[0].id;

    const docA3 = await prisma.document.create({
      data: {
        contractId: contractAId,
        codigoDocumento: `GRD-DOC-3-${suffix}`,
        titulo: 'Memorial Pendente',
        createdById: gestorA.id,
        revisions: {
          create: {
            versionLabel: 'R0',
            filePath: `contratos/${'d'.repeat(32)}.pdf`,
            fileHash: 'hash-a3-r0',
            status: 'EM_REVISAO',
          },
        },
      },
      include: { revisions: true },
    });
    revA3PendingId = docA3.revisions[0].id;

    const docB = await prisma.document.create({
      data: {
        contractId: contractBId,
        codigoDocumento: `GRD-DOC-B-${suffix}`,
        titulo: 'Documento Contrato B',
        createdById: gestorB.id,
        revisions: {
          create: {
            versionLabel: 'R0',
            filePath: `contratos/${'e'.repeat(32)}.pdf`,
            fileHash: 'hash-b-r0',
            status: 'APROVADO',
          },
        },
      },
      include: { revisions: true },
    });
    revBId = docB.revisions[0].id;

    const transmittalB = await prisma.transmittal.create({
      data: {
        contractId: contractBId,
        codigo: 'TR-0001',
        assunto: 'GRD do contrato B',
        proposito: 'PARA_CONHECIMENTO',
        createdById: gestorB.id,
      },
    });
    transmittalBId = transmittalB.id;
  });

  afterAll(async () => {
    await purgeOrganizationsBySlugPrefix(ORG_PREFIX);
    await purgeUsersByEmailPrefix(USER_PREFIX);
    if (originalTransmittalQueue === undefined) {
      delete process.env.AWS_SQS_TRANSMITTAL_QUEUE_URL;
    } else {
      process.env.AWS_SQS_TRANSMITTAL_QUEUE_URL = originalTransmittalQueue;
    }
  });

  it('emite GRD 2.0 com múltiplos destinatários, snapshot imutável, substituídos e auditoria', async () => {
    // 1) GRD legada (destinatario string) — compatibilidade e base para substituição.
    const legacy = await request(app)
      .post(`/contracts/${contractAId}/transmittals`)
      .set(auth(gestorA.token))
      .send({
        assunto: 'Emissão Original',
        destinatario: 'Cliente Original',
        proposito: 'PARA_APROVACAO',
        revisionIds: [revA1R0Id],
      });
    expect(legacy.status).toBe(202);
    expect(legacy.body.transmittal.codigo).toBe('TR-0001');
    expect(legacy.body.transmittal.destinatarios).toHaveLength(1);
    expect(legacy.body.transmittal.destinatarios[0].nome).toBe('Cliente Original');
    expect(legacy.body.acknowledgmentLinks).toHaveLength(1);
    expect(legacy.body.acknowledgmentLinks[0].url).toContain('/grd/confirmar/');
    firstTransmittalId = legacy.body.transmittal.id;
    firstToken = tokenFromUrl(legacy.body.acknowledgmentLinks[0].url);

    const storedFirstRecipient = await prisma.transmittalRecipient.findFirst({
      where: { transmittalId: firstTransmittalId },
    });
    expect(storedFirstRecipient?.tokenHash).toBe(
      createHash('sha256').update(firstToken).digest('hex')
    );
    expect(storedFirstRecipient?.tokenHash).not.toBe(firstToken);

    // 2) GRD 2.0 com 2 destinatários, revisão substituída e GRD substituída.
    const dueAt = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString();
    const created = await request(app)
      .post(`/contracts/${contractAId}/transmittals`)
      .set(auth(gestorA.token))
      .send({
        assunto: 'Reemissão Lote 1',
        mensagem: 'Revisão atualizada após retorno interno.',
        proposito: 'PARA_APROVACAO',
        destinatarios: [
          {
            nome: 'Eng. João',
            email: 'joao@exemplo.com',
            organizacao: 'Consórcio Construtor',
            tipo: 'EXTERNO',
          },
          {
            nome: 'Coordenação Interna',
            email: 'coord@empresa.com',
            organizacao: 'Bramen Tech',
            tipo: 'INTERNO',
          },
        ],
        revisionIds: [revA1R1Id, revA2R0Id],
        supersededRevisions: [
          { revisionId: revA1R1Id, supersededRevisionId: revA1R0Id },
        ],
        supersedesTransmittalId: firstTransmittalId,
        acknowledgmentDueAt: dueAt,
      });
    expect(created.status).toBe(202);
    const transmittal = created.body.transmittal;
    secondTransmittalId = transmittal.id;
    secondCreatedAt = transmittal.createdAt;
    secondSnapshotHash = transmittal.snapshotHash;

    expect(transmittal.codigo).toBe('TR-0002');
    expect(transmittal.snapshotHash).toMatch(/^[a-f0-9]{64}$/);
    expect(transmittal.acknowledgmentDueAt).toBe(dueAt);
    expect(transmittal.destinatarios).toHaveLength(2);
    expect(transmittal.destinatarios.map((r: any) => r.nome)).toEqual([
      'Eng. João',
      'Coordenação Interna',
    ]);
    expect(transmittal.destinatarios[0]).not.toHaveProperty('tokenHash');
    expect(JSON.stringify(created.body)).not.toContain('tokenHash');

    expect(created.body.acknowledgmentLinks).toHaveLength(2);
    expect(created.body.acknowledgmentLinks[0].url).toContain('/grd/confirmar/');
    secondToken1 = tokenFromUrl(created.body.acknowledgmentLinks[0].url);
    secondToken2 = tokenFromUrl(created.body.acknowledgmentLinks[1].url);

    // Snapshot imutável dos itens (metadados + hash/versão no momento da emissão).
    expect(transmittal.items).toHaveLength(2);
    const itemA1 = transmittal.items.find((item: any) => item.revisionId === revA1R1Id);
    const itemA2 = transmittal.items.find((item: any) => item.revisionId === revA2R0Id);
    expect(itemA1).toMatchObject({
      codigoDocumento: expect.stringContaining('GRD-DOC-1-'),
      titulo: 'Planta de Fundações',
      disciplina: 'Civil',
      versionLabel: 'R1',
      fileHash: 'hash-a1-r1',
      format: 'A2',
      informationState: 'PUBLISHED',
      suitabilityCode: 'S3',
      originalFileName: 'fundacoes-r1.pdf',
      pageCount: 3,
      supersededRevisionId: revA1R0Id,
    });
    expect(itemA1.snapshotAt).toBeTruthy();
    expect(itemA2).toMatchObject({
      titulo: 'Diagrama Unifilar',
      versionLabel: 'R0',
      fileHash: 'hash-a2-r0',
      supersededRevisionId: null,
    });

    // Logs de distribuição e auditoria.
    const logsNew = await prisma.transmittalDistributionLog.findMany({
      where: { transmittalId: secondTransmittalId },
    });
    expect(logsNew.some((log) => log.action === 'CREATED')).toBe(true);
    const logsOld = await prisma.transmittalDistributionLog.findMany({
      where: { transmittalId: firstTransmittalId },
    });
    expect(logsOld.some((log) => log.action === 'SUPERSEDED')).toBe(true);

    // AuditService.log é fire-and-forget — aguarda o registo assíncrono.
    let audit = null;
    for (let attempt = 0; attempt < 20 && !audit; attempt++) {
      audit = await prisma.auditLog.findFirst({
        where: { action: 'EMIT_GRD', entityId: secondTransmittalId },
      });
      if (!audit) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(audit).not.toBeNull();
    expect((audit?.details as any)?.snapshotHash).toBe(secondSnapshotHash);
    expect((audit?.details as any)?.destinatarios).toHaveLength(2);

    // Carimbos CLIENTE pendentes para as revisões emitidas.
    const clientStamps = await prisma.approvalWorkflow.findMany({
      where: {
        revisionId: { in: [revA1R1Id, revA2R0Id] },
        stage: 'CLIENTE',
        status: 'PENDENTE',
      },
    });
    expect(clientStamps).toHaveLength(2);

    // Listagem e detalhe expõem snapshot/acknowledgment sem vazar tokenHash.
    const list = await request(app)
      .get(`/contracts/${contractAId}/transmittals`)
      .set(auth(gestorA.token));
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).not.toContain('tokenHash');
    const listed = list.body.find((row: any) => row.id === secondTransmittalId);
    expect(listed.destinatarios).toHaveLength(2);
    expect(listed.supersedesTransmittal.codigo).toBe('TR-0001');
    expect(listed._count.items).toBe(2);

    const detail = await request(app)
      .get(`/contracts/${contractAId}/transmittals/${secondTransmittalId}`)
      .set(auth(gestorA.token));
    expect(detail.status).toBe(200);
    expect(detail.body.snapshotHash).toBe(secondSnapshotHash);
    expect(detail.body.distributionLogs.some((log: any) => log.action === 'CREATED')).toBe(true);
    expect(detail.body.supersedesTransmittal.codigo).toBe('TR-0001');
    expect(JSON.stringify(detail.body)).not.toContain('tokenHash');

    // Snapshot não muda quando a revisão viva é alterada depois da emissão.
    await prisma.revision.update({
      where: { id: revA1R1Id },
      data: { fileHash: 'hash-mutado-depois', versionLabel: 'R9' },
    });
    const detailAfter = await request(app)
      .get(`/contracts/${contractAId}/transmittals/${secondTransmittalId}`)
      .set(auth(gestorA.token));
    expect(detailAfter.status).toBe(200);
    expect(detailAfter.body.snapshotHash).toBe(secondSnapshotHash);
    const snapshotItem = detailAfter.body.items.find(
      (item: any) => item.revisionId === revA1R1Id
    );
    expect(snapshotItem.fileHash).toBe('hash-a1-r1');
    expect(snapshotItem.versionLabel).toBe('R1');

    // Revisões aprovadas expõem revisões anteriores para o campo "substituídos".
    const approved = await request(app)
      .get(`/contracts/${contractAId}/transmittals/approved-revisions`)
      .set(auth(gestorA.token));
    expect(approved.status).toBe(200);
    const docA1Entry = approved.body.find((row: any) =>
      row.codigoDocumento.includes('GRD-DOC-1-')
    );
    expect(docA1Entry.previousRevisions.some((rev: any) => rev.id === revA1R0Id)).toBe(true);
  });

  it('webhook interno conclui/falha o processamento sem alterar o snapshot', async () => {
    const noSecret = await request(app)
      .patch(`/webhooks/transmittals/${secondTransmittalId}/complete`)
      .send({ zipUrl: 'https://cdn/grd.zip', pdfCapaUrl: 'https://cdn/capa.pdf' });
    expect(noSecret.status).toBe(401);

    const wrongSecret = await request(app)
      .patch(`/webhooks/transmittals/${secondTransmittalId}/complete`)
      .set('x-internal-secret', 'segredo-errado')
      .send({ zipUrl: 'https://cdn/grd.zip', pdfCapaUrl: 'https://cdn/capa.pdf' });
    expect(wrongSecret.status).toBe(401);

    const completed = await request(app)
      .patch(`/webhooks/transmittals/${secondTransmittalId}/complete`)
      .set('x-internal-secret', process.env.GED_INTERNAL_SECRET as string)
      .send({ zipUrl: 'https://cdn/grd.zip', pdfCapaUrl: 'https://cdn/capa.pdf' });
    expect(completed.status).toBe(200);

    const afterComplete = await prisma.transmittal.findUnique({
      where: { id: secondTransmittalId },
      select: { status: true, zipUrl: true, pdfCapaUrl: true, snapshotHash: true, createdAt: true },
    });
    expect(afterComplete).toMatchObject({
      status: 'CONCLUIDO',
      zipUrl: 'https://cdn/grd.zip',
      pdfCapaUrl: 'https://cdn/capa.pdf',
      snapshotHash: secondSnapshotHash,
    });
    expect(afterComplete?.createdAt.toISOString()).toBe(new Date(secondCreatedAt).toISOString());

    const logs = await prisma.transmittalDistributionLog.findMany({
      where: { transmittalId: secondTransmittalId },
    });
    expect(logs.some((log) => log.action === 'WORKER_COMPLETED')).toBe(true);

    const failed = await request(app)
      .patch(`/webhooks/transmittals/${firstTransmittalId}/complete`)
      .set('x-internal-secret', process.env.GED_INTERNAL_SECRET as string)
      .send({ errorMsg: 'Falha ao baixar PDF do S3' });
    expect(failed.status).toBe(200);
    const firstAfter = await prisma.transmittal.findUnique({
      where: { id: firstTransmittalId },
      select: { status: true },
    });
    expect(firstAfter?.status).toBe('ERRO');
    const failedLogs = await prisma.transmittalDistributionLog.findMany({
      where: { transmittalId: firstTransmittalId },
    });
    expect(failedLogs.some((log) => log.action === 'WORKER_FAILED')).toBe(true);
  });

  it('acknowledgment público por link sem login: preview, confirmação, replay, expiração e revogação', async () => {
    // Preview público sem Authorization.
    const preview = await request(app).get(`/public/transmittals/ack/${secondToken1}`);
    expect(preview.status).toBe(200);
    expect(preview.body.recipient.nome).toBe('Eng. João');
    expect(preview.body.recipient.status).toBe('PENDENTE');
    expect(preview.body.recipient.viewedAt).toBeTruthy();
    expect(preview.body.transmittal.codigo).toBe('TR-0002');
    expect(preview.body.transmittal.items).toHaveLength(2);
    expect(preview.body.transmittal.snapshotHash).toBe(secondSnapshotHash);
    expect(preview.body.transmittal.items[0]).not.toHaveProperty('filePath');

    // Segundo GET não duplica log VIEWED.
    await request(app).get(`/public/transmittals/ack/${secondToken1}`);
    const viewedLogs = await prisma.transmittalDistributionLog.findMany({
      where: {
        transmittalId: secondTransmittalId,
        action: 'VIEWED',
      },
    });
    expect(viewedLogs).toHaveLength(1);

    // Confirmação pública.
    const confirm = await request(app)
      .post(`/public/transmittals/ack/${secondToken1}`)
      .send({ nome: 'João da Silva', note: 'Recebido e conferido.' });
    expect(confirm.status).toBe(200);
    expect(confirm.body.recipient.status).toBe('CONFIRMADO');
    expect(confirm.body.recipient.acknowledgmentName).toBe('João da Silva');
    expect(confirm.body.recipient.acknowledgedAt).toBeTruthy();
    expect(confirm.body.recipient.acknowledgmentNote).toBe('Recebido e conferido.');
    expect(confirm.body.transmittal.codigo).toBe('TR-0002');

    const stored = await prisma.transmittalRecipient.findFirst({
      where: { transmittalId: secondTransmittalId, email: 'joao@exemplo.com' },
    });
    expect(stored?.status).toBe('CONFIRMADO');
    expect(stored?.acknowledgmentIp).toBeTruthy();
    const ackLogs = await prisma.transmittalDistributionLog.findMany({
      where: { transmittalId: secondTransmittalId, action: 'ACKNOWLEDGED' },
    });
    expect(ackLogs).toHaveLength(1);

    // Replay do mesmo link é bloqueado.
    const replay = await request(app)
      .post(`/public/transmittals/ack/${secondToken1}`)
      .send({ nome: 'Outro Nome' });
    expect(replay.status).toBe(409);
    expect(replay.body.code).toBe('ACK_ALREADY_CONFIRMED');

    const previewConfirmed = await request(app).get(`/public/transmittals/ack/${secondToken1}`);
    expect(previewConfirmed.status).toBe(200);
    expect(previewConfirmed.body.recipient.status).toBe('CONFIRMADO');

    // Tokens inválidos/curtos retornam 404 genérico.
    const invalid = await request(app).get(
      '/public/transmittals/ack/token-invalido-com-tamanho-suficiente'
    );
    expect(invalid.status).toBe(404);
    expect(invalid.body.code).toBe('ACK_LINK_NOT_FOUND');
    const invalidPost = await request(app)
      .post('/public/transmittals/ack/token-invalido-com-tamanho-suficiente')
      .send({});
    expect(invalidPost.status).toBe(404);
    const shortToken = await request(app).get('/public/transmittals/ack/abc');
    expect(shortToken.status).toBe(404);

    // Payload inválido na confirmação (nome muito curto) → 400.
    const recipient2 = await prisma.transmittalRecipient.findFirst({
      where: { transmittalId: secondTransmittalId, email: 'coord@empresa.com' },
    });
    expect(recipient2).not.toBeNull();
    const invalidPayload = await request(app)
      .post(`/public/transmittals/ack/${secondToken2}`)
      .send({ nome: 'X' });
    expect(invalidPayload.status).toBe(400);

    // Expiração: token expirado → 410 e status EXPIRADO (com log EXPIRED).
    await prisma.transmittalRecipient.update({
      where: { id: recipient2!.id },
      data: { tokenExpiresAt: new Date(Date.now() - 60_000) },
    });
    const expiredPreview = await request(app).get(`/public/transmittals/ack/${secondToken2}`);
    expect(expiredPreview.status).toBe(410);
    expect(expiredPreview.body.code).toBe('ACK_LINK_EXPIRED');
    const storedExpired = await prisma.transmittalRecipient.findUnique({
      where: { id: recipient2!.id },
      select: { status: true },
    });
    expect(storedExpired?.status).toBe('EXPIRADO');
    const expiredLogs = await prisma.transmittalDistributionLog.findMany({
      where: { transmittalId: secondTransmittalId, action: 'EXPIRED' },
    });
    expect(expiredLogs).toHaveLength(1);

    const expiredPost = await request(app)
      .post(`/public/transmittals/ack/${secondToken2}`)
      .send({});
    expect(expiredPost.status).toBe(410);
    expect(expiredPost.body.code).toBe('ACK_LINK_EXPIRED');

    // Revogação explícita → 410 nas duas rotas.
    await prisma.transmittalRecipient.update({
      where: { id: recipient2!.id },
      data: { status: 'REVOGADO' },
    });
    const revokedPreview = await request(app).get(`/public/transmittals/ack/${secondToken2}`);
    expect(revokedPreview.status).toBe(410);
    expect(revokedPreview.body.code).toBe('ACK_LINK_REVOKED');
    const revokedPost = await request(app)
      .post(`/public/transmittals/ack/${secondToken2}`)
      .send({});
    expect(revokedPost.status).toBe(410);
    expect(revokedPost.body.code).toBe('ACK_LINK_REVOKED');
  });

  it('isola tenants e aplica RBAC nas rotas de GRD 2.0', async () => {
    // gestorB não é membro do contrato A → 403.
    const listAAsB = await request(app)
      .get(`/contracts/${contractAId}/transmittals`)
      .set(auth(gestorB.token));
    expect(listAAsB.status).toBe(403);

    const createAAsB = await request(app)
      .post(`/contracts/${contractAId}/transmittals`)
      .set(auth(gestorB.token))
      .send({ assunto: 'Invasão', proposito: 'PARA_CONHECIMENTO', revisionIds: [revA1R1Id] });
    expect(createAAsB.status).toBe(403);

    // gestorB é membro do contrato B, mas não enxerga GRD do contrato A no path B → 404.
    const detailCross = await request(app)
      .get(`/contracts/${contractBId}/transmittals/${secondTransmittalId}`)
      .set(auth(gestorB.token));
    expect(detailCross.status).toBe(404);

    // gestorA não é membro do contrato B → 403.
    const listBAsA = await request(app)
      .get(`/contracts/${contractBId}/transmittals`)
      .set(auth(gestorA.token));
    expect(listBAsA.status).toBe(403);

    // LEITOR não emite GRD.
    const leitorCreate = await request(app)
      .post(`/contracts/${contractAId}/transmittals`)
      .set(auth(leitorA.token))
      .send({ assunto: 'Sem permissão', proposito: 'PARA_CONHECIMENTO', revisionIds: [revA1R1Id] });
    expect(leitorCreate.status).toBe(403);

    // ENGENHEIRO pode emitir GRD (RBAC permitido) — lote de contrato A.
    const engCreate = await request(app)
      .post(`/contracts/${contractAId}/transmittals`)
      .set(auth(engA.token))
      .send({ assunto: 'Emissão por engenheiro', proposito: 'PARA_CONHECIMENTO', revisionIds: [revA2R0Id] });
    expect(engCreate.status).toBe(202);

    // Revisão de outro contrato no lote → 400 gatekeeper.
    const crossRevision = await request(app)
      .post(`/contracts/${contractAId}/transmittals`)
      .set(auth(gestorA.token))
      .send({ assunto: 'Cross', proposito: 'PARA_CONHECIMENTO', revisionIds: [revBId] });
    expect(crossRevision.status).toBe(400);

    // GRD de outro contrato como substituída → 400.
    const crossSupersede = await request(app)
      .post(`/contracts/${contractAId}/transmittals`)
      .set(auth(gestorA.token))
      .send({
        assunto: 'Cross supersede',
        proposito: 'PARA_CONHECIMENTO',
        revisionIds: [revA2R0Id],
        supersedesTransmittalId: transmittalBId,
      });
    expect(crossSupersede.status).toBe(400);
  });

  it('valida substituídos, duplicidades, gatekeeper e prazos na emissão', async () => {
    // Revisão substituída de outro contrato → 400.
    const crossSuperseded = await request(app)
      .post(`/contracts/${contractAId}/transmittals`)
      .set(auth(gestorA.token))
      .send({
        assunto: 'Substituída cross',
        proposito: 'PARA_CONHECIMENTO',
        revisionIds: [revA2R0Id],
        supersededRevisions: [{ revisionId: revA2R0Id, supersededRevisionId: revBId }],
      });
    expect(crossSuperseded.status).toBe(400);

    // Revisão substituída de outro documento do mesmo contrato → 400.
    const otherDoc = await request(app)
      .post(`/contracts/${contractAId}/transmittals`)
      .set(auth(gestorA.token))
      .send({
        assunto: 'Substituída outro doc',
        proposito: 'PARA_CONHECIMENTO',
        revisionIds: [revA1R1Id],
        supersededRevisions: [{ revisionId: revA1R1Id, supersededRevisionId: revA2R0Id }],
      });
    expect(otherDoc.status).toBe(400);

    // Referência a item fora do lote → 400.
    const notInBatch = await request(app)
      .post(`/contracts/${contractAId}/transmittals`)
      .set(auth(gestorA.token))
      .send({
        assunto: 'Fora do lote',
        proposito: 'PARA_CONHECIMENTO',
        revisionIds: [revA2R0Id],
        supersededRevisions: [{ revisionId: revA1R1Id, supersededRevisionId: revA1R0Id }],
      });
    expect(notInBatch.status).toBe(400);

    // Autorreferência → 400.
    const selfSupersede = await request(app)
      .post(`/contracts/${contractAId}/transmittals`)
      .set(auth(gestorA.token))
      .send({
        assunto: 'Auto substituição',
        proposito: 'PARA_CONHECIMENTO',
        revisionIds: [revA1R1Id],
        supersededRevisions: [{ revisionId: revA1R1Id, supersededRevisionId: revA1R1Id }],
      });
    expect(selfSupersede.status).toBe(400);

    // Mais de uma substituição para o mesmo item do lote → 400.
    const duplicateSupersede = await request(app)
      .post(`/contracts/${contractAId}/transmittals`)
      .set(auth(gestorA.token))
      .send({
        assunto: 'Duas substituições',
        proposito: 'PARA_CONHECIMENTO',
        revisionIds: [revA1R1Id],
        supersededRevisions: [
          { revisionId: revA1R1Id, supersededRevisionId: revA1R0Id },
          { revisionId: revA1R1Id, supersededRevisionId: revA2R0Id },
        ],
      });
    expect(duplicateSupersede.status).toBe(400);

    // Revisões duplicadas no lote → 400.
    const duplicateBatch = await request(app)
      .post(`/contracts/${contractAId}/transmittals`)
      .set(auth(gestorA.token))
      .send({
        assunto: 'Lote duplicado',
        proposito: 'PARA_CONHECIMENTO',
        revisionIds: [revA2R0Id, revA2R0Id],
      });
    expect(duplicateBatch.status).toBe(400);

    // GRD já substituída → 409.
    const alreadySuperseded = await request(app)
      .post(`/contracts/${contractAId}/transmittals`)
      .set(auth(gestorA.token))
      .send({
        assunto: 'Substituir de novo',
        proposito: 'PARA_CONHECIMENTO',
        revisionIds: [revA2R0Id],
        supersedesTransmittalId: firstTransmittalId,
      });
    expect(alreadySuperseded.status).toBe(409);
    expect(alreadySuperseded.body.code).toBe('TRANSMITTAL_ALREADY_SUPERSEDED');

    // Gatekeeper: revisão não aprovada → 400.
    const pending = await request(app)
      .post(`/contracts/${contractAId}/transmittals`)
      .set(auth(gestorA.token))
      .send({ assunto: 'Pendente', proposito: 'PARA_CONHECIMENTO', revisionIds: [revA3PendingId] });
    expect(pending.status).toBe(400);

    // Prazo de acknowledgment no passado → 400.
    const pastDue = await request(app)
      .post(`/contracts/${contractAId}/transmittals`)
      .set(auth(gestorA.token))
      .send({
        assunto: 'Prazo passado',
        proposito: 'PARA_CONHECIMENTO',
        revisionIds: [revA2R0Id],
        acknowledgmentDueAt: new Date(Date.now() - 60_000).toISOString(),
      });
    expect(pastDue.status).toBe(400);

    // Payload inválido (Zod) → 400.
    const invalidPayload = await request(app)
      .post(`/contracts/${contractAId}/transmittals`)
      .set(auth(gestorA.token))
      .send({ proposito: 'PARA_CONHECIMENTO', revisionIds: [revA2R0Id] });
    expect(invalidPayload.status).toBe(400);
  });
});
