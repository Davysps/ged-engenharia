import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http';
import { createApp } from '../../src/app';
import { prisma } from '../../src/prisma';
import { purgeOrganizationsBySlugPrefix, purgeUsersByEmailPrefix } from '../helpers/testData';

describe('Fase 5.4 — Inteligência documental: MDR, diff, pré-flight de GRD, comentários e copilot', () => {
  const app = createApp();
  const secret = process.env.JWT_SECRET || 'test_jwt_secret_12345';
  const ORG_PREFIX = 'org-f54-';
  const USER_PREFIX = 'f54-';

  const ENV_KEYS = [
    'AI_PROVIDER',
    'GEMINI_API_KEY',
    'GEMINI_API_URL',
    'GEMINI_MODEL',
    'OPENAI_API_KEY',
    'OPENAI_API_URL',
    'OPENAI_MODEL',
    'AI_MONTHLY_BUDGET_USD_CENTS',
    'AI_TIMEOUT_MS',
    'AI_PRICE_INPUT_USD_PER_MTOK',
    'AI_PRICE_OUTPUT_USD_PER_MTOK',
    'AI_MDR_MAX_DOCUMENTS',
    'AI_DIFF_MAX_LINES',
    'AI_DIFF_MAX_CHARS',
  ] as const;
  const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

  let server: Server;
  let serverBaseUrl: string;
  let serverMode: 'ok' | 'invalid-json' | 'provider-error' = 'ok';
  let nextResponse: unknown = {};
  let completionCalls = 0;
  const prompts: string[] = [];
  const systemPrompts: string[] = [];

  let orgAId: number;
  let orgBId: number;
  let contractA1Id: number;
  let contractA2Id: number;
  let contractA3Id: number;
  let contractA4Id: number;
  let contractB1Id: number;
  let contractA1Codigo: string;
  let contractA2Codigo: string;
  let contractB1Codigo: string;
  let docA1Id: number;
  let docA1Code: string;
  let docA2Id: number;
  let docA3Id: number;
  let docA2ContractDocId: number;
  let docA3SecretId: number;
  let docB1Id: number;
  let revA1R0Id: number;
  let revA1R1Id: number;
  let revA2R0Id: number;
  let revA2R1Id: number;
  let revA2ContractId: number;
  let revA3SecretId: number;
  let revB1Id: number;
  let approvalComment1Id: number;
  let approvalComment2Id: number;
  let transmittalA1SupersededId: number;
  let transmittalA1ActiveId: number;
  let transmittalA2Id: number;
  let recipientOverdueId: number;
  let transmittalB1Id: number;
  let gestorA: { id: number; token: string };
  let engA: { id: number; token: string };
  let leitorA: { id: number; token: string };
  let gestorB: { id: number; token: string };

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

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

        if (url.includes(':generateContent')) {
          completionCalls += 1;
          const contents = Array.isArray(body.contents)
            ? (body.contents as Array<{ parts?: Array<{ text?: string }> }>)
            : [];
          prompts.push(contents[0]?.parts?.[0]?.text ?? '');
          const system = body.systemInstruction as
            | { parts?: Array<{ text?: string }> }
            | undefined;
          systemPrompts.push(system?.parts?.[0]?.text ?? '');

          if (serverMode === 'provider-error') {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: { message: 'provider down' } }));
            return;
          }
          const text =
            serverMode === 'invalid-json' ? 'resposta que não é JSON' : JSON.stringify(nextResponse);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              candidates: [{ content: { parts: [{ text }] } }],
              usageMetadata: {
                promptTokenCount: 800,
                candidatesTokenCount: 120,
                totalTokenCount: 920,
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
    delete process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_URL;
    delete process.env.OPENAI_MODEL;
    process.env.AI_MONTHLY_BUDGET_USD_CENTS = '5000';
    process.env.AI_TIMEOUT_MS = '5000';
    process.env.AI_MDR_MAX_DOCUMENTS = '300';
    delete process.env.AI_PRICE_INPUT_USD_PER_MTOK;
    delete process.env.AI_PRICE_OUTPUT_USD_PER_MTOK;
    delete process.env.AI_DIFF_MAX_LINES;
    delete process.env.AI_DIFF_MAX_CHARS;

    const senhaHash = await bcrypt.hash('Senha123!', 10);
    const suffix = Date.now();

    const createUser = async (label: string) => {
      const email = `${USER_PREFIX}${label}-${suffix}@exemplo.com`;
      const user = await prisma.user.create({
        data: { nome: `F54 ${label}`, email, senhaHash, globalRole: 'USER' },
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
    const outroA = await createUser('outro-a');

    const orgA = await prisma.organization.create({
      data: {
        nome: 'Org F54 A',
        slug: `${ORG_PREFIX}a-${suffix}`,
        aiEnabled: true,
        aiMonthlyBudgetCents: 5000,
      },
    });
    const orgB = await prisma.organization.create({
      data: {
        nome: 'Org F54 B',
        slug: `${ORG_PREFIX}b-${suffix}`,
        aiEnabled: true,
        aiMonthlyBudgetCents: 5000,
      },
    });
    orgAId = orgA.id;
    orgBId = orgB.id;

    const clientA = await prisma.client.create({
      data: { nome: 'Cliente F54 A', organizationId: orgAId },
    });
    const clientB = await prisma.client.create({
      data: { nome: 'Cliente F54 B', organizationId: orgBId },
    });

    const createContract = async (data: {
      nome: string;
      codigo: string;
      clientId: number;
      members: Array<{ userId: number; role: 'GESTOR' | 'ENGENHEIRO' | 'LEITOR' }>;
      aiEnabled?: boolean;
    }) =>
      prisma.contract.create({
        data: {
          nome: data.nome,
          codigo: data.codigo,
          clientId: data.clientId,
          aiEnabled: data.aiEnabled ?? true,
          aiMonthlyBudgetCents: 5000,
          memberships: { create: data.members },
        },
      });

    const contractA1 = await createContract({
      nome: 'Contrato F54 A1',
      codigo: `F54-A1-${suffix}`,
      clientId: clientA.id,
      members: [
        { userId: gestorA.id, role: 'GESTOR' },
        { userId: engA.id, role: 'ENGENHEIRO' },
        { userId: leitorA.id, role: 'LEITOR' },
      ],
    });
    const contractA2 = await createContract({
      nome: 'Contrato F54 A2',
      codigo: `F54-A2-${suffix}`,
      clientId: clientA.id,
      members: [{ userId: gestorA.id, role: 'GESTOR' }],
    });
    const contractA3 = await createContract({
      nome: 'Contrato F54 A3 (sem acesso do gestor A)',
      codigo: `F54-A3-${suffix}`,
      clientId: clientA.id,
      members: [{ userId: outroA.id, role: 'GESTOR' }],
    });
    const contractA4 = await createContract({
      nome: 'Contrato F54 A4 (vazio)',
      codigo: `F54-A4-${suffix}`,
      clientId: clientA.id,
      members: [{ userId: gestorA.id, role: 'GESTOR' }],
    });
    const contractB1 = await createContract({
      nome: 'Contrato F54 B1',
      codigo: `F54-B1-${suffix}`,
      clientId: clientB.id,
      members: [{ userId: gestorB.id, role: 'GESTOR' }],
    });
    contractA1Id = contractA1.id;
    contractA2Id = contractA2.id;
    contractA3Id = contractA3.id;
    contractA4Id = contractA4.id;
    contractB1Id = contractB1.id;
    contractA1Codigo = contractA1.codigo;
    contractA2Codigo = contractA2.codigo;
    contractB1Codigo = contractB1.codigo;

    const createDoc = async (data: {
      contractId: number;
      codigoDocumento: string;
      titulo: string;
      createdById: number;
    }) =>
      prisma.document.create({
        data: {
          contractId: data.contractId,
          codigoDocumento: data.codigoDocumento,
          titulo: data.titulo,
          createdById: data.createdById,
        },
      });

    const createRevision = async (data: {
      documentId: number;
      versionLabel: string;
      status: 'EM_ELABORACAO' | 'EM_REVISAO' | 'APROVADO' | 'REJEITADO' | 'OBSOLETO';
      extractedText: string | null;
      fileHash: string;
    }) =>
      prisma.revision.create({
        data: {
          documentId: data.documentId,
          versionLabel: data.versionLabel,
          status: data.status,
          extractedText: data.extractedText,
          filePath: `contratos/${data.documentId}-${data.versionLabel}.pdf`,
          fileHash: data.fileHash,
        },
      });

    // ── Contrato A1 ───────────────────────────────────────────────────
    const docA1 = await createDoc({
      contractId: contractA1Id,
      codigoDocumento: `F54-DOC-A1-${suffix}`,
      titulo: 'Bomba A1',
      createdById: gestorA.id,
    });
    docA1Id = docA1.id;
    docA1Code = docA1.codigoDocumento;
    const revA1R0 = await createRevision({
      documentId: docA1.id,
      versionLabel: 'R0',
      status: 'APROVADO',
      extractedText: 'Linha 1\nLinha 2\nLinha 3',
      fileHash: `hash-a1-r0-${suffix}`,
    });
    const revA1R1 = await createRevision({
      documentId: docA1.id,
      versionLabel: 'R1',
      status: 'APROVADO',
      extractedText: 'Linha 1\nLinha 2 alterada\nLinha 3\nLinha 4',
      fileHash: `hash-a1-r1-${suffix}`,
    });
    revA1R0Id = revA1R0.id;
    revA1R1Id = revA1R1.id;

    const approvalComment1 = await prisma.approvalWorkflow.create({
      data: {
        revisionId: revA1R1Id,
        requesterId: gestorA.id,
        reviewerId: engA.id,
        stage: 'VERIFICACAO',
        status: 'APROVADO_COM_COMENTARIOS',
        comments: 'Ajustar cotas do bloco A',
        reviewedAt: new Date('2026-12-20T10:00:00.000Z'),
      },
    });
    const approvalComment2 = await prisma.approvalWorkflow.create({
      data: {
        revisionId: revA1R1Id,
        requesterId: gestorA.id,
        reviewerId: gestorA.id,
        stage: 'APROVACAO',
        status: 'APROVADO_COM_COMENTARIOS',
        comments: 'Padronizar legenda do carimbo',
        reviewedAt: new Date('2026-12-21T10:00:00.000Z'),
      },
    });
    approvalComment1Id = approvalComment1.id;
    approvalComment2Id = approvalComment2.id;

    const docA2 = await createDoc({
      contractId: contractA1Id,
      codigoDocumento: `F54-DOC-A2-${suffix}`,
      titulo: 'Elétrico A2',
      createdById: gestorA.id,
    });
    docA2Id = docA2.id;
    const revA2R0 = await createRevision({
      documentId: docA2.id,
      versionLabel: 'R0',
      status: 'EM_REVISAO',
      extractedText: null,
      fileHash: `hash-a2-r0-${suffix}`,
    });
    const revA2R1 = await createRevision({
      documentId: docA2.id,
      versionLabel: 'R1',
      status: 'EM_REVISAO',
      extractedText: null,
      fileHash: `hash-a2-r1-${suffix}`,
    });
    revA2R0Id = revA2R0.id;
    revA2R1Id = revA2R1.id;
    await prisma.approvalWorkflow.create({
      data: {
        revisionId: revA2R1Id,
        requesterId: gestorA.id,
        stage: 'VERIFICACAO',
        status: 'PENDENTE',
      },
    });

    const docA3 = await createDoc({
      contractId: contractA1Id,
      codigoDocumento: `F54-DOC-A3-${suffix}`,
      titulo: 'Documento sem revisão',
      createdById: gestorA.id,
    });
    docA3Id = docA3.id;

    const transmittalA1Superseded = await prisma.transmittal.create({
      data: {
        contractId: contractA1Id,
        codigo: 'TR-0001',
        assunto: 'Emissão inicial A1',
        proposito: 'PARA_CONHECIMENTO',
        createdById: gestorA.id,
        items: { create: [{ revisionId: revA1R1Id }] },
      },
    });
    transmittalA1SupersededId = transmittalA1Superseded.id;
    await prisma.transmittal.create({
      data: {
        contractId: contractA1Id,
        codigo: 'TR-0002',
        assunto: 'Substituição A1',
        proposito: 'PARA_CONHECIMENTO',
        createdById: gestorA.id,
        supersedesTransmittalId: transmittalA1SupersededId,
      },
    });
    const transmittalA1Active = await prisma.transmittal.create({
      data: {
        contractId: contractA1Id,
        codigo: 'TR-0003',
        assunto: 'Emissão ativa A1',
        proposito: 'PARA_CONHECIMENTO',
        createdById: gestorA.id,
        items: { create: [{ revisionId: revA1R1Id }] },
      },
    });
    transmittalA1ActiveId = transmittalA1Active.id;

    // ── Contrato A2 (mesma organização, acessível ao gestor A) ─────────
    const docA2Contract = await createDoc({
      contractId: contractA2Id,
      codigoDocumento: `F54-DOC-A2C-${suffix}`,
      titulo: 'Civil A2',
      createdById: gestorA.id,
    });
    docA2ContractDocId = docA2Contract.id;
    const revA2Contract = await createRevision({
      documentId: docA2Contract.id,
      versionLabel: 'R0',
      status: 'APROVADO',
      extractedText: 'Fundação do bloco civil.',
      fileHash: `hash-a2c-${suffix}`,
    });
    revA2ContractId = revA2Contract.id;
    await prisma.approvalWorkflow.create({
      data: {
        revisionId: revA2ContractId,
        requesterId: gestorA.id,
        stage: 'APROVACAO',
        status: 'PENDENTE',
      },
    });
    const transmittalA2 = await prisma.transmittal.create({
      data: {
        contractId: contractA2Id,
        codigo: 'TR-0001',
        assunto: 'Emissão A2',
        proposito: 'PARA_CONHECIMENTO',
        createdById: gestorA.id,
        items: { create: [{ revisionId: revA2ContractId }] },
      },
    });
    transmittalA2Id = transmittalA2.id;
    const recipientOverdue = await prisma.transmittalRecipient.create({
      data: {
        transmittalId: transmittalA2Id,
        nome: 'Cliente Vencido',
        email: 'vencido@exemplo.com',
        status: 'PENDENTE',
        tokenExpiresAt: new Date(Date.now() - 86_400_000),
      },
    });
    recipientOverdueId = recipientOverdue.id;
    await prisma.transmittalRecipient.create({
      data: {
        transmittalId: transmittalA2Id,
        nome: 'Cliente Futuro',
        email: 'futuro@exemplo.com',
        status: 'PENDENTE',
        tokenExpiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    await prisma.transmittalRecipient.create({
      data: {
        transmittalId: transmittalA2Id,
        nome: 'Cliente Confirmado',
        status: 'CONFIRMADO',
        acknowledgedAt: new Date(),
      },
    });

    // ── Contrato A3 (mesma organização, sem membership do gestor A) ────
    const docA3Secret = await createDoc({
      contractId: contractA3Id,
      codigoDocumento: `F54-SECRETO-A3-${suffix}`,
      titulo: 'SECRETO-A3',
      createdById: outroA.id,
    });
    docA3SecretId = docA3Secret.id;
    const revA3Secret = await createRevision({
      documentId: docA3Secret.id,
      versionLabel: 'R0',
      status: 'APROVADO',
      extractedText: 'Conteúdo SECRETO-A3 não pode vazar.',
      fileHash: `hash-a3-${suffix}`,
    });
    revA3SecretId = revA3Secret.id;

    // ── Contrato B1 (outra organização) ────────────────────────────────
    const docB1 = await createDoc({
      contractId: contractB1Id,
      codigoDocumento: `F54-SECRETO-B-${suffix}`,
      titulo: 'SECRETO-B',
      createdById: gestorB.id,
    });
    docB1Id = docB1.id;
    const revB1 = await createRevision({
      documentId: docB1.id,
      versionLabel: 'R0',
      status: 'APROVADO',
      extractedText: 'Conteúdo SECRETO-B de outro tenant.',
      fileHash: `hash-b1-${suffix}`,
    });
    revB1Id = revB1.id;
    const transmittalB1 = await prisma.transmittal.create({
      data: {
        contractId: contractB1Id,
        codigo: 'TR-0001',
        assunto: 'Emissão B1',
        proposito: 'PARA_CONHECIMENTO',
        createdById: gestorB.id,
        items: { create: [{ revisionId: revB1Id }] },
      },
    });
    transmittalB1Id = transmittalB1.id;
    await prisma.transmittalRecipient.create({
      data: {
        transmittalId: transmittalB1Id,
        nome: 'Cliente B1',
        status: 'PENDENTE',
        tokenExpiresAt: new Date(Date.now() + 86_400_000),
      },
    });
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
    nextResponse = {};
    completionCalls = 0;
    prompts.length = 0;
    systemPrompts.length = 0;
  });

  it('analisa o MDR com RBAC, isolamento cross-tenant, sanitização de alucinações e auditoria', async () => {
    const noAuth = await request(app).post(`/contracts/${contractA1Id}/ai/mdr/analysis`).send({});
    expect(noAuth.status).toBe(401);

    const leitor = await request(app)
      .post(`/contracts/${contractA1Id}/ai/mdr/analysis`)
      .set(auth(leitorA.token))
      .send({});
    expect(leitor.status).toBe(403);
    expect(leitor.body.code).toBe('AI_INSIGHTS_FORBIDDEN');

    const crossTenant = await request(app)
      .post(`/contracts/${contractA1Id}/ai/mdr/analysis`)
      .set(auth(gestorB.token))
      .send({});
    expect(crossTenant.status).toBe(403);

    const emptyContract = await request(app)
      .post(`/contracts/${contractA4Id}/ai/mdr/analysis`)
      .set(auth(gestorA.token))
      .send({});
    expect(emptyContract.status).toBe(422);
    expect(emptyContract.body.code).toBe('AI_MDR_NO_DOCUMENTS');
    expect(completionCalls).toBe(0);

    nextResponse = {
      summary: 'MDR com pendências de revisão.',
      issues: [
        {
          severity: 'HIGH',
          codigoDocumento: docA1Code,
          type: 'WORKFLOW',
          message: 'Revisão aprovada com comentários.',
        },
        {
          severity: 'CRITICAL',
          codigoDocumento: 'F54-DOC-HALLUCINATED',
          type: 'FALSO',
          message: 'Documento inventado.',
        },
        {
          severity: 'MEDIUM',
          codigoDocumento: null,
          type: 'GERAL',
          message: 'Documento sem revisão no MDR.',
        },
      ],
      recommendations: ['Revisar pendências de aprovação.'],
    };

    const ok = await request(app)
      .post(`/contracts/${contractA1Id}/ai/mdr/analysis`)
      .set(auth(gestorA.token))
      .send({});
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({
      contractId: contractA1Id,
      contract: { id: contractA1Id, codigo: contractA1Codigo },
      documentsAnalyzed: 3,
      totalDocuments: 3,
      truncated: false,
      stats: {
        totalDocuments: 3,
        withoutRevision: 1,
        approved: 1,
        pendingApproval: 1,
        rejected: 0,
      },
      summary: 'MDR com pendências de revisão.',
      recommendations: ['Revisar pendências de aprovação.'],
      ignoredIssues: 1,
      provider: 'gemini',
      model: 'gemini-2.0-flash',
    });
    expect(ok.body.issues).toHaveLength(2);
    expect(ok.body.issues[0]).toMatchObject({
      severity: 'HIGH',
      codigoDocumento: docA1Code,
    });
    expect(ok.body.issues.some((issue: { codigoDocumento: string }) =>
      issue.codigoDocumento === 'F54-DOC-HALLUCINATED'
    )).toBe(false);
    expect(ok.body.usage).toMatchObject({
      provider: 'gemini',
      model: 'gemini-2.0-flash',
      promptTokens: 800,
      completionTokens: 120,
      totalTokens: 920,
    });
    expect(ok.body.usage.usageLogId).toBeTypeOf('number');
    expect(ok.body.usage.costUsd).toBeGreaterThan(0);

    const prompt = prompts.at(-1) ?? '';
    expect(prompt).toContain(docA1Code);
    expect(prompt).toContain('Documento sem revisão');
    expect(prompt).not.toContain('SECRETO-A3');
    expect(prompt).not.toContain('SECRETO-B');
    expect(systemPrompts.at(-1)).toContain('Master Document Register');

    const log = await prisma.aiUsageLog.findFirst({
      where: { contractId: contractA1Id, feature: 'mdr.analyze', status: 'SUCCESS' },
      orderBy: { id: 'desc' },
    });
    expect(log).not.toBeNull();
    expect(log?.metadata).toMatchObject({ documents: 3, totalDocuments: 3, truncated: false });

    const audit = await waitForAudit({
      contractId: contractA1Id,
      action: 'AI_MDR_ANALYZED',
      entityId: contractA1Id,
    });
    expect(audit).not.toBeNull();
    expect(audit?.details).toMatchObject({
      documentCount: 3,
      issueCount: 2,
      ignoredIssues: 1,
      provider: 'gemini',
    });

    serverMode = 'invalid-json';
    const invalid = await request(app)
      .post(`/contracts/${contractA1Id}/ai/mdr/analysis`)
      .set(auth(gestorA.token))
      .send({});
    expect(invalid.status).toBe(502);
    expect(invalid.body.code).toBe('AI_INSIGHTS_INVALID_RESPONSE');

    serverMode = 'provider-error';
    const providerError = await request(app)
      .post(`/contracts/${contractA1Id}/ai/mdr/analysis`)
      .set(auth(gestorA.token))
      .send({});
    expect(providerError.status).toBe(502);
    expect(providerError.body.code).toBe('AI_PROVIDER_ERROR');
    const errorLog = await prisma.aiUsageLog.findFirst({
      where: { contractId: contractA1Id, feature: 'mdr.analyze', status: 'ERROR' },
      orderBy: { id: 'desc' },
    });
    expect(errorLog).not.toBeNull();
  });

  it('resume diferenças entre revisões do mesmo documento com validações e isolamento', async () => {
    const leitor = await request(app)
      .post(`/contracts/${contractA1Id}/ai/revisions/diff-summary`)
      .set(auth(leitorA.token))
      .send({ baseRevisionId: revA1R0Id, targetRevisionId: revA1R1Id });
    expect(leitor.status).toBe(403);

    const crossTenant = await request(app)
      .post(`/contracts/${contractA1Id}/ai/revisions/diff-summary`)
      .set(auth(gestorB.token))
      .send({ baseRevisionId: revA1R0Id, targetRevisionId: revA1R1Id });
    expect(crossTenant.status).toBe(403);

    const same = await request(app)
      .post(`/contracts/${contractA1Id}/ai/revisions/diff-summary`)
      .set(auth(gestorA.token))
      .send({ baseRevisionId: revA1R0Id, targetRevisionId: revA1R0Id });
    expect(same.status).toBe(400);

    const invalid = await request(app)
      .post(`/contracts/${contractA1Id}/ai/revisions/diff-summary`)
      .set(auth(gestorA.token))
      .send({ baseRevisionId: 'x' });
    expect(invalid.status).toBe(400);

    const callsBefore = completionCalls;
    const wrongTenantRevision = await request(app)
      .post(`/contracts/${contractA1Id}/ai/revisions/diff-summary`)
      .set(auth(gestorA.token))
      .send({ baseRevisionId: revA1R0Id, targetRevisionId: revB1Id });
    expect(wrongTenantRevision.status).toBe(404);
    expect(wrongTenantRevision.body.code).toBe('AI_DIFF_REVISION_NOT_FOUND');
    expect(completionCalls).toBe(callsBefore);

    const differentDocument = await request(app)
      .post(`/contracts/${contractA1Id}/ai/revisions/diff-summary`)
      .set(auth(gestorA.token))
      .send({ baseRevisionId: revA1R0Id, targetRevisionId: revA2R1Id });
    expect(differentDocument.status).toBe(422);
    expect(differentDocument.body.code).toBe('AI_DIFF_DIFFERENT_DOCUMENT');

    const noText = await request(app)
      .post(`/contracts/${contractA1Id}/ai/revisions/diff-summary`)
      .set(auth(gestorA.token))
      .send({ baseRevisionId: revA2R0Id, targetRevisionId: revA2R1Id });
    expect(noText.status).toBe(422);
    expect(noText.body.code).toBe('AI_DIFF_NO_TEXT');
    expect(completionCalls).toBe(callsBefore);

    nextResponse = {
      summary: 'A vazão foi ajustada e uma nova linha foi incluída.',
      changes: [
        { type: 'MODIFIED', description: 'Linha 2 alterada.' },
        { type: 'ADDED', description: 'Linha 4 incluída.' },
      ],
    };
    const ok = await request(app)
      .post(`/contracts/${contractA1Id}/ai/revisions/diff-summary`)
      .set(auth(engA.token))
      .send({ baseRevisionId: revA1R0Id, targetRevisionId: revA1R1Id });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({
      contractId: contractA1Id,
      documentId: docA1Id,
      document: { id: docA1Id, codigoDocumento: docA1Code, titulo: 'Bomba A1' },
      baseRevision: { id: revA1R0Id, versionLabel: 'R0' },
      targetRevision: { id: revA1R1Id, versionLabel: 'R1' },
      stats: {
        baseLines: 3,
        targetLines: 4,
        added: 2,
        removed: 1,
        unchanged: 2,
        truncated: false,
      },
      summary: 'A vazão foi ajustada e uma nova linha foi incluída.',
      provider: 'gemini',
      model: 'gemini-2.0-flash',
    });
    expect(ok.body.changes).toEqual([
      { type: 'MODIFIED', description: 'Linha 2 alterada.' },
      { type: 'ADDED', description: 'Linha 4 incluída.' },
    ]);
    expect(ok.body.lines.some((line: { type: string }) => line.type === 'removed')).toBe(true);
    expect(ok.body.lines.some((line: { type: string }) => line.type === 'added')).toBe(true);
    expect(ok.body.usage).toMatchObject({
      provider: 'gemini',
      promptTokens: 800,
      completionTokens: 120,
    });
    const prompt = prompts.at(-1) ?? '';
    expect(prompt).toContain('- Linha 2');
    expect(prompt).toContain('+ Linha 2 alterada');
    expect(prompt).toContain('+ Linha 4');
    expect(prompt).not.toContain('SECRETO-B');
    expect(prompt).not.toContain('SECRETO-A3');

    const log = await prisma.aiUsageLog.findFirst({
      where: { contractId: contractA1Id, feature: 'diff.summary', status: 'SUCCESS' },
      orderBy: { id: 'desc' },
    });
    expect(log?.metadata).toMatchObject({
      documentId: docA1Id,
      baseRevisionId: revA1R0Id,
      targetRevisionId: revA1R1Id,
      added: 2,
      removed: 1,
    });
    const audit = await waitForAudit({
      contractId: contractA1Id,
      action: 'AI_DIFF_SUMMARIZED',
      entityId: revA1R1Id,
    });
    expect(audit).not.toBeNull();
    expect(audit?.details).toMatchObject({
      documentId: docA1Id,
      baseRevisionId: revA1R0Id,
      targetRevisionId: revA1R1Id,
      changeCount: 2,
    });

    serverMode = 'invalid-json';
    const invalidResponse = await request(app)
      .post(`/contracts/${contractA1Id}/ai/revisions/diff-summary`)
      .set(auth(gestorA.token))
      .send({ baseRevisionId: revA1R0Id, targetRevisionId: revA1R1Id });
    expect(invalidResponse.status).toBe(502);
    expect(invalidResponse.body.code).toBe('AI_INSIGHTS_INVALID_RESPONSE');
  });

  it('executa o pré-flight de GRD reproduzindo o gatekeeper sem depender da IA', async () => {
    nextResponse = {
      summary: 'Lote pronto para emissão.',
      recommendations: ['Emitir GRD após conferir destinatários.'],
    };

    const leitor = await request(app)
      .post(`/contracts/${contractA1Id}/ai/grds/preflight`)
      .set(auth(leitorA.token))
      .send({ revisionIds: [revA1R1Id] });
    expect(leitor.status).toBe(403);

    const crossTenant = await request(app)
      .post(`/contracts/${contractA1Id}/ai/grds/preflight`)
      .set(auth(gestorB.token))
      .send({ revisionIds: [revA1R1Id] });
    expect(crossTenant.status).toBe(403);

    const emptyBatch = await request(app)
      .post(`/contracts/${contractA1Id}/ai/grds/preflight`)
      .set(auth(gestorA.token))
      .send({ revisionIds: [] });
    expect(emptyBatch.status).toBe(400);

    const ready = await request(app)
      .post(`/contracts/${contractA1Id}/ai/grds/preflight`)
      .set(auth(gestorA.token))
      .send({
        revisionIds: [revA1R1Id],
        destinatarios: [{ nome: 'Cliente A1' }],
        acknowledgmentDueAt: new Date(Date.now() + 86_400_000).toISOString(),
      });
    expect(ready.status).toBe(200);
    expect(ready.body).toMatchObject({
      contractId: contractA1Id,
      ready: true,
      errorCount: 0,
      warningCount: 1,
      summary: 'Lote pronto para emissão.',
      recommendations: ['Emitir GRD após conferir destinatários.'],
      provider: 'gemini',
      model: 'gemini-2.0-flash',
    });
    const warning = ready.body.checks.find(
      (check: { code: string }) => check.code === 'REVISION_ALREADY_EMITTED'
    );
    expect(warning?.message).toContain('TR-0003');
    expect(ready.body.revisions[0]).toMatchObject({
      id: revA1R1Id,
      documentId: docA1Id,
      codigoDocumento: docA1Code,
      versionLabel: 'R1',
      status: 'APROVADO',
    });
    expect(prompts.at(-1)).not.toContain('SECRETO-B');
    expect(prompts.at(-1)).not.toContain('SECRETO-A3');

    const blocked = await request(app)
      .post(`/contracts/${contractA1Id}/ai/grds/preflight`)
      .set(auth(gestorA.token))
      .send({
        revisionIds: [revA1R1Id, revA2R1Id],
        destinatario: 'Cliente legado',
        acknowledgmentDueAt: new Date(Date.now() - 60_000).toISOString(),
        supersedesTransmittalId: transmittalA1SupersededId,
        supersededRevisions: [
          { revisionId: revA1R1Id, supersededRevisionId: revA1R1Id },
          { revisionId: revA1R1Id, supersededRevisionId: revA2R1Id },
        ],
      });
    expect(blocked.status).toBe(200);
    expect(blocked.body.ready).toBe(false);
    const codes = blocked.body.checks.map((check: { code: string }) => check.code);
    expect(codes).toEqual(
      expect.arrayContaining([
        'REVISION_NOT_APPROVED',
        'PENDING_APPROVAL',
        'NO_OCR_TEXT',
        'REVISION_ALREADY_EMITTED',
        'TRANSMITTAL_ALREADY_SUPERSEDED',
        'INVALID_DUE_AT',
        'SUPERSEDED_SELF',
        'SUPERSEDED_PAIR_INVALID',
      ])
    );
    expect(blocked.body.errorCount).toBeGreaterThanOrEqual(1);

    const duplicates = await request(app)
      .post(`/contracts/${contractA1Id}/ai/grds/preflight`)
      .set(auth(gestorA.token))
      .send({ revisionIds: [revA1R1Id, revA1R1Id], destinatario: 'Cliente' });
    expect(duplicates.status).toBe(200);
    expect(duplicates.body.ready).toBe(false);
    expect(
      duplicates.body.checks.some((check: { code: string }) => check.code === 'DUPLICATE_REVISION')
    ).toBe(true);

    const foreign = await request(app)
      .post(`/contracts/${contractA1Id}/ai/grds/preflight`)
      .set(auth(gestorA.token))
      .send({
        revisionIds: [revB1Id],
        supersedesTransmittalId: transmittalB1Id,
        destinatario: 'Cliente',
      });
    expect(foreign.status).toBe(200);
    expect(foreign.body.ready).toBe(false);
    const foreignCodes = foreign.body.checks.map((check: { code: string }) => check.code);
    expect(foreignCodes).toEqual(
      expect.arrayContaining(['REVISION_NOT_FOUND', 'SUPERSEDED_TRANSMITTAL_NOT_FOUND'])
    );

    const noRecipients = await request(app)
      .post(`/contracts/${contractA1Id}/ai/grds/preflight`)
      .set(auth(gestorA.token))
      .send({ revisionIds: [revA1R1Id] });
    expect(noRecipients.status).toBe(200);
    expect(noRecipients.body.ready).toBe(true);
    expect(
      noRecipients.body.checks.some((check: { code: string }) => check.code === 'NO_RECIPIENTS')
    ).toBe(true);

    const validSupersede = await request(app)
      .post(`/contracts/${contractA1Id}/ai/grds/preflight`)
      .set(auth(gestorA.token))
      .send({
        revisionIds: [revA1R1Id],
        supersedesTransmittalId: transmittalA1ActiveId,
        destinatario: 'Cliente',
      });
    expect(validSupersede.status).toBe(200);
    expect(
      validSupersede.body.checks.some(
        (check: { code: string }) => check.code === 'TRANSMITTAL_ALREADY_SUPERSEDED'
      )
    ).toBe(false);

    const log = await prisma.aiUsageLog.findFirst({
      where: { contractId: contractA1Id, feature: 'grd.preflight', status: 'SUCCESS' },
      orderBy: { id: 'desc' },
    });
    expect(log?.metadata).toMatchObject({ ready: true, errorCount: 0, warningCount: 1 });
    const audit = await waitForAudit({
      contractId: contractA1Id,
      action: 'AI_GRD_PREFLIGHT',
      entityId: contractA1Id,
    });
    expect(audit).not.toBeNull();
    expect(audit?.details).toMatchObject({ ready: true, provider: 'gemini' });

    serverMode = 'invalid-json';
    const invalidResponse = await request(app)
      .post(`/contracts/${contractA1Id}/ai/grds/preflight`)
      .set(auth(gestorA.token))
      .send({ revisionIds: [revA1R1Id], destinatario: 'Cliente' });
    expect(invalidResponse.status).toBe(502);
    expect(invalidResponse.body.code).toBe('AI_INSIGHTS_INVALID_RESPONSE');
  });

  it('consolida comentários de aprovação com validação de citações e isolamento', async () => {
    nextResponse = {
      groups: [
        {
          theme: 'Cotas',
          summary: 'Ajustar cotas do bloco A e padronizar legenda.',
          actionItems: ['Revisar bloco A', 'Padronizar carimbo'],
          approvalIds: [approvalComment1Id, approvalComment2Id, 999999],
        },
        {
          theme: 'Sem fonte',
          summary: 'Grupo inventado.',
          actionItems: [],
          approvalIds: [888888],
        },
      ],
    };

    const leitor = await request(app)
      .post(`/contracts/${contractA1Id}/ai/revisions/comments/consolidate`)
      .set(auth(leitorA.token))
      .send({ revisionId: revA1R1Id });
    expect(leitor.status).toBe(403);

    const crossTenant = await request(app)
      .post(`/contracts/${contractA1Id}/ai/revisions/comments/consolidate`)
      .set(auth(gestorB.token))
      .send({ revisionId: revA1R1Id });
    expect(crossTenant.status).toBe(403);

    const invalid = await request(app)
      .post(`/contracts/${contractA1Id}/ai/revisions/comments/consolidate`)
      .set(auth(gestorA.token))
      .send({});
    expect(invalid.status).toBe(400);

    const callsBefore = completionCalls;
    const foreignRevision = await request(app)
      .post(`/contracts/${contractA1Id}/ai/revisions/comments/consolidate`)
      .set(auth(gestorA.token))
      .send({ revisionId: revB1Id });
    expect(foreignRevision.status).toBe(404);
    expect(foreignRevision.body.code).toBe('AI_COMMENTS_REVISION_NOT_FOUND');
    expect(completionCalls).toBe(callsBefore);

    const noComments = await request(app)
      .post(`/contracts/${contractA1Id}/ai/revisions/comments/consolidate`)
      .set(auth(gestorA.token))
      .send({ revisionId: revA2R1Id });
    expect(noComments.status).toBe(422);
    expect(noComments.body.code).toBe('AI_COMMENTS_NO_COMMENTS');
    expect(completionCalls).toBe(callsBefore);

    const ok = await request(app)
      .post(`/contracts/${contractA1Id}/ai/revisions/comments/consolidate`)
      .set(auth(engA.token))
      .send({ revisionId: revA1R1Id });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({
      contractId: contractA1Id,
      revisionId: revA1R1Id,
      documentId: docA1Id,
      document: { id: docA1Id, codigoDocumento: docA1Code, titulo: 'Bomba A1' },
      versionLabel: 'R1',
      totalSources: 2,
      truncatedSources: false,
      ignoredCitations: 2,
      provider: 'gemini',
      model: 'gemini-2.0-flash',
    });
    expect(ok.body.sources).toHaveLength(2);
    expect(ok.body.sources[0]).toMatchObject({
      approvalId: approvalComment1Id,
      stage: 'VERIFICACAO',
      reviewerName: 'F54 eng-a',
      comments: 'Ajustar cotas do bloco A',
    });
    expect(ok.body.groups).toEqual([
      {
        theme: 'Cotas',
        summary: 'Ajustar cotas do bloco A e padronizar legenda.',
        actionItems: ['Revisar bloco A', 'Padronizar carimbo'],
        approvalIds: [approvalComment1Id, approvalComment2Id],
      },
    ]);
    const prompt = prompts.at(-1) ?? '';
    expect(prompt).toContain('Ajustar cotas do bloco A');
    expect(prompt).toContain('Padronizar legenda do carimbo');
    expect(prompt).not.toContain('SECRETO-B');
    expect(prompt).not.toContain('SECRETO-A3');

    const log = await prisma.aiUsageLog.findFirst({
      where: { contractId: contractA1Id, feature: 'comments.consolidate', status: 'SUCCESS' },
      orderBy: { id: 'desc' },
    });
    expect(log?.metadata).toMatchObject({
      documentId: docA1Id,
      revisionId: revA1R1Id,
      sourceCount: 2,
    });
    const audit = await waitForAudit({
      contractId: contractA1Id,
      action: 'AI_COMMENTS_CONSOLIDATED',
      entityId: revA1R1Id,
    });
    expect(audit).not.toBeNull();
    expect(audit?.details).toMatchObject({
      sourceCount: 2,
      groupCount: 1,
      ignoredCitations: 2,
    });

    serverMode = 'invalid-json';
    const invalidResponse = await request(app)
      .post(`/contracts/${contractA1Id}/ai/revisions/comments/consolidate`)
      .set(auth(gestorA.token))
      .send({ revisionId: revA1R1Id });
    expect(invalidResponse.status).toBe(502);
    expect(invalidResponse.body.code).toBe('AI_INSIGHTS_INVALID_RESPONSE');
  });

  it('responde o copilot do portfólio com catálogo fechado e escopo por contratos acessíveis', async () => {
    const noAuth = await request(app)
      .post(`/contracts/${contractA1Id}/ai/copilot/query`)
      .send({ question: 'Qual a situação do portfólio?' });
    expect(noAuth.status).toBe(401);

    const invalidBody = await request(app)
      .post(`/contracts/${contractA1Id}/ai/copilot/query`)
      .set(auth(gestorA.token))
      .send({ question: 'x' });
    expect(invalidBody.status).toBe(400);

    const crossTenant = await request(app)
      .post(`/contracts/${contractA1Id}/ai/copilot/query`)
      .set(auth(gestorB.token))
      .send({ question: 'Qual a situação do portfólio?' });
    expect(crossTenant.status).toBe(403);

    nextResponse = { intent: 'portfolio.overview', params: {} };
    const overview = await request(app)
      .post(`/contracts/${contractA1Id}/ai/copilot/query`)
      .set(auth(gestorA.token))
      .send({ question: 'Qual a situação do portfólio?' });
    expect(overview.status).toBe(200);
    expect(overview.body).toMatchObject({
      question: 'Qual a situação do portfólio?',
      query: { intent: 'portfolio.overview', params: {} },
      data: {
        contracts: 3,
        documents: 4,
        pendingApprovals: 2,
        pendingGrds: 2,
        overdueGrds: 1,
      },
      provider: 'gemini',
      model: 'gemini-2.0-flash',
    });
    expect(overview.body.answer).toContain('3 contrato(s)');
    expect(overview.body.answer).toContain('4 documento(s)');
    expect(overview.body.answer).toContain('2 aprovação(ões) pendente(s)');
    expect(overview.body.answer).toContain('2 GRD(s)');
    expect(JSON.stringify(overview.body)).not.toContain('SECRETO-A3');
    expect(JSON.stringify(overview.body)).not.toContain('SECRETO-B');
    expect(prompts.at(-1)).toContain('Qual a situação do portfólio?');
    expect(prompts.at(-1)).not.toContain('SECRETO');

    const overviewLog = await prisma.aiUsageLog.findFirst({
      where: { contractId: contractA1Id, feature: 'copilot.classify', status: 'SUCCESS' },
      orderBy: { id: 'desc' },
    });
    expect(overviewLog?.metadata).toMatchObject({
      questionLength: 'Qual a situação do portfólio?'.length,
      organizationId: orgAId,
    });
    const overviewAudit = await waitForAudit({
      contractId: contractA1Id,
      action: 'AI_COPILOT_QUERIED',
      entityId: contractA1Id,
    });
    expect(overviewAudit).not.toBeNull();
    expect(overviewAudit?.details).toMatchObject({
      intent: 'portfolio.overview',
      accessibleContracts: 3,
    });

    // LEITOR só enxerga o contrato em que é membro.
    const leitorOverview = await request(app)
      .post(`/contracts/${contractA1Id}/ai/copilot/query`)
      .set(auth(leitorA.token))
      .send({ question: 'Resumo do meu contrato' });
    expect(leitorOverview.status).toBe(200);
    expect(leitorOverview.body.data).toMatchObject({
      contracts: 1,
      documents: 3,
      pendingApprovals: 1,
      pendingGrds: 0,
      overdueGrds: 0,
    });

    nextResponse = {
      intent: 'approvals.pending',
      params: { stage: 'APROVACAO', contractId: contractA2Id, limit: 5 },
    };
    const approvals = await request(app)
      .post(`/contracts/${contractA1Id}/ai/copilot/query`)
      .set(auth(gestorA.token))
      .send({ question: 'Aprovações de coordenação do contrato A2' });
    expect(approvals.status).toBe(200);
    expect(approvals.body.data.total).toBe(1);
    expect(approvals.body.data.items[0]).toMatchObject({
      stage: 'APROVACAO',
      contractId: contractA2Id,
      contractCodigo: contractA2Codigo,
      codigoDocumento: `F54-DOC-A2C-${approvals.body.data.items[0].codigoDocumento.split('-').pop()}`,
      versionLabel: 'R0',
    });
    expect(approvals.body.answer).toContain(`${contractA2Codigo}/`);
    expect(JSON.stringify(approvals.body)).not.toContain('SECRETO');

    nextResponse = { intent: 'approvals.pending', params: {} };
    const allApprovals = await request(app)
      .post(`/contracts/${contractA1Id}/ai/copilot/query`)
      .set(auth(gestorA.token))
      .send({ question: 'Todas as aprovações pendentes' });
    expect(allApprovals.status).toBe(200);
    expect(allApprovals.body.data.total).toBe(2);
    const approvalContractIds = allApprovals.body.data.items.map(
      (item: { contractId: number }) => item.contractId
    );
    expect(approvalContractIds).toEqual(expect.arrayContaining([contractA1Id, contractA2Id]));
    expect(approvalContractIds).not.toContain(contractA3Id);
    expect(approvalContractIds).not.toContain(contractB1Id);

    nextResponse = {
      intent: 'grds.pending_ack',
      params: { overdueOnly: true, limit: 5 },
    };
    const overdue = await request(app)
      .post(`/contracts/${contractA1Id}/ai/copilot/query`)
      .set(auth(gestorA.token))
      .send({ question: 'GRDs vencidas aguardando ciência' });
    expect(overdue.status).toBe(200);
    expect(overdue.body.data.total).toBe(1);
    expect(overdue.body.data.items[0]).toMatchObject({
      recipientId: recipientOverdueId,
      nome: 'Cliente Vencido',
      contractId: contractA2Id,
      contractCodigo: contractA2Codigo,
      transmittalCodigo: 'TR-0001',
    });

    nextResponse = { intent: 'grds.pending_ack', params: {} };
    const pendingGrds = await request(app)
      .post(`/contracts/${contractA1Id}/ai/copilot/query`)
      .set(auth(gestorA.token))
      .send({ question: 'GRDs aguardando ciência' });
    expect(pendingGrds.status).toBe(200);
    expect(pendingGrds.body.data.total).toBe(2);
    expect(
      pendingGrds.body.data.items.every((item: { contractId: number }) => item.contractId === contractA2Id)
    ).toBe(true);

    nextResponse = { intent: 'documents.status_summary', params: {} };
    const docsSummary = await request(app)
      .post(`/contracts/${contractA1Id}/ai/copilot/query`)
      .set(auth(gestorA.token))
      .send({ question: 'Resumo de documentos e revisões' });
    expect(docsSummary.status).toBe(200);
    expect(docsSummary.body.data).toEqual({
      totalDocuments: 4,
      withoutRevision: 1,
      revisionsByStatus: { APROVADO: 3, EM_REVISAO: 2 },
    });
    expect(docsSummary.body.answer).toContain('4 documento(s)');
    expect(docsSummary.body.answer).toContain('APROVADO: 3');

    nextResponse = {
      intent: 'documents.status_summary',
      params: { contractId: contractA2Id },
    };
    const docsSummaryA2 = await request(app)
      .post(`/contracts/${contractA1Id}/ai/copilot/query`)
      .set(auth(gestorA.token))
      .send({ question: 'Resumo de documentos do contrato A2' });
    expect(docsSummaryA2.status).toBe(200);
    expect(docsSummaryA2.body.data).toEqual({
      totalDocuments: 1,
      withoutRevision: 0,
      revisionsByStatus: { APROVADO: 1 },
    });

    // Contrato fora do escopo do usuário nunca é consultado.
    const callsBeforeForbidden = completionCalls;
    nextResponse = {
      intent: 'approvals.pending',
      params: { contractId: contractA3Id },
    };
    const forbiddenA3 = await request(app)
      .post(`/contracts/${contractA1Id}/ai/copilot/query`)
      .set(auth(gestorA.token))
      .send({ question: 'Aprovações do contrato A3' });
    expect(forbiddenA3.status).toBe(403);
    expect(forbiddenA3.body.code).toBe('AI_COPILOT_FORBIDDEN');
    expect(JSON.stringify(forbiddenA3.body)).not.toContain('SECRETO-A3');

    nextResponse = {
      intent: 'approvals.pending',
      params: { contractId: contractB1Id },
    };
    const forbiddenB1 = await request(app)
      .post(`/contracts/${contractA1Id}/ai/copilot/query`)
      .set(auth(gestorA.token))
      .send({ question: 'Aprovações do contrato B1' });
    expect(forbiddenB1.status).toBe(403);
    expect(forbiddenB1.body.code).toBe('AI_COPILOT_FORBIDDEN');
    expect(JSON.stringify(forbiddenB1.body)).not.toContain('SECRETO-B');
    expect(completionCalls).toBe(callsBeforeForbidden + 2);

    // Intent fora do catálogo e parâmetros inválidos.
    nextResponse = { intent: 'unsupported', params: {} };
    const unsupported = await request(app)
      .post(`/contracts/${contractA1Id}/ai/copilot/query`)
      .set(auth(gestorA.token))
      .send({ question: 'Execute um SQL livre' });
    expect(unsupported.status).toBe(422);
    expect(unsupported.body.code).toBe('AI_COPILOT_UNSUPPORTED_QUERY');

    nextResponse = { intent: 'approvals.pending', params: { limit: 999 } };
    const invalidQuery = await request(app)
      .post(`/contracts/${contractA1Id}/ai/copilot/query`)
      .set(auth(gestorA.token))
      .send({ question: 'Aprovações com limite enorme' });
    expect(invalidQuery.status).toBe(422);
    expect(invalidQuery.body.code).toBe('AI_COPILOT_INVALID_QUERY');

    serverMode = 'invalid-json';
    const invalidResponse = await request(app)
      .post(`/contracts/${contractA1Id}/ai/copilot/query`)
      .set(auth(gestorA.token))
      .send({ question: 'Resumo do portfólio' });
    expect(invalidResponse.status).toBe(502);
    expect(invalidResponse.body.code).toBe('AI_INSIGHTS_INVALID_RESPONSE');

    // Contrato B só enxerga o próprio portfólio.
    serverMode = 'ok';
    nextResponse = { intent: 'portfolio.overview', params: {} };
    const overviewB = await request(app)
      .post(`/contracts/${contractB1Id}/ai/copilot/query`)
      .set(auth(gestorB.token))
      .send({ question: 'Situação do portfólio B' });
    expect(overviewB.status).toBe(200);
    expect(overviewB.body.data).toEqual({
      contracts: 1,
      documents: 1,
      pendingApprovals: 0,
      pendingGrds: 1,
      overdueGrds: 0,
    });
    expect(overviewB.body.answer).toContain('1 contrato(s)');
    expect(JSON.stringify(overviewB.body)).not.toContain('SECRETO-A3');
    expect(JSON.stringify(overviewB.body)).not.toContain(docA1Code);
    expect(orgBId).toBeTypeOf('number');
    expect(docA3Id).toBeTypeOf('number');
    expect(docA2Id).toBeTypeOf('number');
    expect(docA2ContractDocId).toBeTypeOf('number');
    expect(docA3SecretId).toBeTypeOf('number');
    expect(docB1Id).toBeTypeOf('number');
    expect(revA3SecretId).toBeTypeOf('number');
    expect(contractA1Codigo).toBeTruthy();
    expect(contractB1Codigo).toBeTruthy();
  });

  it('degrada sem chave, respeita o orçamento mensal e registra logs BLOCKED', async () => {
    nextResponse = { intent: 'portfolio.overview', params: {} };

    const savedKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const callsBefore = completionCalls;
      const blockedMdr = await request(app)
        .post(`/contracts/${contractA1Id}/ai/mdr/analysis`)
        .set(auth(gestorA.token))
        .send({});
      expect(blockedMdr.status).toBe(503);
      expect(blockedMdr.body.code).toBe('AI_NOT_CONFIGURED');

      const blockedCopilot = await request(app)
        .post(`/contracts/${contractA1Id}/ai/copilot/query`)
        .set(auth(gestorA.token))
        .send({ question: 'Resumo do portfólio' });
      expect(blockedCopilot.status).toBe(503);
      expect(blockedCopilot.body.code).toBe('AI_NOT_CONFIGURED');
      expect(completionCalls).toBe(callsBefore);

      const blockedLog = await prisma.aiUsageLog.findFirst({
        where: {
          contractId: contractA1Id,
          feature: 'copilot.classify',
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

    const budgetZero = await request(app)
      .patch(`/contracts/${contractA1Id}/ai/settings`)
      .set(auth(gestorA.token))
      .send({ monthlyBudgetCents: 0 });
    expect(budgetZero.status).toBe(200);
    try {
      const callsBefore = completionCalls;
      const overBudget = await request(app)
        .post(`/contracts/${contractA1Id}/ai/copilot/query`)
        .set(auth(gestorA.token))
        .send({ question: 'Resumo do portfólio' });
      expect(overBudget.status).toBe(429);
      expect(overBudget.body.code).toBe('AI_BUDGET_EXCEEDED');
      expect(completionCalls).toBe(callsBefore);

      const budgetLog = await prisma.aiUsageLog.findFirst({
        where: {
          contractId: contractA1Id,
          feature: 'copilot.classify',
          status: 'BLOCKED',
          errorMessage: 'AI_BUDGET_EXCEEDED',
        },
        orderBy: { id: 'desc' },
      });
      expect(budgetLog).not.toBeNull();
    } finally {
      const restore = await request(app)
        .patch(`/contracts/${contractA1Id}/ai/settings`)
        .set(auth(gestorA.token))
        .send({ monthlyBudgetCents: 5000 });
      expect(restore.status).toBe(200);
    }

    // Sanidade: volta a funcionar após restaurar chave e orçamento.
    const afterRestore = await request(app)
      .post(`/contracts/${contractA1Id}/ai/copilot/query`)
      .set(auth(gestorA.token))
      .send({ question: 'Resumo do portfólio' });
    expect(afterRestore.status).toBe(200);
    expect(afterRestore.body.data.contracts).toBe(3);
  });
});
