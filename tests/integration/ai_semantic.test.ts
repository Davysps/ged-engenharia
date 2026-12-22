import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http';
import { createApp } from '../../src/app';
import { prisma } from '../../src/prisma';
import { purgeOrganizationsBySlugPrefix, purgeUsersByEmailPrefix } from '../helpers/testData';

describe('Fase 5.3 — pgvector, busca semântica e assistente RAG com citações', () => {
  const app = createApp();
  const secret = process.env.JWT_SECRET || 'test_jwt_secret_12345';
  const ORG_PREFIX = 'org-f53-';
  const USER_PREFIX = 'f53-';

  const ENV_KEYS = [
    'AI_PROVIDER',
    'GEMINI_API_KEY',
    'GEMINI_API_URL',
    'GEMINI_MODEL',
    'GEMINI_EMBEDDING_MODEL',
    'OPENAI_API_KEY',
    'OPENAI_API_URL',
    'OPENAI_MODEL',
    'OPENAI_EMBEDDING_MODEL',
    'AI_MONTHLY_BUDGET_USD_CENTS',
    'AI_CHUNK_MAX_CHARS',
    'AI_CHUNK_OVERLAP_CHARS',
    'AI_MAX_CHUNKS_PER_REVISION',
    'AI_EMBEDDING_BATCH_SIZE',
    'AI_TIMEOUT_MS',
    'AI_PRICE_INPUT_USD_PER_MTOK',
    'AI_PRICE_OUTPUT_USD_PER_MTOK',
  ] as const;
  const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

  let server: Server;
  let serverBaseUrl: string;
  let serverMode:
    | 'ok'
    | 'embed-error'
    | 'completion-error'
    | 'rag-invalid'
    | 'rag-bad-shape' = 'ok';
  let nextRagResponse: { answer: string; citations: unknown[] } = {
    answer: 'Resposta padrão [1].',
    citations: [1],
  };
  let embeddingCalls = 0;
  let completionCalls = 0;
  const embeddingRequestUrls: string[] = [];
  const completionPrompts: string[] = [];

  let orgAId: number;
  let orgBId: number;
  let contractAId: number;
  let contractBId: number;
  let contractCId: number;
  let docA1Id: number;
  let docA2Id: number;
  let docA3Id: number;
  let docB1Id: number;
  let docC1Id: number;
  let revA1Id: number;
  let revA2Id: number;
  let revA3Id: number;
  let revB1Id: number;
  let revC1Id: number;
  let codigoDocA1: string;
  let gestorA: { id: number; token: string };
  let engA: { id: number; token: string };
  let leitorA: { id: number; token: string };
  let gestorB: { id: number; token: string };

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  function vectorFor(text: string): number[] {
    const vector = new Array<number>(768).fill(0);
    const normalized = text.toLowerCase();
    if (normalized.includes('bomba') || normalized.includes('vazão')) vector[0] = 1;
    else if (normalized.includes('elétric') || normalized.includes('unifilar')) vector[1] = 1;
    else if (normalized.includes('civil') || normalized.includes('fundação')) vector[2] = 1;
    else vector[3] = 1;
    return vector;
  }

  async function waitForAudit(
    where: Record<string, unknown>,
    check?: (audit: { details: unknown; [key: string]: unknown }) => boolean
  ) {
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const audit = await prisma.auditLog.findFirst({
        where: where as never,
        orderBy: { id: 'desc' },
      });
      if (audit && (!check || check(audit as never))) return audit;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return null;
  }

  beforeAll(async () => {
    for (const key of ENV_KEYS) savedEnv[key] = process.env[key];

    await purgeOrganizationsBySlugPrefix(ORG_PREFIX);
    await purgeUsersByEmailPrefix(USER_PREFIX);

    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let body: Record<string, unknown> = {};
        try {
          body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
        } catch {
          body = {};
        }
        const url = req.url ?? '';

        if (url.includes('batchEmbedContents')) {
          embeddingCalls += 1;
          embeddingRequestUrls.push(url);
          if (serverMode === 'embed-error') {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: { message: 'embedding down' } }));
            return;
          }
          const requests = Array.isArray(body.requests)
            ? (body.requests as Array<{ content?: { parts?: Array<{ text?: string }> } }>)
            : [];
          const texts = requests.map((item) => item.content?.parts?.[0]?.text ?? '');
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              embeddings: texts.map((text) => ({ values: vectorFor(text) })),
              usageMetadata: { promptTokenCount: 120, totalTokenCount: 120 },
            })
          );
          return;
        }

        if (url.includes(':generateContent')) {
          completionCalls += 1;
          const contents = Array.isArray(body.contents)
            ? (body.contents as Array<{ parts?: Array<{ text?: string }> }>)
            : [];
          completionPrompts.push(contents[0]?.parts?.[0]?.text ?? '');
          if (serverMode === 'completion-error') {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: { message: 'completion down' } }));
            return;
          }
          let text = JSON.stringify(nextRagResponse);
          if (serverMode === 'rag-invalid') text = 'resposta que não é JSON';
          if (serverMode === 'rag-bad-shape') {
            text = JSON.stringify({ answer: 'Resposta', citations: 'não é lista' });
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              candidates: [{ content: { parts: [{ text }] } }],
              usageMetadata: {
                promptTokenCount: 600,
                candidatesTokenCount: 100,
                totalTokenCount: 700,
              },
            })
          );
          return;
        }

        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'rota não suportada no servidor de teste' }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    serverBaseUrl = `http://127.0.0.1:${port}/v1beta`;

    process.env.AI_PROVIDER = 'gemini';
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    process.env.GEMINI_API_URL = serverBaseUrl;
    process.env.GEMINI_MODEL = 'gemini-2.0-flash';
    process.env.GEMINI_EMBEDDING_MODEL = 'text-embedding-004';
    delete process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_URL;
    delete process.env.OPENAI_MODEL;
    delete process.env.OPENAI_EMBEDDING_MODEL;
    process.env.AI_MONTHLY_BUDGET_USD_CENTS = '5000';
    process.env.AI_CHUNK_MAX_CHARS = '200';
    process.env.AI_CHUNK_OVERLAP_CHARS = '20';
    process.env.AI_MAX_CHUNKS_PER_REVISION = '50';
    process.env.AI_EMBEDDING_BATCH_SIZE = '1';
    process.env.AI_TIMEOUT_MS = '5000';
    delete process.env.AI_PRICE_INPUT_USD_PER_MTOK;
    delete process.env.AI_PRICE_OUTPUT_USD_PER_MTOK;

    const senhaHash = await bcrypt.hash('Senha123!', 10);
    const suffix = Date.now();

    const createUser = async (label: string) => {
      const email = `${USER_PREFIX}${label}-${suffix}@exemplo.com`;
      const user = await prisma.user.create({
        data: { nome: `F53 ${label}`, email, senhaHash, globalRole: 'USER' },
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
      data: {
        nome: 'Org F53 A',
        slug: `${ORG_PREFIX}a-${suffix}`,
        aiEnabled: true,
        aiMonthlyBudgetCents: 5000,
      },
    });
    const orgB = await prisma.organization.create({
      data: {
        nome: 'Org F53 B',
        slug: `${ORG_PREFIX}b-${suffix}`,
        aiEnabled: true,
        aiMonthlyBudgetCents: 5000,
      },
    });
    orgAId = orgA.id;
    orgBId = orgB.id;

    const clientA = await prisma.client.create({
      data: { nome: 'Cliente F53 A', organizationId: orgAId },
    });
    const clientB = await prisma.client.create({
      data: { nome: 'Cliente F53 B', organizationId: orgBId },
    });

    const contractA = await prisma.contract.create({
      data: {
        nome: 'Contrato F53 A',
        codigo: `F53-A-${suffix}`,
        clientId: clientA.id,
        aiEnabled: true,
        aiMonthlyBudgetCents: 5000,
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
        nome: 'Contrato F53 B',
        codigo: `F53-B-${suffix}`,
        clientId: clientB.id,
        aiEnabled: true,
        aiMonthlyBudgetCents: 5000,
        memberships: { create: [{ userId: gestorB.id, role: 'GESTOR' }] },
      },
    });
    const contractC = await prisma.contract.create({
      data: {
        nome: 'Contrato F53 C',
        codigo: `F53-C-${suffix}`,
        clientId: clientA.id,
        aiEnabled: false,
        memberships: { create: [{ userId: gestorA.id, role: 'GESTOR' }] },
      },
    });
    contractAId = contractA.id;
    contractBId = contractB.id;
    contractCId = contractC.id;

    const createDocWithRevision = async (data: {
      contractId: number;
      codigoDocumento: string;
      titulo: string;
      extractedText: string | null;
      versionLabel?: string;
    }) => {
      const doc = await prisma.document.create({
        data: {
          contractId: data.contractId,
          codigoDocumento: data.codigoDocumento,
          titulo: data.titulo,
          createdById: gestorA.id,
        },
      });
      const rev = await prisma.revision.create({
        data: {
          documentId: doc.id,
          versionLabel: data.versionLabel ?? 'R0',
          filePath: `contratos/${doc.id}.pdf`,
          fileHash: `hash-${doc.id}-${suffix}`,
          extractedText: data.extractedText,
        },
      });
      return { doc, rev };
    };

    const docA1 = await createDocWithRevision({
      contractId: contractAId,
      codigoDocumento: `F53-A1-${suffix}`,
      titulo: 'Bomba A1',
      versionLabel: 'R2',
      extractedText: [
        'Bomba centrífuga de processo do skid principal.',
        'A bomba opera com vazão nominal de 50 m³/h e pressão de descarga de 8 bar.',
        'O acionamento é feito por motor de indução de 75 kW com inversor de frequência.',
        'Documento de referência da bomba para operação e manutenção preventiva.',
      ].join('\n'),
    });
    const docA2 = await createDocWithRevision({
      contractId: contractAId,
      codigoDocumento: `F53-A2-${suffix}`,
      titulo: 'Elétrico A2',
      extractedText:
        'Diagrama elétrico unifilar do painel principal de 380V com proteção diferencial e aterramento.',
    });
    const docA3 = await createDocWithRevision({
      contractId: contractAId,
      codigoDocumento: `F53-A3-${suffix}`,
      titulo: 'Sem texto',
      extractedText: null,
    });
    const docB1 = await createDocWithRevision({
      contractId: contractBId,
      codigoDocumento: `F53-B1-${suffix}`,
      titulo: 'Bomba B1',
      extractedText:
        'Bomba do contrato B com dado confidencial SECRETO-B e vazão de 99 m³/h.',
    });
    const docC1 = await createDocWithRevision({
      contractId: contractCId,
      codigoDocumento: `F53-C1-${suffix}`,
      titulo: 'Bomba C1',
      extractedText: 'Bomba do contrato C desabilitado com vazão de 10 m³/h.',
    });

    docA1Id = docA1.doc.id;
    docA2Id = docA2.doc.id;
    docA3Id = docA3.doc.id;
    docB1Id = docB1.doc.id;
    docC1Id = docC1.doc.id;
    revA1Id = docA1.rev.id;
    revA2Id = docA2.rev.id;
    revA3Id = docA3.rev.id;
    revB1Id = docB1.rev.id;
    revC1Id = docC1.rev.id;
    codigoDocA1 = docA1.doc.codigoDocumento;
  }, 90_000);

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await purgeOrganizationsBySlugPrefix(ORG_PREFIX);
    await purgeUsersByEmailPrefix(USER_PREFIX);
    for (const key of ENV_KEYS) {
      const value = savedEnv[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }, 90_000);

  beforeEach(() => {
    serverMode = 'ok';
    nextRagResponse = { answer: 'Resposta padrão [1].', citations: [1] };
    embeddingCalls = 0;
    completionCalls = 0;
    embeddingRequestUrls.length = 0;
    completionPrompts.length = 0;
  });

  it('indexa revisões com RBAC, validação, idempotência, RLS/tenant e auditoria', async () => {
    const status = await request(app)
      .get(`/contracts/${contractAId}/ai/status`)
      .set(auth(leitorA.token));
    expect(status.status).toBe(200);
    expect(status.body.provider).toMatchObject({
      configured: true,
      provider: 'gemini',
      embeddingModel: 'text-embedding-004',
    });

    const leitorIndex = await request(app)
      .post(`/contracts/${contractAId}/ai/indexing`)
      .set(auth(leitorA.token))
      .send({ revisionId: revA1Id });
    expect(leitorIndex.status).toBe(403);
    expect(leitorIndex.body.code).toBe('AI_SEMANTIC_FORBIDDEN');

    const crossTenantIndex = await request(app)
      .post(`/contracts/${contractAId}/ai/indexing`)
      .set(auth(gestorB.token))
      .send({ revisionId: revA1Id });
    expect(crossTenantIndex.status).toBe(403);

    const wrongRevision = await request(app)
      .post(`/contracts/${contractAId}/ai/indexing`)
      .set(auth(gestorA.token))
      .send({ revisionId: revB1Id });
    expect(wrongRevision.status).toBe(404);
    expect(wrongRevision.body.code).toBe('AI_SEMANTIC_REVISION_NOT_FOUND');

    const noText = await request(app)
      .post(`/contracts/${contractAId}/ai/indexing`)
      .set(auth(gestorA.token))
      .send({ revisionId: revA3Id });
    expect(noText.status).toBe(422);
    expect(noText.body.code).toBe('AI_SEMANTIC_NO_TEXT');

    const invalidBody = await request(app)
      .post(`/contracts/${contractAId}/ai/indexing`)
      .set(auth(gestorA.token))
      .send({});
    expect(invalidBody.status).toBe(400);

    const callsBeforeDisabled = embeddingCalls;
    const disabled = await request(app)
      .post(`/contracts/${contractCId}/ai/indexing`)
      .set(auth(gestorA.token))
      .send({ revisionId: revC1Id });
    expect(disabled.status).toBe(403);
    expect(disabled.body.code).toBe('AI_FEATURE_DISABLED');
    expect(embeddingCalls).toBe(callsBeforeDisabled);

    const indexed = await request(app)
      .post(`/contracts/${contractAId}/ai/indexing`)
      .set(auth(engA.token))
      .send({ revisionId: revA1Id });
    expect(indexed.status).toBe(201);
    const chunks = indexed.body.chunks as number;
    expect(chunks).toBeGreaterThanOrEqual(2);
    expect(indexed.body).toMatchObject({
      revisionId: revA1Id,
      documentId: docA1Id,
      batches: chunks,
      provider: 'gemini',
      model: 'text-embedding-004',
    });
    expect(indexed.body.usage.usageLogIds).toHaveLength(chunks);
    expect(indexed.body.usage).toMatchObject({
      promptTokens: chunks * 120,
      completionTokens: 0,
      totalTokens: chunks * 120,
    });
    expect(indexed.body.usage.costUsd).toBeGreaterThan(0);
    expect(embeddingCalls).toBe(chunks);
    expect(embeddingRequestUrls[0]).toContain(
      '/v1beta/models/text-embedding-004:batchEmbedContents?key=test-gemini-key'
    );

    const storedCount = await prisma.documentChunk.count({
      where: { revisionId: revA1Id, contractId: contractAId },
    });
    expect(storedCount).toBe(chunks);
    const dims = await prisma.$queryRaw<Array<{ dims: number }>>`
      SELECT vector_dims("embedding") AS dims FROM "DocumentChunk"
      WHERE "revisionId" = ${revA1Id} LIMIT 1`;
    expect(Number(dims[0]?.dims)).toBe(768);

    const indexLogs = await prisma.aiUsageLog.findMany({
      where: {
        contractId: contractAId,
        feature: 'semantic.index',
        status: 'SUCCESS',
      },
      orderBy: { id: 'asc' },
    });
    expect(indexLogs).toHaveLength(chunks);
    expect(indexLogs[0]?.metadata).toMatchObject({
      documentId: docA1Id,
      revisionId: revA1Id,
      batch: 0,
      batchChunks: 1,
      totalChunks: chunks,
    });

    const indexedAudit = await waitForAudit({
      contractId: contractAId,
      action: 'AI_SEMANTIC_INDEXED',
      entityId: revA1Id,
    });
    expect(indexedAudit).not.toBeNull();
    expect(indexedAudit?.details).toMatchObject({
      documentId: docA1Id,
      chunks,
      provider: 'gemini',
    });

    // Reindexar substitui os chunks da revisão (idempotente, sem duplicar).
    const reindexed = await request(app)
      .post(`/contracts/${contractAId}/ai/indexing`)
      .set(auth(gestorA.token))
      .send({ revisionId: revA1Id });
    expect(reindexed.status).toBe(201);
    const countAfterReindex = await prisma.documentChunk.count({
      where: { revisionId: revA1Id },
    });
    expect(countAfterReindex).toBe(reindexed.body.chunks);

    const indexedA2 = await request(app)
      .post(`/contracts/${contractAId}/ai/indexing`)
      .set(auth(gestorA.token))
      .send({ revisionId: revA2Id });
    expect(indexedA2.status).toBe(201);
    expect(indexedA2.body.chunks).toBeGreaterThanOrEqual(1);

    const indexedB1 = await request(app)
      .post(`/contracts/${contractBId}/ai/indexing`)
      .set(auth(gestorB.token))
      .send({ revisionId: revB1Id });
    expect(indexedB1.status).toBe(201);
    expect(indexedB1.body.chunks).toBeGreaterThanOrEqual(1);
  });

  it('busca semanticamente por similaridade com filtros, RBAC e isolamento cross-tenant', async () => {
    const noAuth = await request(app)
      .post(`/contracts/${contractAId}/ai/search`)
      .send({ query: 'bomba' });
    expect(noAuth.status).toBe(401);

    const invalidQuery = await request(app)
      .post(`/contracts/${contractAId}/ai/search`)
      .set(auth(leitorA.token))
      .send({ query: 'a' });
    expect(invalidQuery.status).toBe(400);

    const invalidLimit = await request(app)
      .post(`/contracts/${contractAId}/ai/search`)
      .set(auth(leitorA.token))
      .send({ query: 'bomba', limit: 21 });
    expect(invalidLimit.status).toBe(400);

    const searchBomba = await request(app)
      .post(`/contracts/${contractAId}/ai/search`)
      .set(auth(leitorA.token))
      .send({ query: 'Qual a vazão da bomba?' });
    expect(searchBomba.status).toBe(200);
    expect(searchBomba.body.query).toBe('Qual a vazão da bomba?');
    expect(searchBomba.body.total).toBeGreaterThanOrEqual(1);
    const top = searchBomba.body.results[0];
    expect(top).toMatchObject({
      documentId: docA1Id,
      revisionId: revA1Id,
      chunkIndex: 0,
      document: { id: docA1Id, codigoDocumento: codigoDocA1, titulo: 'Bomba A1' },
      revision: { id: revA1Id, versionLabel: 'R2' },
    });
    expect(top.similarity).toBeGreaterThanOrEqual(0.99);
    expect(top.content).toContain('Bomba centrífuga');
    expect(top.snippet).toContain('Bomba');
    expect(searchBomba.body.results.every((item: { documentId: number }) =>
      [docA1Id, docA2Id].includes(item.documentId)
    )).toBe(true);
    expect(JSON.stringify(searchBomba.body)).not.toContain('SECRETO-B');
    expect(searchBomba.body.usage).toMatchObject({
      provider: 'gemini',
      model: 'text-embedding-004',
      promptTokens: 120,
      totalTokens: 120,
    });
    expect(searchBomba.body.usage.usageLogId).toBeTypeOf('number');

    const searchLog = await prisma.aiUsageLog.findFirst({
      where: {
        contractId: contractAId,
        feature: 'semantic.search',
        status: 'SUCCESS',
      },
      orderBy: { id: 'desc' },
    });
    expect(searchLog).not.toBeNull();
    expect(searchLog?.metadata).toMatchObject({ limit: 8, minSimilarity: 0 });

    const searchElectrical = await request(app)
      .post(`/contracts/${contractAId}/ai/search`)
      .set(auth(leitorA.token))
      .send({ query: 'Diagrama elétrico unifilar', limit: 1 });
    expect(searchElectrical.status).toBe(200);
    expect(searchElectrical.body.results).toHaveLength(1);
    expect(searchElectrical.body.results[0]).toMatchObject({
      documentId: docA2Id,
      revisionId: revA2Id,
      similarity: expect.any(Number),
    });
    expect(searchElectrical.body.results[0].similarity).toBeGreaterThanOrEqual(0.99);

    const filteredEmpty = await request(app)
      .post(`/contracts/${contractAId}/ai/search`)
      .set(auth(leitorA.token))
      .send({ query: 'bomba', documentId: docA2Id, minSimilarity: 0.5 });
    expect(filteredEmpty.status).toBe(200);
    expect(filteredEmpty.body.total).toBe(0);
    expect(filteredEmpty.body.results).toEqual([]);

    const filteredByDocument = await request(app)
      .post(`/contracts/${contractAId}/ai/search`)
      .set(auth(leitorA.token))
      .send({ query: 'bomba', documentId: docA2Id, limit: 5 });
    expect(filteredByDocument.status).toBe(200);
    expect(filteredByDocument.body.results.every(
      (item: { documentId: number }) => item.documentId === docA2Id
    )).toBe(true);

    const filteredByRevision = await request(app)
      .post(`/contracts/${contractAId}/ai/search`)
      .set(auth(leitorA.token))
      .send({ query: 'bomba', revisionId: revA1Id, limit: 1 });
    expect(filteredByRevision.status).toBe(200);
    expect(filteredByRevision.body.results[0]?.revisionId).toBe(revA1Id);

    // Cross-tenant: contrato B só enxerga seus próprios chunks.
    const crossTenant = await request(app)
      .post(`/contracts/${contractAId}/ai/search`)
      .set(auth(gestorB.token))
      .send({ query: 'bomba' });
    expect(crossTenant.status).toBe(403);

    const searchB = await request(app)
      .post(`/contracts/${contractBId}/ai/search`)
      .set(auth(gestorB.token))
      .send({ query: 'bomba' });
    expect(searchB.status).toBe(200);
    expect(searchB.body.total).toBe(1);
    expect(searchB.body.results[0]).toMatchObject({
      documentId: docB1Id,
      revisionId: revB1Id,
      document: { titulo: 'Bomba B1' },
    });
    expect(searchB.body.results[0].content).toContain('SECRETO-B');
    expect(JSON.stringify(searchB.body)).not.toContain('skid principal');

    const searchBForElectrical = await request(app)
      .post(`/contracts/${contractBId}/ai/search`)
      .set(auth(gestorB.token))
      .send({ query: 'Diagrama elétrico unifilar', minSimilarity: 0.5 });
    expect(searchBForElectrical.status).toBe(200);
    expect(searchBForElectrical.body.total).toBe(0);
  });

  it('responde RAG com citações validadas, sem vazamento cross-tenant e degradação', async () => {
    nextRagResponse = {
      answer: 'A vazão da bomba é 50 m³/h [1].',
      citations: [1],
    };
    const ask = await request(app)
      .post(`/contracts/${contractAId}/ai/ask`)
      .set(auth(leitorA.token))
      .send({ question: 'Qual a vazão da bomba?' });
    expect(ask.status).toBe(200);
    expect(ask.body.answer).toBe('A vazão da bomba é 50 m³/h [1].');
    expect(ask.body.citations).toHaveLength(1);
    expect(ask.body.citations[0]).toMatchObject({
      index: 1,
      documentId: docA1Id,
      revisionId: revA1Id,
      chunkIndex: 0,
      codigoDocumento: codigoDocA1,
      titulo: 'Bomba A1',
      versionLabel: 'R2',
    });
    expect(ask.body.citations[0].similarity).toBeGreaterThanOrEqual(0.99);
    expect(ask.body.citations[0].snippet).toContain('Bomba');
    expect(ask.body.usage.retrieval).toMatchObject({
      provider: 'gemini',
      model: 'text-embedding-004',
    });
    expect(ask.body.usage.answer).toMatchObject({
      provider: 'gemini',
      model: 'gemini-2.0-flash',
      promptTokens: 600,
      completionTokens: 100,
      totalTokens: 700,
    });
    expect(ask.body.usage.totalCostUsd).toBeGreaterThan(0);
    expect(completionCalls).toBe(1);
    expect(completionPrompts[0]).toContain('Qual a vazão da bomba?');
    expect(completionPrompts[0]).toContain(
      `[1] Documento: ${codigoDocA1} — Bomba A1 (Revisão R2)`
    );
    expect(completionPrompts[0]).not.toContain('SECRETO-B');
    expect(completionPrompts[0]).not.toContain('desabilitado');

    const retrieveLog = await prisma.aiUsageLog.findFirst({
      where: { contractId: contractAId, feature: 'rag.retrieve', status: 'SUCCESS' },
      orderBy: { id: 'desc' },
    });
    expect(retrieveLog).not.toBeNull();
    const answerLog = await prisma.aiUsageLog.findFirst({
      where: { contractId: contractAId, feature: 'rag.answer', status: 'SUCCESS' },
      orderBy: { id: 'desc' },
    });
    expect(answerLog).toMatchObject({
      provider: 'gemini',
      model: 'gemini-2.0-flash',
      promptTokens: 600,
      completionTokens: 100,
      totalTokens: 700,
    });
    expect(answerLog?.metadata).toMatchObject({
      questionLength: 'Qual a vazão da bomba?'.length,
    });
    expect(
      (answerLog?.metadata as { sourceCount?: number } | null)?.sourceCount
    ).toBeGreaterThanOrEqual(1);

    const ragAudit = await waitForAudit({
      contractId: contractAId,
      action: 'AI_RAG_ANSWERED',
      entityId: contractAId,
    });
    expect(ragAudit).not.toBeNull();
    expect(ragAudit?.details).toMatchObject({ citationCount: 1 });

    // Citações fora do intervalo/duplicadas são filtradas e preservam a ordem.
    const topTwo = await request(app)
      .post(`/contracts/${contractAId}/ai/search`)
      .set(auth(gestorA.token))
      .send({ query: 'Qual a vazão da bomba?', limit: 2 });
    expect(topTwo.status).toBe(200);
    expect(topTwo.body.results).toHaveLength(2);

    nextRagResponse = {
      answer: 'Ver [1] e [2] e [9].',
      citations: [9, 2, 1, 1, 'x', { index: 2 }],
    };
    const filtered = await request(app)
      .post(`/contracts/${contractAId}/ai/ask`)
      .set(auth(gestorA.token))
      .send({ question: 'Qual a vazão da bomba?', limit: 2 });
    expect(filtered.status).toBe(200);
    expect(filtered.body.citations.map((item: { index: number }) => item.index)).toEqual([2, 1]);
    expect(filtered.body.citations[0]).toMatchObject({
      chunkId: topTwo.body.results[1].chunkId,
      documentId: topTwo.body.results[1].documentId,
    });
    expect(filtered.body.citations[1]).toMatchObject({
      chunkId: topTwo.body.results[0].chunkId,
      documentId: topTwo.body.results[0].documentId,
    });

    // Sem fontes acima do limiar: não chama o modelo e não inventa citações.
    const completionsBeforeNoSources = completionCalls;
    const noSources = await request(app)
      .post(`/contracts/${contractAId}/ai/ask`)
      .set(auth(leitorA.token))
      .send({ question: 'assunto inexistente', minSimilarity: 0.9 });
    expect(noSources.status).toBe(200);
    expect(noSources.body).toMatchObject({
      answer: 'Não encontrei essa informação nos documentos disponíveis.',
      citations: [],
      usage: { answer: null },
    });
    expect(noSources.body.usage.totalCostUsd).toBeGreaterThan(0);
    expect(completionCalls).toBe(completionsBeforeNoSources);
    const noSourcesAudit = await waitForAudit(
      { contractId: contractAId, action: 'AI_RAG_ANSWERED', entityId: contractAId },
      (audit) => (audit.details as { noSources?: boolean } | null)?.noSources === true
    );
    expect(noSourcesAudit).not.toBeNull();

    // Isolamento cross-tenant na pergunta.
    const crossAsk = await request(app)
      .post(`/contracts/${contractAId}/ai/ask`)
      .set(auth(gestorB.token))
      .send({ question: 'Qual a vazão da bomba?' });
    expect(crossAsk.status).toBe(403);

    nextRagResponse = { answer: 'No contrato B a vazão é 99 m³/h [1].', citations: [1] };
    const askB = await request(app)
      .post(`/contracts/${contractBId}/ai/ask`)
      .set(auth(gestorB.token))
      .send({ question: 'Qual a vazão da bomba?' });
    expect(askB.status).toBe(200);
    expect(askB.body.citations[0]).toMatchObject({ documentId: docB1Id });
    const promptB = completionPrompts.at(-1) ?? '';
    expect(promptB).toContain('SECRETO-B');
    expect(promptB).not.toContain('skid principal');

    // Validações de payload.
    const invalidAsk = await request(app)
      .post(`/contracts/${contractAId}/ai/ask`)
      .set(auth(leitorA.token))
      .send({ question: 'x' });
    expect(invalidAsk.status).toBe(400);
    const invalidAskLimit = await request(app)
      .post(`/contracts/${contractAId}/ai/ask`)
      .set(auth(leitorA.token))
      .send({ question: 'Qual a vazão?', limit: 11 });
    expect(invalidAskLimit.status).toBe(400);

    // Respostas inválidas do provedor → 502 tipado.
    serverMode = 'rag-invalid';
    const invalidResponse = await request(app)
      .post(`/contracts/${contractAId}/ai/ask`)
      .set(auth(leitorA.token))
      .send({ question: 'Qual a vazão da bomba?' });
    expect(invalidResponse.status).toBe(502);
    expect(invalidResponse.body.code).toBe('AI_RAG_INVALID_RESPONSE');

    serverMode = 'rag-bad-shape';
    const badShape = await request(app)
      .post(`/contracts/${contractAId}/ai/ask`)
      .set(auth(leitorA.token))
      .send({ question: 'Qual a vazão da bomba?' });
    expect(badShape.status).toBe(502);
    expect(badShape.body.code).toBe('AI_RAG_INVALID_RESPONSE');

    serverMode = 'completion-error';
    const completionError = await request(app)
      .post(`/contracts/${contractAId}/ai/ask`)
      .set(auth(leitorA.token))
      .send({ question: 'Qual a vazão da bomba?' });
    expect(completionError.status).toBe(502);
    expect(completionError.body.code).toBe('AI_PROVIDER_ERROR');
    const errorAnswerLog = await prisma.aiUsageLog.findFirst({
      where: { contractId: contractAId, feature: 'rag.answer', status: 'ERROR' },
      orderBy: { id: 'desc' },
    });
    expect(errorAnswerLog).not.toBeNull();

    serverMode = 'embed-error';
    const embedError = await request(app)
      .post(`/contracts/${contractAId}/ai/search`)
      .set(auth(leitorA.token))
      .send({ query: 'bomba' });
    expect(embedError.status).toBe(502);
    expect(embedError.body.code).toBe('AI_PROVIDER_ERROR');
    const errorSearchLog = await prisma.aiUsageLog.findFirst({
      where: { contractId: contractAId, feature: 'semantic.search', status: 'ERROR' },
      orderBy: { id: 'desc' },
    });
    expect(errorSearchLog).not.toBeNull();

    // Degradação sem chave: 503 tipado e log BLOCKED, sem chamar provedor.
    serverMode = 'ok';
    const savedKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const callsBefore = embeddingCalls;
      const blockedSearch = await request(app)
        .post(`/contracts/${contractAId}/ai/search`)
        .set(auth(leitorA.token))
        .send({ query: 'bomba' });
      expect(blockedSearch.status).toBe(503);
      expect(blockedSearch.body.code).toBe('AI_NOT_CONFIGURED');

      const blockedAsk = await request(app)
        .post(`/contracts/${contractAId}/ai/ask`)
        .set(auth(leitorA.token))
        .send({ question: 'Qual a vazão da bomba?' });
      expect(blockedAsk.status).toBe(503);
      expect(blockedAsk.body.code).toBe('AI_NOT_CONFIGURED');

      const blockedIndex = await request(app)
        .post(`/contracts/${contractAId}/ai/indexing`)
        .set(auth(gestorA.token))
        .send({ revisionId: revA2Id });
      expect(blockedIndex.status).toBe(503);
      expect(blockedIndex.body.code).toBe('AI_NOT_CONFIGURED');
      expect(embeddingCalls).toBe(callsBefore);

      const blockedLog = await prisma.aiUsageLog.findFirst({
        where: {
          contractId: contractAId,
          feature: 'semantic.search',
          status: 'BLOCKED',
          errorMessage: 'AI_NOT_CONFIGURED',
        },
        orderBy: { id: 'desc' },
      });
      expect(blockedLog).not.toBeNull();
      expect(blockedLog?.provider).toBe('none');
    } finally {
      process.env.GEMINI_API_KEY = savedKey;
    }

    // Orçamento esgotado bloqueia embeddings antes de chamar o provedor.
    const budgetZero = await request(app)
      .patch(`/contracts/${contractAId}/ai/settings`)
      .set(auth(gestorA.token))
      .send({ monthlyBudgetCents: 0 });
    expect(budgetZero.status).toBe(200);
    try {
      const callsBefore = embeddingCalls;
      const overBudget = await request(app)
        .post(`/contracts/${contractAId}/ai/search`)
        .set(auth(leitorA.token))
        .send({ query: 'bomba' });
      expect(overBudget.status).toBe(429);
      expect(overBudget.body.code).toBe('AI_BUDGET_EXCEEDED');
      expect(embeddingCalls).toBe(callsBefore);
      const budgetLog = await prisma.aiUsageLog.findFirst({
        where: {
          contractId: contractAId,
          feature: 'semantic.search',
          status: 'BLOCKED',
          errorMessage: 'AI_BUDGET_EXCEEDED',
        },
        orderBy: { id: 'desc' },
      });
      expect(budgetLog).not.toBeNull();
    } finally {
      const restore = await request(app)
        .patch(`/contracts/${contractAId}/ai/settings`)
        .set(auth(gestorA.token))
        .send({ monthlyBudgetCents: 5000 });
      expect(restore.status).toBe(200);
    }

    // Sanidade: volta a funcionar após restaurar orçamento e chave.
    const afterRestore = await request(app)
      .post(`/contracts/${contractAId}/ai/search`)
      .set(auth(leitorA.token))
      .send({ query: 'bomba', limit: 1 });
    expect(afterRestore.status).toBe(200);
    expect(afterRestore.body.results[0]?.documentId).toBe(docA1Id);
    expect(orgAId).toBeTypeOf('number');
    expect(orgBId).toBeTypeOf('number');
    expect(docA3Id).toBeTypeOf('number');
    expect(docC1Id).toBeTypeOf('number');
  });
});
