import request from 'supertest';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { createServer, type Server } from 'node:http';
import { createApp } from '../../src/app';
import { prisma } from '../../src/prisma';
import { collaborationHub } from '../../src/modules/collaboration/collaborationHub';
import { purgeOrganizationsBySlugPrefix, purgeUsersByEmailPrefix } from '../helpers/testData';

process.env.GED_INTERNAL_SECRET ??= 'f64-collab-internal-secret';

describe('Fase 6.4 - Colaboração em tempo real (comentários, presença, RBAC, isolamento)', () => {
  const app = createApp();
  const secret = process.env.JWT_SECRET || 'test_jwt_secret_12345';
  const ORG_PREFIX = 'org-f64col-';
  const USER_PREFIX = 'f64col-';

  let orgAId: number;
  let orgBId: number;
  let contractAId: number;
  let contractBId: number;
  let docAId: number;
  let revAId: number;
  let docBId: number;
  let revBId: number;

  let gestorA: { id: number; token: string };
  let engA: { id: number; token: string };
  let leitorA: { id: number; token: string };
  let gestorB: { id: number; token: string };

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    await purgeOrganizationsBySlugPrefix(ORG_PREFIX);
    await purgeUsersByEmailPrefix(USER_PREFIX);

    const senhaHash = await bcrypt.hash('Senha123!', 10);
    const suffix = Date.now();
    const createUser = async (label: string) => {
      const email = `${USER_PREFIX}${label}-${suffix}@exemplo.com`;
      const user = await prisma.user.create({
        data: { nome: `F64 ${label}`, email, senhaHash, globalRole: 'USER', isClient: false },
      });
      return { id: user.id, token: jwt.sign({ userId: user.id, globalRole: 'USER' }, secret) };
    };

    gestorA = await createUser('gestor-a');
    engA = await createUser('eng-a');
    leitorA = await createUser('leitor-a');
    gestorB = await createUser('gestor-b');

    const orgA = await prisma.organization.create({ data: { nome: 'Org F64 A', slug: `${ORG_PREFIX}a-${suffix}` } });
    const orgB = await prisma.organization.create({ data: { nome: 'Org F64 B', slug: `${ORG_PREFIX}b-${suffix}` } });
    orgAId = orgA.id;
    orgBId = orgB.id;

    const clientA = await prisma.client.create({ data: { nome: 'Cliente F64 A', organizationId: orgAId } });
    const clientB = await prisma.client.create({ data: { nome: 'Cliente F64 B', organizationId: orgBId } });

    const contractA = await prisma.contract.create({
      data: {
        nome: 'Contrato F64 A',
        codigo: `F64-A-${suffix}`,
        clientId: clientA.id,
        memberships: {
          create: [
            { userId: gestorA.id, role: 'GESTOR' },
            { userId: engA.id, role: 'ENGENHEIRO' },
            { userId: leitorA.id, role: 'LEITOR' },
          ],
        },
      },
    });
    const contractB = await prisma.contract.create({
      data: {
        nome: 'Contrato F64 B',
        codigo: `F64-B-${suffix}`,
        clientId: clientB.id,
        memberships: { create: [{ userId: gestorB.id, role: 'GESTOR' }] },
      },
    });
    contractAId = contractA.id;
    contractBId = contractB.id;

    const docA = await prisma.document.create({
      data: {
        contract: { connect: { id: contractAId } },
        codigoDocumento: `DOC-F64-A-${suffix}`,
        titulo: 'Documento Colab A',

        createdBy: { connect: { id: gestorA.id } },
        revisions: { create: { versionLabel: 'R0', filePath: `contracts/f64-${suffix}-a.pdf`, fileHash: `hash-f64-a-${suffix}`, status: 'APROVADO' } },
      },
      include: { revisions: true },
    });
    docAId = docA.id;
    revAId = docA.revisions[0].id;

    const docB = await prisma.document.create({
      data: {
        contract: { connect: { id: contractBId } },
        codigoDocumento: `DOC-F64-B-${suffix}`,
        titulo: 'Documento Colab B',

        createdBy: { connect: { id: gestorB.id } },
        revisions: { create: { versionLabel: 'R0', filePath: `contracts/f64-${suffix}-b.pdf`, fileHash: `hash-f64-b-${suffix}`, status: 'APROVADO' } },
      },
      include: { revisions: true },
    });
    docBId = docB.id;
    revBId = docB.revisions[0].id;
  });

  afterAll(async () => {
    collaborationHub.closeAll();
    await purgeOrganizationsBySlugPrefix(ORG_PREFIX);
    await purgeUsersByEmailPrefix(USER_PREFIX);
    await prisma.$disconnect();
  });

  it('membro interno cria/lista comentário e SSE recebe evento + presença sem vazar cross-tenant', async () => {
    const server: Server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const baseUrl = `http://127.0.0.1:${port}`;
    const controller = new AbortController();

    try {
      const response = await fetch(`${baseUrl}/contracts/${contractAId}/collaboration/events?documentId=${docAId}`, {
        headers: auth(gestorA.token),
        signal: controller.signal,
      });
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('text/event-stream');

      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      const readUntil = async (needle: string, timeoutMs = 5000) => {
        const deadline = Date.now() + timeoutMs;
        while (!buffer.includes(needle)) {
          if (Date.now() > deadline) throw new Error(`Timeout aguardando SSE: ${needle}\nBuffer: ${buffer}`);
          const chunk = await reader.read();
          if (chunk.done) throw new Error(`SSE encerrou antes de ${needle}`);
          buffer += decoder.decode(chunk.value, { stream: true });
        }
      };

      await readUntil('event: ready');
      await readUntil('event: presence.updated');
      expect(buffer).toContain(`"documentId":${docAId}`);

      const createRes = await request(app)
        .post(`/contracts/${contractAId}/collaboration/comments`)
        .query({ documentId: docAId })
        .set(auth(engA.token))
        .send({ body: 'Comentário em tempo real', revisionId: revAId });
      expect(createRes.status).toBe(201);
      expect(createRes.body.comment).toMatchObject({
        contractId: contractAId,
        documentId: docAId,
        revisionId: revAId,
        body: 'Comentário em tempo real',
        status: 'OPEN',
      });

      await readUntil('event: comment.created');
      expect(buffer).toContain('Comentário em tempo real');
      // nunca deve conter contrato/documento B
      expect(buffer).not.toContain(`"contractId":${contractBId}`);
      expect(buffer).not.toContain(`DOC-F64-B`);

      const listRes = await request(app)
        .get(`/contracts/${contractAId}/collaboration/comments`)
        .query({ documentId: docAId })
        .set(auth(leitorA.token));
      expect(listRes.status).toBe(200);
      expect(listRes.body.comments).toHaveLength(1);
      expect(listRes.body.comments[0].author.nome).toContain('F64 eng-a');
    } finally {
      controller.abort();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('nega escrita para LEITOR e nega acesso cross-tenant', async () => {
    const forbidden = await request(app)
      .post(`/contracts/${contractAId}/collaboration/comments`)
      .query({ documentId: docAId })
      .set(auth(leitorA.token))
      .send({ body: 'não pode' });
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.code).toBe('COLLAB_FORBIDDEN');

    // gestor B tenta ler/criar no contrato A -> membership middleware bloqueia (403/404)
    const crossRead = await request(app)
      .get(`/contracts/${contractAId}/collaboration/comments`)
      .query({ documentId: docAId })
      .set(auth(gestorB.token));
    expect([403, 404]).toContain(crossRead.status);

    const crossCreate = await request(app)
      .post(`/contracts/${contractAId}/collaboration/comments`)
      .query({ documentId: docAId })
      .set(auth(gestorB.token))
      .send({ body: 'vazamento' });
    expect([403, 404]).toContain(crossCreate.status);

    // mesmo com contrato B válido, não pode usar documentId de A
    const crossDoc = await request(app)
      .get(`/contracts/${contractBId}/collaboration/comments`)
      .query({ documentId: docAId })
      .set(auth(gestorB.token));
    expect(crossDoc.status).toBe(404);
    expect(crossDoc.body.code).toBe('COLLAB_DOCUMENT_NOT_FOUND');

    // garante que comentário não vazou para contrato B
    const listB = await request(app)
      .get(`/contracts/${contractBId}/collaboration/comments`)
      .query({ documentId: docBId })
      .set(auth(gestorB.token));
    expect(listB.status).toBe(200);
    expect(listB.body.comments).toHaveLength(0);
  });

  it('autor edita/resolve/exclui o próprio comentário; outro membro interno não', async () => {
    const created = await request(app)
      .post(`/contracts/${contractAId}/collaboration/comments`)
      .query({ documentId: docAId })
      .set(auth(engA.token))
      .send({ body: 'vou resolver' });
    expect(created.status).toBe(201);
    const commentId = created.body.comment.id as number;

    const otherEdit = await request(app)
      .patch(`/contracts/${contractAId}/collaboration/comments/${commentId}`)
      .set(auth(leitorA.token))
      .send({ resolved: true });
    // leitor nem passa no RBAC de manage? update exige ser autor ou gestor; leitor não é autor
    expect([403, 404]).toContain(otherEdit.status);

    const otherEngEdit = await request(app)
      .patch(`/contracts/${contractAId}/collaboration/comments/${commentId}`)
      .set(auth(gestorA.token))
      .send({ body: 'gestor ajustou' });
    // gestor pode gerenciar
    expect(otherEngEdit.status).toBe(200);
    expect(otherEngEdit.body.comment.body).toBe('gestor ajustou');

    const resolveRes = await request(app)
      .patch(`/contracts/${contractAId}/collaboration/comments/${commentId}`)
      .set(auth(engA.token))
      .send({ resolved: true });
    expect(resolveRes.status).toBe(200);
    expect(resolveRes.body.comment.status).toBe('RESOLVED');
    expect(resolveRes.body.comment.resolvedBy.id).toBe(engA.id);

    const delForbidden = await request(app)
      .delete(`/contracts/${contractAId}/collaboration/comments/${commentId}`)
      .set(auth(leitorA.token));
    expect([403, 404]).toContain(delForbidden.status);

    const delOk = await request(app)
      .delete(`/contracts/${contractAId}/collaboration/comments/${commentId}`)
      .set(auth(engA.token));
    expect(delOk.status).toBe(200);
    expect(delOk.body).toMatchObject({ deleted: true, commentId });
  });
});




