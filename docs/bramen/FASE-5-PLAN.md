# Fase 5 — Inteligência Bramen (IA)

> Plano vivo da Fase 5 (branch `feat/fase-5-inteligencia-ia`). Decisões: `05-DECISOES.md`
> (DEC-030 e seguintes). Roadmap: `04-ROADMAP.md`.

## 1. Escopo (roadmap)
- Gateway de IA agnóstico, feature flag por organização/contrato, log de custo, sem treino com dados
  do cliente.
- Extração de carimbo/legenda com revisão humana; MDR inteligente; busca semântica com `pgvector`;
  assistente RAG com citações; resumo de diferenças; pré-flight de GRD; consolidação de comentários;
  copilot do portfólio com consultas seguras.
- Evals e meta de acurácia para campos-chave.

**Gate da fase:** evals documentadas; teste de não-vazamento cross-tenant; degradação sem chave; push.

## 2. Decisões da fase
- **O4 respondida:** gateway agnóstico com interface `AiProvider`; **Gemini** como provedor padrão
  (`GEMINI_API_KEY`) e **OpenAI** como fallback (`OPENAI_API_KEY`); `Noop` quando não há chave.
- **Orçamento:** caps mensais em cascata (contrato → organização → env) + log de custo por chamada;
  bloqueio antes de chamar o provedor ao atingir o teto (DEC-030).
- **Escopo:** roadmap completo em etapas 5.1–5.4.

## 3. Etapas

### Etapa 5.1 — Gateway de IA, feature flags, orçamento e log de custo (concluída em 2026-12-22)
- Schema: enum `AiUsageStatus` (`SUCCESS`/`ERROR`/`BLOCKED`); `Organization.aiEnabled` (default
  `false`) e `Organization.aiMonthlyBudgetCents`; `Contract.aiEnabled` (`null` herda organização) e
  `Contract.aiMonthlyBudgetCents`; model `AiUsageLog` (tenant-scoped por contrato/organização,
  `costUsd Decimal(12,6)`, tokens, latência, `requestId`, `metadata`, índices por contrato/organização/
  feature/status). Migration `20261221150000_fase5_ai_gateway` (DDL + RLS `tenant_isolation`);
  `prisma/rls/fase5_ai_gateway_rls.sql` para reaplicação idempotente.
- Gateway (`src/lib/ai/`):
  - `types.ts`: `AiProvider`, `AiCompletionRequest/Result`, `AiUsage`, erros tipados
    (`AiProviderNotConfiguredError`, `AiProviderRequestError`).
  - `pricing.ts`: tabela de preços por modelo (USD/1M tokens), fallback e overrides
    `AI_PRICE_INPUT_USD_PER_MTOK`/`AI_PRICE_OUTPUT_USD_PER_MTOK`; conversões micro-USD.
  - `geminiProvider.ts`: `POST {GEMINI_API_URL}/models/{model}:generateContent?key=...` (padrão
    `gemini-2.0-flash`), `systemInstruction`, `generationConfig` e leitura de `usageMetadata`.
  - `openaiProvider.ts`: `POST {OPENAI_API_URL}/chat/completions` (padrão `gpt-4o-mini`),
    `store: false`, `response_format` JSON e leitura de `usage`.
  - `noopProvider.ts` e `providerRegistry.ts`: resolução por `AI_PROVIDER` (padrão `gemini`), fallback
    para o outro provedor e degradação para `Noop`.
- Serviço (`src/modules/ai/ai.service.ts`): `complete()` com flag efetiva
  (`contract.aiEnabled ?? organization.aiEnabled`), resolução de orçamento, bloqueio por teto mensal
  (mês UTC, somatório de `SUCCESS` em micro-USD), log de custo por chamada (`SUCCESS`/`ERROR`/`BLOCKED`),
  `getStatus()`, `listUsage()` (filtros/paginação) e atualização de settings de contrato (auditoria
  `AI_SETTINGS_UPDATED`) e organização.
- API:
  - `GET /contracts/:contractId/ai/status` — membros do contrato (flag efetiva, provedor configurado,
    orçamento/fonte, uso do mês).
  - `PATCH /contracts/:contractId/ai/settings` — `GESTOR`/`COORDENADOR` (`enabled: boolean|null`,
    `monthlyBudgetCents: int|null`).
  - `GET /contracts/:contractId/ai/usage` — `GESTOR`/`COORDENADOR` (logs paginados, filtros
    `status`/`feature`/`from`/`to`).
  - `GET/PATCH /organizations/:organizationId/ai-settings` — membership da organização; escrita
    `ORG_ADMIN`.
- Isolamento: `AiUsageLog` em `TENANT_SCOPED_MODELS`; testes negativos cross-tenant em todas as rotas
  novas; `requireOrganizationMembership` lê `x-organization-id` e valida membership sob RLS.
- Testes: `tests/unit/aiGateway.test.ts` (preços, provedores contra servidor HTTP local real,
  resolução/fallback/degradação), `tests/unit/aiController.test.ts` (mapeamento de erros/RBAC),
  `tests/integration/ai_gateway.test.ts` (flags, RBAC, isolamento, custo/cap, erro de provedor,
  degradação sem chave) e `rls_policies`/`rls_runtime` cobrindo `AiUsageLog`.

### Etapa 5.2 — Extração de carimbo/legenda com revisão humana (concluída em 2026-12-22)
- Schema: enum `AiExtractionStatus` (`PENDING`/`ACCEPTED`/`REJECTED`) e model `AiExtractionSuggestion`
  (tenant-scoped por contrato/organização, `fields`/`appliedFields` JSON, `usageLogId`, revisor/data/
  observação; índices por contrato+status, revisão+status e documento). Migration
  `20261222120000_fase5_ai_extraction` + `prisma/rls/fase5_ai_extraction_rls.sql`.
- Lib (`src/lib/ai/extraction.ts`): catálogo canônico de 9 campos do carimbo/legenda, prompt e JSON
  Schema para o provedor, parser tolerante (`{fields:[...]}`, array ou mapa; cercas markdown; ignora
  chaves desconhecidas/vazias), normalização de datas (`YYYY-MM-DD`/`DD/MM/YYYY`), merge de overrides
  humanos, mapeamento para colunas do `Document` e merge em `Document.metadata.carimbo`.
- Serviço (`src/modules/ai/aiExtraction.service.ts`): geração via `AiService.complete` com feature
  `stamp.extract` e metadados `{documentId, revisionId, versionLabel}`; listagem/detalhe; aceite
  transacional aplicando campos (inclusive editados) ao documento, casando disciplina do contrato e
  detectando conflito de código; rejeição; auditoria `AI_EXTRACTION_CREATED`/`ACCEPTED`/`REJECTED`.
- API: `POST/GET /contracts/:contractId/ai/extractions`, `GET /:extractionId`,
  `POST /:extractionId/accept` e `POST /:extractionId/reject` (geração/aceite/rejeição para
  `GESTOR`/`COORDENADOR`/`ENGENHEIRO`/`DOC_CONTROL`; leitura para membros; erros 404/409/422/400/502).
- Isolamento: `AiExtractionSuggestion` em `TENANT_SCOPED_MODELS` e RLS `tenant_isolation`; testes
  cross-tenant em criação, detalhe, aceite, rejeição e listagem.
- Testes: `tests/unit/aiExtraction.test.ts` (9 testes), `tests/unit/aiExtractionController.test.ts`
  (4 testes) e `tests/integration/ai_extraction.test.ts` (2 testes com servidor Gemini local real);
  cobertura 5.2: 97,6% statements e 99,3% linhas nos arquivos novos.

### Etapa 5.3 — `pgvector`, busca semântica e assistente RAG com citações (pendente)
### Etapa 5.4 — MDR inteligente, resumo de diferenças, pré-flight de GRD, consolidação de comentários
e copilot do portfólio (pendente)
