import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http';
import { createApp } from '../../src/app';
import { prisma } from '../../src/prisma';
import { purgeOrganizationsBySlugPrefix, purgeUsersByEmailPrefix } from '../helpers/testData';

describe('Fase 5.2 — Extração de carimbo/legenda com revisão humana', () => {
  const app = createApp();
  const secret = process.env.JWT_SECRET || 'test_jwt_secret_12345';
  const ORG_PREFIX = 'org-f52-';
  const USER_PREFIX = 'f52-';

  const ENV_KEYS = [
    'AI_PROVIDER',
    'GEMINI_API_KEY',
    'GEMINI_API_URL',
    'GEMINI_MODEL',
    'OPENAI_API_KEY',
    'OPENAI_API_URL',
    'AI_MONTHLY_BUDGET_USD_CENTS',
    'AI_EXTRACTION_MAX_CHARS',
  ] as const;
  const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

  let server: Server;
  let serverBaseUrl: string;
  let serverMode: 'ok' | 'invalid-json' | 'error' = 'ok';
  let nextFields: Array<{ key: string; value: string; confidence: number }> = [];
  let providerCalls = 0;
  const providerRequests: Array<Record<string, unknown>> = [];

  let orgAId: number;
  let orgBId: number;
  let contractAId: number;
  let contractBId: number;
  let disciplineId: number;
  let docA1Id: number;
  let docA2Id: number;
  let docB1Id: number;
  let revA1Id: number;
  let revA2Id: number;
  let revA3Id: number;
  let revB1Id: number;
  let gestorA: { id: number; token: string };
  let engA: { id: number; token: string };
  let docA: { id: number; token: string };
  let leitorA: { id: number; token: string };
  let gestorB: { id: number; token: string };

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function waitForAudit(where: Record<string, unknown>) {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const audit = await prisma.auditLog.findFirst({
        where: where as never,
        orderBy: { id: 'desc' },
      });
      if (audit) return audit;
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
        providerCalls += 1;
        const raw = Buffer.concat(chunks).toString('utf8');
        try {
          providerRequests.push(raw ? (JSON.parse(raw) as Record<string, unknown>) : {});
        } catch {
          providerRequests.push({});
        }

        if (serverMode === 'error') {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'upstream down' } }));
          return;
        }
        if (serverMode === 'invalid-json') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: 'resposta que não é JSON' }] } }],
              usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20, totalTokenCount: 120 },
            })
          );
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [{ text: JSON.stringify({ fields: nextFields }) }],
                },
              },
            ],
            usageMetadata: {
              promptTokenCount: 800,
              candidatesTokenCount: 200,
              totalTokenCount: 1000,
            },
          })
        );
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
    delete process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_URL;
    process.env.AI_MONTHLY_BUDGET_USD_CENTS = '5000';
    delete process.env.AI_EXTRACTION_MAX_CHARS;

    const senhaHash = await bcrypt.hash('Senha123!', 10);
    const suffix = Date.now();

    const createUser = async (label: string) => {
      const email = `${USER_PREFIX}${label}-${suffix}@exemplo.com`;
      const user = await prisma.user.create({
        data: { nome: `F52 ${label}`, email, senhaHash, globalRole: 'USER' },
      });
      return {
        id: user.id,
        token: jwt.sign({ userId: user.id, globalRole: 'USER' }, secret),
      };
    };

    gestorA = await createUser('gestor-a');
    engA = await createUser('eng-a');
    docA = await createUser('doc-a');
    leitorA = await createUser('leitor-a');
    gestorB = await createUser('gestor-b');

    const orgA = await prisma.organization.create({
      data: {
        nome: 'Org F52 A',
        slug: `${ORG_PREFIX}a-${suffix}`,
        aiEnabled: true,
        aiMonthlyBudgetCents: 5000,
      },
    });
    const orgB = await prisma.organization.create({
      data: { nome: 'Org F52 B', slug: `${ORG_PREFIX}b-${suffix}` },
    });
    orgAId = orgA.id;
    orgBId = orgB.id;

    await prisma.organizationMembership.createMany({
      data: [
        { organizationId: orgAId, userId: gestorA.id, role: 'ORG_ADMIN' },
        { organizationId: orgBId, userId: gestorB.id, role: 'ORG_ADMIN' },
      ],
    });

    const clientA = await prisma.client.create({
      data: { nome: 'Cliente F52 A', organizationId: orgAId },
    });
    const clientB = await prisma.client.create({
      data: { nome: 'Cliente F52 B', organizationId: orgBId },
    });

    const contractA = await prisma.contract.create({
      data: {
        nome: 'Contrato F52 A',
        codigo: `F52-A-${suffix}`,
        clientId: clientA.id,
        aiEnabled: true,
        aiMonthlyBudgetCents: 5000,
        memberships: {
          create: [
            { userId: gestorA.id, role: 'GESTOR' },
            { userId: engA.id, role: 'ENGENHEIRO' },
            { userId: docA.id, role: 'DOC_CONTROL' },
            { userId: leitorA.id, role: 'LEITOR' },
          ],
        },
      },
    });
    const contractB = await prisma.contract.create({
      data: {
        nome: 'Contrato F52 B',
        codigo: `F52-B-${suffix}`,
        clientId: clientB.id,
        memberships: { create: [{ userId: gestorB.id, role: 'GESTOR' }] },
      },
    });
    contractAId = contractA.id;
    contractBId = contractB.id;

    const discipline = await prisma.contractDiscipline.create({
      data: { contractId: contractAId, nome: 'Mecânica', codigo: 'MEC' },
    });
    disciplineId = discipline.id;

    const createDocWithRevision = async (data: {
      contractId: number;
      codigoDocumento: string;
      titulo: string;
      metadata?: Record<string, unknown>;
      extractedText: string | null;
      versionLabel?: string;
    }) => {
      const doc = await prisma.document.create({
        data: {
          contractId: data.contractId,
          codigoDocumento: data.codigoDocumento,
          titulo: data.titulo,
          ...(data.metadata ? { metadata: data.metadata } : {}),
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
      return { docId: doc.id, revId: rev.id };
    };

    const docA1 = await createDocWithRevision({
      contractId: contractAId,
      codigoDocumento: `F52-A1-${suffix}`,
      titulo: 'Original A1',
      metadata: { origem: 'teste', carimbo: { emissor: 'antigo', folha: '1/1' } },
      extractedText: 'CARIMBO TÉCNICO\nCódigo: MEC-100\nTítulo: Planta de detalhe\nDisciplina: MEC',
    });
    docA1Id = docA1.docId;
    revA1Id = docA1.revId;

    const docA2 = await createDocWithRevision({
      contractId: contractAId,
      codigoDocumento: `F52-A2-${suffix}`,
      titulo: 'Original A2',
      extractedText: 'CARIMBO\nCódigo: MEC-101\nTítulo: Outro título',
    });
    docA2Id = docA2.docId;
    revA2Id = docA2.revId;

    const docA3 = await createDocWithRevision({
      contractId: contractAId,
      codigoDocumento: `F52-A3-${suffix}`,
      titulo: 'Sem texto',
      extractedText: null,
    });
    revA3Id = docA3.revId;

    const docB1 = await createDocWithRevision({
      contractId: contractBId,
      codigoDocumento: `F52-B1-${suffix}`,
      titulo: 'Doc B1',
      extractedText: 'CARIMBO DO CONTRATO B',
    });
    docB1Id = docB1.docId;
    revB1Id = docB1.revId;
  }, 60_000);

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await purgeOrganizationsBySlugPrefix(ORG_PREFIX);
    await purgeUsersByEmailPrefix(USER_PREFIX);
    for (const key of ENV_KEYS) {
      const value = savedEnv[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }, 60_000);

  beforeEach(() => {
    serverMode = 'ok';
    providerCalls = 0;
    providerRequests.length = 0;
    nextFields = [];
  });

  it('gera sugestão, revisa com edição humana, aplica no documento e isola tenants', async () => {
    nextFields = [
      { key: 'codigoDocumento', value: '  MEC-100  ', confidence: 0.95 },
      { key: 'titulo', value: 'Planta de detalhe', confidence: 0.9 },
      { key: 'disciplina', value: 'mec', confidence: 0.85 },
      { key: 'projectNumber', value: 'PRJ-9', confidence: 0.8 },
      { key: 'revisao', value: 'R1', confidence: 0.9 },
      { key: 'emissor', value: 'Equipe X', confidence: 0.75 },
      { key: 'dataEmissao', value: '22/12/2026', confidence: 0.7 },
      { key: 'escala', value: '1:50', confidence: 0.8 },
      { key: 'folha', value: '2/2', confidence: 0.8 },
      { key: 'desconhecido', value: 'ignorar', confidence: 1 },
    ];

    const leitorCreate = await request(app)
      .post(`/contracts/${contractAId}/ai/extractions`)
      .set(auth(leitorA.token))
      .send({ revisionId: revA1Id });
    expect(leitorCreate.status).toBe(403);
    expect(leitorCreate.body.code).toBe('AI_EXTRACTION_FORBIDDEN');

    const crossTenantCreate = await request(app)
      .post(`/contracts/${contractAId}/ai/extractions`)
      .set(auth(gestorB.token))
      .send({ revisionId: revA1Id });
    expect(crossTenantCreate.status).toBe(403);

    const wrongRevision = await request(app)
      .post(`/contracts/${contractAId}/ai/extractions`)
      .set(auth(gestorA.token))
      .send({ revisionId: revB1Id });
    expect(wrongRevision.status).toBe(404);
    expect(wrongRevision.body.code).toBe('AI_EXTRACTION_REVISION_NOT_FOUND');

    const noText = await request(app)
      .post(`/contracts/${contractAId}/ai/extractions`)
      .set(auth(gestorA.token))
      .send({ revisionId: revA3Id });
    expect(noText.status).toBe(422);
    expect(noText.body.code).toBe('AI_EXTRACTION_NO_TEXT');

    const invalidBody = await request(app)
      .post(`/contracts/${contractAId}/ai/extractions`)
      .set(auth(gestorA.token))
      .send({});
    expect(invalidBody.status).toBe(400);

    const callsBefore = providerCalls;
    const created = await request(app)
      .post(`/contracts/${contractAId}/ai/extractions`)
      .set(auth(engA.token))
      .send({ revisionId: revA1Id });
    expect(created.status).toBe(201);
    expect(providerCalls - callsBefore).toBe(1);
    expect(providerRequests).toHaveLength(1);
    expect(JSON.stringify(providerRequests[0])).toContain('CARIMBO TÉCNICO');

    const suggestion = created.body.suggestion;
    expect(suggestion).toMatchObject({
      contractId: contractAId,
      documentId: docA1Id,
      revisionId: revA1Id,
      status: 'PENDING',
      provider: 'gemini',
      model: 'gemini-2.0-flash',
      reviewedById: null,
      appliedFields: null,
    });
    expect(suggestion.id).toBeTypeOf('number');
    expect(suggestion.usageLogId).toBeTypeOf('number');
    expect(suggestion.fields).toEqual([
      { key: 'codigoDocumento', label: 'Código do documento', value: 'MEC-100', confidence: 0.95 },
      { key: 'titulo', label: 'Título', value: 'Planta de detalhe', confidence: 0.9 },
      { key: 'disciplina', label: 'Disciplina', value: 'mec', confidence: 0.85 },
      { key: 'projectNumber', label: 'Número do projeto', value: 'PRJ-9', confidence: 0.8 },
      { key: 'revisao', label: 'Revisão', value: 'R1', confidence: 0.9 },
      { key: 'emissor', label: 'Emissor/Elaborador', value: 'Equipe X', confidence: 0.75 },
      { key: 'dataEmissao', label: 'Data de emissão', value: '2026-12-22', confidence: 0.7 },
      { key: 'escala', label: 'Escala', value: '1:50', confidence: 0.8 },
      { key: 'folha', label: 'Folha', value: '2/2', confidence: 0.8 },
    ]);
    expect(created.body.usage).toMatchObject({
      provider: 'gemini',
      model: 'gemini-2.0-flash',
      totalTokens: 1000,
    });
    expect(created.body.usage.requestId).toMatch(/^[0-9a-f-]{36}$/);

    const usageLog = await prisma.aiUsageLog.findUnique({ where: { id: suggestion.usageLogId } });
    expect(usageLog).toMatchObject({
      contractId: contractAId,
      organizationId: orgAId,
      userId: engA.id,
      feature: 'stamp.extract',
      status: 'SUCCESS',
      promptTokens: 800,
      completionTokens: 200,
      totalTokens: 1000,
      metadata: { documentId: docA1Id, revisionId: revA1Id, versionLabel: 'R0' },
    });

    const createdAudit = await waitForAudit({
      contractId: contractAId,
      action: 'AI_EXTRACTION_CREATED',
      entityId: suggestion.id,
    });
    expect(createdAudit).not.toBeNull();

    const listed = await request(app)
      .get(`/contracts/${contractAId}/ai/extractions?status=PENDING&revisionId=${revA1Id}`)
      .set(auth(leitorA.token));
    expect(listed.status).toBe(200);
    expect(listed.body.total).toBe(1);
    expect(listed.body.suggestions[0].id).toBe(suggestion.id);

    const invalidList = await request(app)
      .get(`/contracts/${contractAId}/ai/extractions?status=INVALIDO`)
      .set(auth(gestorA.token));
    expect(invalidList.status).toBe(400);

    const detail = await request(app)
      .get(`/contracts/${contractAId}/ai/extractions/${suggestion.id}`)
      .set(auth(gestorA.token));
    expect(detail.status).toBe(200);
    expect(detail.body.suggestion.id).toBe(suggestion.id);

    const invalidDetail = await request(app)
      .get(`/contracts/${contractAId}/ai/extractions/abc`)
      .set(auth(gestorA.token));
    expect(invalidDetail.status).toBe(400);

    // Outro tenant não enxerga a sugestão nem a lista do contrato A.
    const crossDetail = await request(app)
      .get(`/contracts/${contractBId}/ai/extractions/${suggestion.id}`)
      .set(auth(gestorB.token));
    expect(crossDetail.status).toBe(404);
    expect(crossDetail.body.code).toBe('AI_EXTRACTION_NOT_FOUND');

    const listB = await request(app)
      .get(`/contracts/${contractBId}/ai/extractions`)
      .set(auth(gestorB.token));
    expect(listB.status).toBe(200);
    expect(listB.body.total).toBe(0);

    const crossAccept = await request(app)
      .post(`/contracts/${contractBId}/ai/extractions/${suggestion.id}/accept`)
      .set(auth(gestorB.token))
      .send({});
    expect(crossAccept.status).toBe(404);

    const crossReject = await request(app)
      .post(`/contracts/${contractBId}/ai/extractions/${suggestion.id}/reject`)
      .set(auth(gestorB.token))
      .send({});
    expect(crossReject.status).toBe(404);

    const leitorAccept = await request(app)
      .post(`/contracts/${contractAId}/ai/extractions/${suggestion.id}/accept`)
      .set(auth(leitorA.token))
      .send({});
    expect(leitorAccept.status).toBe(403);

    const unknownField = await request(app)
      .post(`/contracts/${contractAId}/ai/extractions/${suggestion.id}/accept`)
      .set(auth(engA.token))
      .send({ fields: { campoInexistente: 'x' } });
    expect(unknownField.status).toBe(400);
    expect(unknownField.body.code).toBe('AI_EXTRACTION_INVALID_FIELDS');

    const invalidDate = await request(app)
      .post(`/contracts/${contractAId}/ai/extractions/${suggestion.id}/accept`)
      .set(auth(engA.token))
      .send({ fields: { dataEmissao: '99/99/9999' } });
    expect(invalidDate.status).toBe(400);
    expect(invalidDate.body.code).toBe('AI_EXTRACTION_INVALID_FIELDS');

    // Código já usado por outro documento do contrato → 409 sem alterar nada.
    const docA2 = await prisma.document.findUniqueOrThrow({ where: { id: docA2Id } });
    const conflict = await request(app)
      .post(`/contracts/${contractAId}/ai/extractions/${suggestion.id}/accept`)
      .set(auth(engA.token))
      .send({ fields: { codigoDocumento: docA2.codigoDocumento } });
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe('AI_EXTRACTION_CODE_CONFLICT');

    const stillPending = await prisma.aiExtractionSuggestion.findUniqueOrThrow({
      where: { id: suggestion.id },
    });
    expect(stillPending.status).toBe('PENDING');
    const docBeforeAccept = await prisma.document.findUniqueOrThrow({ where: { id: docA1Id } });
    expect(docBeforeAccept.titulo).toBe('Original A1');

    const accepted = await request(app)
      .post(`/contracts/${contractAId}/ai/extractions/${suggestion.id}/accept`)
      .set(auth(engA.token))
      .send({
        fields: {
          titulo: 'Planta de detalhe revisada',
          folha: '2/3',
          dataEmissao: '23/12/2026',
        },
        note: 'conferido no carimbo',
      });
    expect(accepted.status).toBe(200);
    expect(accepted.body.suggestion).toMatchObject({
      id: suggestion.id,
      status: 'ACCEPTED',
      reviewedById: engA.id,
      reviewNote: 'conferido no carimbo',
      appliedFields: {
        codigoDocumento: 'MEC-100',
        titulo: 'Planta de detalhe revisada',
        disciplina: 'mec',
        projectNumber: 'PRJ-9',
        revisao: 'R1',
        emissor: 'Equipe X',
        dataEmissao: '2026-12-23',
        escala: '1:50',
        folha: '2/3',
      },
    });
    expect(accepted.body.suggestion.reviewedAt).toBeTruthy();
    expect(accepted.body.document).toMatchObject({
      id: docA1Id,
      codigoDocumento: 'MEC-100',
      titulo: 'Planta de detalhe revisada',
      projectNumber: 'PRJ-9',
      extractedRevision: 'R1',
      contractDisciplineId: disciplineId,
      metadata: {
        origem: 'teste',
        carimbo: {
          emissor: 'Equipe X',
          folha: '2/3',
          disciplina: 'mec',
          dataEmissao: '2026-12-23',
          escala: '1:50',
        },
      },
    });

    const acceptedAudit = await waitForAudit({
      contractId: contractAId,
      action: 'AI_EXTRACTION_ACCEPTED',
      entityId: suggestion.id,
    });
    expect(acceptedAudit).not.toBeNull();
    expect(acceptedAudit?.details).toMatchObject({ contractDisciplineId: disciplineId });

    const secondAccept = await request(app)
      .post(`/contracts/${contractAId}/ai/extractions/${suggestion.id}/accept`)
      .set(auth(engA.token))
      .send({});
    expect(secondAccept.status).toBe(409);
    expect(secondAccept.body.code).toBe('AI_EXTRACTION_ALREADY_REVIEWED');

    const rejectAfterAccept = await request(app)
      .post(`/contracts/${contractAId}/ai/extractions/${suggestion.id}/reject`)
      .set(auth(gestorA.token))
      .send({});
    expect(rejectAfterAccept.status).toBe(409);
  });

  it('rejeita sugestão sem alterar o documento e degrada em falhas do provedor', async () => {
    nextFields = [
      { key: 'codigoDocumento', value: 'MEC-101', confidence: 0.9 },
      { key: 'titulo', value: 'Outro título sugerido', confidence: 0.8 },
    ];
    const created = await request(app)
      .post(`/contracts/${contractAId}/ai/extractions`)
      .set(auth(docA.token))
      .send({ revisionId: revA2Id });
    expect(created.status).toBe(201);
    const suggestionId = created.body.suggestion.id;

    const invalidRejectBody = await request(app)
      .post(`/contracts/${contractAId}/ai/extractions/${suggestionId}/reject`)
      .set(auth(gestorA.token))
      .send({ note: 'x'.repeat(1001) });
    expect(invalidRejectBody.status).toBe(400);

    const rejected = await request(app)
      .post(`/contracts/${contractAId}/ai/extractions/${suggestionId}/reject`)
      .set(auth(gestorA.token))
      .send({ note: 'não confere com o original' });
    expect(rejected.status).toBe(200);
    expect(rejected.body.suggestion).toMatchObject({
      id: suggestionId,
      status: 'REJECTED',
      reviewedById: gestorA.id,
      reviewNote: 'não confere com o original',
      appliedFields: null,
    });

    const docA2 = await prisma.document.findUniqueOrThrow({ where: { id: docA2Id } });
    expect(docA2.titulo).toBe('Original A2');
    expect(docA2.extractedRevision).toBeNull();

    const rejectedAudit = await waitForAudit({
      contractId: contractAId,
      action: 'AI_EXTRACTION_REJECTED',
      entityId: suggestionId,
    });
    expect(rejectedAudit).not.toBeNull();

    const rejectAgain = await request(app)
      .post(`/contracts/${contractAId}/ai/extractions/${suggestionId}/reject`)
      .set(auth(gestorA.token))
      .send({});
    expect(rejectAgain.status).toBe(409);

    // Resposta do provedor sem JSON válido → 502 e nenhuma sugestão criada.
    serverMode = 'invalid-json';
    const suggestionsBefore = await prisma.aiExtractionSuggestion.count({
      where: { contractId: contractAId },
    });
    const invalidResponse = await request(app)
      .post(`/contracts/${contractAId}/ai/extractions`)
      .set(auth(gestorA.token))
      .send({ revisionId: revA2Id });
    expect(invalidResponse.status).toBe(502);
    expect(invalidResponse.body.code).toBe('AI_EXTRACTION_INVALID_RESPONSE');
    const suggestionsAfter = await prisma.aiExtractionSuggestion.count({
      where: { contractId: contractAId },
    });
    expect(suggestionsAfter).toBe(suggestionsBefore);

    // Erro do provedor → 502 e log ERROR.
    serverMode = 'error';
    const providerError = await request(app)
      .post(`/contracts/${contractAId}/ai/extractions`)
      .set(auth(gestorA.token))
      .send({ revisionId: revA2Id });
    expect(providerError.status).toBe(502);
    expect(providerError.body.code).toBe('AI_PROVIDER_ERROR');
    const errorLog = await prisma.aiUsageLog.findFirst({
      where: { contractId: contractAId, feature: 'stamp.extract', status: 'ERROR' },
      orderBy: { id: 'desc' },
    });
    expect(errorLog).not.toBeNull();

    // Feature flag desligada no contrato B → 403 sem chamar o provedor.
    serverMode = 'ok';
    nextFields = [{ key: 'titulo', value: 'B', confidence: 0.5 }];
    const callsBeforeDisabled = providerCalls;
    const disabled = await request(app)
      .post(`/contracts/${contractBId}/ai/extractions`)
      .set(auth(gestorB.token))
      .send({ revisionId: revB1Id });
    expect(disabled.status).toBe(403);
    expect(disabled.body.code).toBe('AI_FEATURE_DISABLED');
    expect(providerCalls).toBe(callsBeforeDisabled);
  });
});
