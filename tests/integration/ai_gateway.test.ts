import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http';
import { createApp } from '../../src/app';
import { prisma } from '../../src/prisma';
import { runWithTenant } from '../../src/lib/tenantContext';
import {
  AiBudgetExceededError,
  AiFeatureDisabledError,
  AiService,
} from '../../src/modules/ai/ai.service';
import {
  AiProviderNotConfiguredError,
  AiProviderRequestError,
} from '../../src/lib/ai/types';
import { purgeOrganizationsBySlugPrefix, purgeUsersByEmailPrefix } from '../helpers/testData';

describe('Fase 5.1 — Gateway de IA: flags, orçamento, custo e isolamento de tenant', () => {
  const app = createApp();
  const secret = process.env.JWT_SECRET || 'test_jwt_secret_12345';
  const ORG_PREFIX = 'org-f51-';
  const USER_PREFIX = 'f51-';

  const ENV_KEYS = [
    'AI_PROVIDER',
    'GEMINI_API_KEY',
    'GEMINI_API_URL',
    'GEMINI_MODEL',
    'OPENAI_API_KEY',
    'OPENAI_API_URL',
    'OPENAI_MODEL',
    'AI_MONTHLY_BUDGET_USD_CENTS',
    'AI_PRICE_INPUT_USD_PER_MTOK',
    'AI_PRICE_OUTPUT_USD_PER_MTOK',
    'AI_TIMEOUT_MS',
  ] as const;
  const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

  let server: Server;
  let serverBaseUrl: string;
  let serverMode: 'ok' | 'error' = 'ok';
  let geminiCalls = 0;

  let orgAId: number;
  let orgBId: number;
  let contractAId: number;
  let contractBId: number;
  let gestorA: { id: number; token: string };
  let coordA: { id: number; token: string };
  let leitorA: { id: number; token: string };
  let gestorB: { id: number; token: string };

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const tenantCtx = () => ({ userId: gestorA.id, contractId: contractAId, organizationId: orgAId });

  beforeAll(async () => {
    for (const key of ENV_KEYS) savedEnv[key] = process.env[key];

    await purgeOrganizationsBySlugPrefix(ORG_PREFIX);
    await purgeUsersByEmailPrefix(USER_PREFIX);

    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      req.on('end', () => {
        geminiCalls += 1;
        if (serverMode === 'error') {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'upstream down' } }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'resposta de teste' }] } }],
            usageMetadata: {
              promptTokenCount: 1000,
              candidatesTokenCount: 500,
              totalTokenCount: 1500,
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
    // 1500 tokens * 100 USD/1M = 0.15 USD = 15 centavos por chamada
    process.env.AI_PRICE_INPUT_USD_PER_MTOK = '100';
    process.env.AI_PRICE_OUTPUT_USD_PER_MTOK = '100';

    const senhaHash = await bcrypt.hash('Senha123!', 10);
    const suffix = Date.now();

    const createUser = async (label: string) => {
      const email = `${USER_PREFIX}${label}-${suffix}@exemplo.com`;
      const user = await prisma.user.create({
        data: { nome: `F51 ${label}`, email, senhaHash, globalRole: 'USER' },
      });
      return {
        id: user.id,
        token: jwt.sign({ userId: user.id, globalRole: 'USER' }, secret),
      };
    };

    gestorA = await createUser('gestor-a');
    coordA = await createUser('coord-a');
    leitorA = await createUser('leitor-a');
    gestorB = await createUser('gestor-b');

    const orgA = await prisma.organization.create({
      data: { nome: 'Org F51 A', slug: `${ORG_PREFIX}a-${suffix}` },
    });
    const orgB = await prisma.organization.create({
      data: { nome: 'Org F51 B', slug: `${ORG_PREFIX}b-${suffix}` },
    });
    orgAId = orgA.id;
    orgBId = orgB.id;

    await prisma.organizationMembership.createMany({
      data: [
        { organizationId: orgAId, userId: gestorA.id, role: 'ORG_ADMIN' },
        { organizationId: orgAId, userId: coordA.id, role: 'ORG_MEMBER' },
        { organizationId: orgBId, userId: gestorB.id, role: 'ORG_ADMIN' },
      ],
    });

    const clientA = await prisma.client.create({
      data: { nome: 'Cliente F51 A', organizationId: orgAId },
    });
    const clientB = await prisma.client.create({
      data: { nome: 'Cliente F51 B', organizationId: orgBId },
    });

    const contractA = await prisma.contract.create({
      data: {
        nome: 'Contrato F51 A',
        codigo: `F51-A-${suffix}`,
        clientId: clientA.id,
        memberships: {
          create: [
            { userId: gestorA.id, role: 'GESTOR' },
            { userId: coordA.id, role: 'COORDENADOR' },
            { userId: leitorA.id, role: 'LEITOR' },
          ],
        },
      },
    });
    const contractB = await prisma.contract.create({
      data: {
        nome: 'Contrato F51 B',
        codigo: `F51-B-${suffix}`,
        clientId: clientB.id,
        memberships: { create: [{ userId: gestorB.id, role: 'GESTOR' }] },
      },
    });
    contractAId = contractA.id;
    contractBId = contractB.id;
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
  });

  it('configura flag/orçamento por contrato e organização com RBAC e isolamento de tenant', async () => {
    const initialStatus = await request(app)
      .get(`/contracts/${contractAId}/ai/status`)
      .set(auth(leitorA.token));
    expect(initialStatus.status).toBe(200);
    expect(initialStatus.body.enabled).toBe(false);
    expect(initialStatus.body.contractEnabled).toBeNull();
    expect(initialStatus.body.organizationEnabled).toBe(false);
    expect(initialStatus.body.provider).toMatchObject({
      configured: true,
      provider: 'gemini',
      preferred: 'gemini',
      fallback: 'openai',
      model: 'gemini-2.0-flash',
    });
    expect(initialStatus.body.budget).toMatchObject({
      monthlyBudgetCents: 5000,
      source: 'env',
      exceeded: false,
    });
    expect(initialStatus.body.usage.calls).toBe(0);

    const leitorPatch = await request(app)
      .patch(`/contracts/${contractAId}/ai/settings`)
      .set(auth(leitorA.token))
      .send({ enabled: true });
    expect(leitorPatch.status).toBe(403);
    expect(leitorPatch.body.code).toBe('AI_MANAGE_FORBIDDEN');

    const invalidPatch = await request(app)
      .patch(`/contracts/${contractAId}/ai/settings`)
      .set(auth(gestorA.token))
      .send({});
    expect(invalidPatch.status).toBe(400);

    const contractPatch = await request(app)
      .patch(`/contracts/${contractAId}/ai/settings`)
      .set(auth(gestorA.token))
      .send({ enabled: true, monthlyBudgetCents: 100 });
    expect(contractPatch.status).toBe(200);
    expect(contractPatch.body.settings).toEqual({
      contractId: contractAId,
      enabled: true,
      monthlyBudgetCents: 100,
    });
    expect(contractPatch.body.status.enabled).toBe(true);
    expect(contractPatch.body.status.budget).toMatchObject({
      monthlyBudgetCents: 100,
      source: 'contract',
    });

    // Coordenador também pode gerenciar; null volta a herdar da organização.
    const inheritPatch = await request(app)
      .patch(`/contracts/${contractAId}/ai/settings`)
      .set(auth(coordA.token))
      .send({ enabled: null, monthlyBudgetCents: null });
    expect(inheritPatch.status).toBe(200);
    expect(inheritPatch.body.status.enabled).toBe(false);
    expect(inheritPatch.body.status.budget.source).toBe('env');

    const orgMemberPatch = await request(app)
      .patch(`/organizations/${orgAId}/ai-settings`)
      .set(auth(coordA.token))
      .send({ enabled: true });
    expect(orgMemberPatch.status).toBe(403);
    expect(orgMemberPatch.body.code).toBe('AI_ORG_ADMIN_REQUIRED');

    const orgPatch = await request(app)
      .patch(`/organizations/${orgAId}/ai-settings`)
      .set(auth(gestorA.token))
      .send({ enabled: true, monthlyBudgetCents: 200 });
    expect(orgPatch.status).toBe(200);
    expect(orgPatch.body.settings).toEqual({
      organizationId: orgAId,
      enabled: true,
      monthlyBudgetCents: 200,
    });

    const invalidOrgPatch = await request(app)
      .patch(`/organizations/${orgAId}/ai-settings`)
      .set(auth(gestorA.token))
      .send({});
    expect(invalidOrgPatch.status).toBe(400);

    const orgSettings = await request(app)
      .get(`/organizations/${orgAId}/ai-settings`)
      .set(auth(leitorA.token));
    expect(orgSettings.status).toBe(403); // leitorA não é membro da organização

    const orgSettingsAdmin = await request(app)
      .get(`/organizations/${orgAId}/ai-settings`)
      .set(auth(gestorA.token));
    expect(orgSettingsAdmin.status).toBe(200);
    expect(orgSettingsAdmin.body).toMatchObject({ enabled: true, monthlyBudgetCents: 200 });

    const inheritedStatus = await request(app)
      .get(`/contracts/${contractAId}/ai/status`)
      .set(auth(gestorA.token));
    expect(inheritedStatus.status).toBe(200);
    expect(inheritedStatus.body.enabled).toBe(true);
    expect(inheritedStatus.body.budget).toMatchObject({
      monthlyBudgetCents: 200,
      source: 'organization',
    });

    // Outro tenant não acessa contrato nem configuração da organização A.
    const crossContract = await request(app)
      .get(`/contracts/${contractAId}/ai/status`)
      .set(auth(gestorB.token));
    expect(crossContract.status).toBe(403);

    const crossOrgGet = await request(app)
      .get(`/organizations/${orgAId}/ai-settings`)
      .set(auth(gestorB.token));
    expect(crossOrgGet.status).toBe(403);

    const crossOrgPatch = await request(app)
      .patch(`/organizations/${orgAId}/ai-settings`)
      .set(auth(gestorB.token))
      .send({ enabled: false });
    expect(crossOrgPatch.status).toBe(403);

    const crossUsage = await request(app)
      .get(`/contracts/${contractAId}/ai/usage`)
      .set(auth(gestorB.token));
    expect(crossUsage.status).toBe(403);

    const leitorUsage = await request(app)
      .get(`/contracts/${contractAId}/ai/usage`)
      .set(auth(leitorA.token));
    expect(leitorUsage.status).toBe(403);
    expect(leitorUsage.body.code).toBe('AI_MANAGE_FORBIDDEN');

    const usageA = await request(app)
      .get(`/contracts/${contractAId}/ai/usage`)
      .set(auth(gestorA.token));
    expect(usageA.status).toBe(200);
    expect(usageA.body).toMatchObject({ logs: [], total: 0, limit: 50, offset: 0 });

    const usageB = await request(app)
      .get(`/contracts/${contractBId}/ai/usage`)
      .set(auth(gestorB.token));
    expect(usageB.status).toBe(200);
    expect(usageB.body.logs).toHaveLength(0);
  });

  it('registra tokens/custo por chamada, bloqueia ao exceder o orçamento e isola o uso por tenant', async () => {
    const settings = await request(app)
      .patch(`/contracts/${contractAId}/ai/settings`)
      .set(auth(gestorA.token))
      .send({ enabled: true, monthlyBudgetCents: 40 });
    expect(settings.status).toBe(200);

    const callsBefore = geminiCalls;
    const call = () =>
      runWithTenant(tenantCtx(), () =>
        AiService.complete({
          contractId: contractAId,
          userId: gestorA.id,
          feature: 'test.resumo',
          system: 'Sistema de teste',
          messages: [{ role: 'user', content: 'Resuma o documento' }],
          metadata: { documentId: 123 },
        })
      );

    const first = await call();
    expect(first).toMatchObject({
      text: 'resposta de teste',
      provider: 'gemini',
      model: 'gemini-2.0-flash',
      usage: { promptTokens: 1000, completionTokens: 500, totalTokens: 1500 },
      costUsd: 0.15,
    });
    expect(first.usageLogId).toBeTypeOf('number');
    expect(first.requestId).toMatch(/^[0-9a-f-]{36}$/);

    await call(); // 30 centavos acumulados
    const third = await call(); // 45 centavos acumulados
    expect(third.costUsd).toBe(0.15);
    expect(geminiCalls - callsBefore).toBe(3);

    await expect(call()).rejects.toBeInstanceOf(AiBudgetExceededError);
    expect(geminiCalls - callsBefore).toBe(3); // provedor não foi chamado

    const status = await request(app)
      .get(`/contracts/${contractAId}/ai/status`)
      .set(auth(gestorA.token));
    expect(status.status).toBe(200);
    expect(status.body.usage).toMatchObject({
      calls: 4,
      successCalls: 3,
      blockedCalls: 1,
      errorCalls: 0,
      promptTokens: 3000,
      completionTokens: 1500,
      totalTokens: 4500,
    });
    expect(status.body.usage.costUsd).toBeCloseTo(0.45, 6);
    expect(status.body.budget.exceeded).toBe(true);

    const allUsage = await request(app)
      .get(`/contracts/${contractAId}/ai/usage`)
      .set(auth(gestorA.token));
    expect(allUsage.status).toBe(200);
    expect(allUsage.body.total).toBe(4);
    expect(allUsage.body.logs[0]).toMatchObject({
      feature: 'test.resumo',
      provider: 'gemini',
      status: 'BLOCKED',
      errorMessage: 'AI_BUDGET_EXCEEDED',
      costUsd: 0,
    });
    expect(allUsage.body.logs[0].userId).toBe(gestorA.id);
    expect(allUsage.body.logs[1]).toMatchObject({
      status: 'SUCCESS',
      promptTokens: 1000,
      completionTokens: 500,
      costUsd: 0.15,
      metadata: { documentId: 123 },
    });
    expect(typeof allUsage.body.logs[1].costUsd).toBe('number');

    const filtered = await request(app)
      .get(`/contracts/${contractAId}/ai/usage?status=SUCCESS&limit=2&offset=1`)
      .set(auth(gestorA.token));
    expect(filtered.status).toBe(200);
    expect(filtered.body.total).toBe(3);
    expect(filtered.body.logs).toHaveLength(2);
    expect(filtered.body.limit).toBe(2);
    expect(filtered.body.offset).toBe(1);

    const byFeature = await request(app)
      .get(`/contracts/${contractAId}/ai/usage?feature=test.resumo&from=2000-01-01T00:00:00.000Z&to=2999-01-01T00:00:00.000Z`)
      .set(auth(gestorA.token));
    expect(byFeature.status).toBe(200);
    expect(byFeature.body.total).toBe(4);

    const invalidQuery = await request(app)
      .get(`/contracts/${contractAId}/ai/usage?status=INVALIDO`)
      .set(auth(gestorA.token));
    expect(invalidQuery.status).toBe(400);

    const invalidDate = await request(app)
      .get(`/contracts/${contractAId}/ai/usage?from=nao-e-data`)
      .set(auth(gestorA.token));
    expect(invalidDate.status).toBe(400);

    // Uso do tenant A nunca aparece no tenant B.
    const usageB = await request(app)
      .get(`/contracts/${contractBId}/ai/usage`)
      .set(auth(gestorB.token));
    expect(usageB.status).toBe(200);
    expect(usageB.body.total).toBe(0);
    expect(usageB.body.logs).toHaveLength(0);

    const statusB = await request(app)
      .get(`/contracts/${contractBId}/ai/status`)
      .set(auth(gestorB.token));
    expect(statusB.status).toBe(200);
    expect(statusB.body.usage.calls).toBe(0);
  });

  it('degrada sem chave, respeita feature flag desligada e registra erro do provedor', async () => {
    // Desliga contrato (herda organização) → flag bloqueia antes do provedor.
    await request(app)
      .patch(`/contracts/${contractAId}/ai/settings`)
      .set(auth(gestorA.token))
      .send({ enabled: null, monthlyBudgetCents: null });
    await request(app)
      .patch(`/organizations/${orgAId}/ai-settings`)
      .set(auth(gestorA.token))
      .send({ enabled: false, monthlyBudgetCents: null });

    const callsBeforeDisabled = geminiCalls;
    await expect(
      runWithTenant(tenantCtx(), () =>
        AiService.complete({
          contractId: contractAId,
          userId: gestorA.id,
          feature: 'test.desligado',
          messages: [{ role: 'user', content: 'oi' }],
        })
      )
    ).rejects.toBeInstanceOf(AiFeatureDisabledError);
    expect(geminiCalls).toBe(callsBeforeDisabled);

    // Habilita com orçamento folgado e remove as chaves → degradação explícita.
    await request(app)
      .patch(`/organizations/${orgAId}/ai-settings`)
      .set(auth(gestorA.token))
      .send({ enabled: true, monthlyBudgetCents: 200 });
    const savedGeminiKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENAI_API_KEY;

    const degradedStatus = await request(app)
      .get(`/contracts/${contractAId}/ai/status`)
      .set(auth(gestorA.token));
    expect(degradedStatus.status).toBe(200);
    expect(degradedStatus.body.enabled).toBe(true);
    expect(degradedStatus.body.provider.configured).toBe(false);
    expect(degradedStatus.body.provider.provider).toBeNull();

    await expect(
      runWithTenant(tenantCtx(), () =>
        AiService.complete({
          contractId: contractAId,
          userId: gestorA.id,
          feature: 'test.sem-chave',
          messages: [{ role: 'user', content: 'oi' }],
        })
      )
    ).rejects.toBeInstanceOf(AiProviderNotConfiguredError);

    const blockedLog = await prisma.aiUsageLog.findFirst({
      where: { contractId: contractAId, feature: 'test.sem-chave' },
      orderBy: { id: 'desc' },
    });
    expect(blockedLog).toMatchObject({
      status: 'BLOCKED',
      provider: 'none',
      errorMessage: 'AI_NOT_CONFIGURED',
    });

    process.env.GEMINI_API_KEY = savedGeminiKey;

    // Erro do provedor vira ERROR log e propaga o erro tipado.
    serverMode = 'error';
    await expect(
      runWithTenant(tenantCtx(), () =>
        AiService.complete({
          contractId: contractAId,
          userId: gestorA.id,
          feature: 'test.erro',
          messages: [{ role: 'user', content: 'oi' }],
        })
      )
    ).rejects.toBeInstanceOf(AiProviderRequestError);

    const errorLog = await prisma.aiUsageLog.findFirst({
      where: { contractId: contractAId, feature: 'test.erro' },
      orderBy: { id: 'desc' },
    });
    expect(errorLog).toMatchObject({
      status: 'ERROR',
      provider: 'gemini',
      errorMessage: expect.stringContaining('upstream down'),
    });

    serverMode = 'ok';
    const recovered = await runWithTenant(tenantCtx(), () =>
      AiService.complete({
        contractId: contractAId,
        userId: gestorA.id,
        feature: 'test.recuperado',
        messages: [{ role: 'user', content: 'oi' }],
      })
    );
    expect(recovered.text).toBe('resposta de teste');

    // Contrato inexistente / fora do tenant.
    await expect(
      runWithTenant(tenantCtx(), () =>
        AiService.complete({
          contractId: 999_999_999,
          feature: 'test.inexistente',
          messages: [{ role: 'user', content: 'oi' }],
        })
      )
    ).rejects.toMatchObject({ code: 'AI_CONTRACT_NOT_FOUND' });

    const missingRoute = await request(app)
      .get('/contracts/999999999/ai/status')
      .set(auth(gestorA.token));
    expect(missingRoute.status).toBe(403);
  });
});
