# Bramen Docs — Roadmap por Fases

> **Documento vivo.** Última atualização: 2026-12-22.
> Este é o roadmap vigente. Qualquer plano anterior no repositório é histórico.
> Decisões e justificativas: [`05-DECISOES.md`](05-DECISOES.md). Visão: [`01-VISAO.md`](01-VISAO.md).

---

## 0. Protocolo de execução

1. **Uma fase por vez.** Antes de iniciar cada fase, as dúvidas listadas devem ser respondidas.
2. **Etapas pequenas.** Cada etapa termina com testes verdes + typecheck/lint/build + commit convencional
   + **push na branch da fase**.
3. **Branch por fase:** `feat/fase-N-slug` a partir da `main`. Ao fim da fase: evidências + **pausa para OK**
   → merge na `main` → próxima branch.
4. **Sem atalhos:** nada de `--no-verify`, teste desabilitado, mock de funcionalidade ou segredo no Git.
5. **Cobertura:** ≥ 80% nos arquivos novos/alterados; teste de isolamento de tenant em toda rota nova.
6. **Documentação viva:** cada fase atualiza este roadmap, `05-DECISOES.md` e `CHANGELOG.md`.

## 1. Status das fases

| Fase | Nome | Status | Branch |
|---|---|---|---|
| 0 | Fundação do programa Bramen Docs | **Concluída** | `feat/fase-0-fundacao` (mergeada) |
| 1 | Núcleo multi-tenant da consultoria | **Concluída** | `feat/fase-1-nucleo-multi-tenant` (mergeada) |
| 2 | Design System & Experiência Bramen | **Concluída** | `feat/fase-2-design-system` (mergeada em `97a3424`) |
| 3 | Document Control 2.0 | **Concluída** | `feat/fase-3-document-control` (mergeada em `c09248d`) |
| 4 | Workflow configurável, GRD 2.0, assinatura e notificações | **Concluída** | `feat/fase-4-workflow-grd` (mergeada em `d1f26ee`) |
| 5 | Inteligência Bramen (IA) | **Concluída** | `feat/fase-5-inteligencia-ia` (mergeada em `7485e6c`) |
| 6 | White-label, colaboração e mobilidade | **Em andamento** | `feat/fase-6-white-label-colaboracao-mobilidade` |
| 7 | Analytics e Planejamento | Não iniciada | — |
| 8 | Comercialização e Operação | Não iniciada | — |
| 9 | Piloto e go-to-market | Contínua | — |

## 2. Fases

### Fase 0 — Fundação do programa Bramen Docs (2–3 dias)
**Objetivo:** base de processo, marca, CI e documentação para não perder contexto.

- [x] Documentação viva em `docs/bramen/` (visão, mercado, arquitetura, roadmap, decisões).
- [x] README do projeto com stack, setup, testes e processo.
- [x] CI no GitHub Actions (backend: typecheck + testes; frontend: lint + build).
- [x] Correção dos 28 erros de lint pré-existentes no frontend (0 erros; warnings do React Compiler ficam para a Fase 2).
- [x] Marca "Bramen Docs" centralizada e aplicada (login, dashboard, layout, título).
- [x] Artefatos `GEMINI.TXT` e `teste-upload.html` fora do Git, preservados em `.local/`.
- [x] Varredura de segredos em arquivos versionados (sem achados; `.env` fora do índice).

**Gate:** CI verde no GitHub; login exibe Bramen Docs; docs publicados; push feito.

### Fase 1 — Núcleo multi-tenant da consultoria (8–12 dias)
**Objetivo:** a consultoria administra seus clientes, projetos, contratos e usuários; o cliente externo entra no portal.

**1A — Carteira da consultoria**
- Migration + backfill idempotente: `Client.organizationId` obrigatório; `ClientMembership` + `ClientRole`;
  `ContractRole += DOC_CONTROL`; `Organization.branding/settings`; `Plan` com `maxActiveClients`,
  `maxInternalUsers`, `maxStorageGB`.
- Módulos `clients` e `contracts`; middleware central de tenant; quotas.
- Frontend: Clientes, detalhe do cliente com projetos, wizard de contrato.

**1B — Portal, auth e RLS**
- [x] Convite de usuário do cliente e aceite; portal restrito ao `clientId`.
- [x] JWT RS256 + refresh token rotativo; logout revogável; reset de senha.
- [x] RLS em todas as tabelas tenant-scoped + script do role `NOBYPASSRLS`.
- [x] Testes negativos de isolamento.

**Gate:** consultoria A cria cliente → projeto → contrato → convida cliente → cliente vê só o seu contrato;
consultoria B recebe 403/404; RLS comprovada; suíte verde; push.

**Dúvidas antes de iniciar:** (a) provedor de e-mail; (b) dados legados para migrar; (c) manter
`x-organization-id` validado por membership (recomendado) ou mover para claim do JWT.

### Fase 2 — Design System & Experiência Bramen (4–6 dias)
- Tokens Tailwind v4 (azul-petróleo + verde-sinal), Inter/Geist, dark/light, motion.
- Biblioteca `ged-frontend/src/ui/*` (Radix + cmdk + sonner + recharts + cva).
- App Shell: sidebar, seletor de organização, command palette (Ctrl+K), notificações, breadcrumbs, mobile.
- Redesenho de login, dashboard da consultoria, clientes, documentos, aprovações, GRD, planejamento, auditoria.
- Vitest + RTL no frontend; acessibilidade e code-splitting.

**Gate:** build/lint/testes; Lighthouse ≥ 90 em acessibilidade/boas práticas; screenshots; push.

### Fase 3 — Document Control 2.0 (8–12 dias)
- Tipos de documento + schema de metadados; numeração configurável; propósito de emissão; ISO 19650
  (`informationState`, `suitabilityCode`, `classification`); formato A0–A4 + A1 equivalente.
- Upload presigned com hash SHA-256, páginas, check-in/check-out, conversão Office→PDF, thumbnails.
- Viewer PDF.js + DXF; markup/redlining; comparação de revisões (texto + visual); MDR 2.0 com import/export;
  busca full-text PT-BR.

**Gate:** importar MDR → R0 escaneada → OCR → busca → markup → R1 → comparar → MDR atualizado; push.

### Fase 4 — Workflow configurável, GRD 2.0, assinatura e notificações (8–12 dias)
- Workflow templates por contrato/tipo (papel, estágio, SLA, paralelo, opcional) mantendo o padrão 3 estágios.
- Tela de revisão com comentários consolidados, checklist, PDF comentado e assinatura eletrônica
  (hash + usuário + IP + timestamp).
- GRD 2.0: múltiplos destinatários, propósito, acknowledgment por link sem login, snapshot imutável,
  capa PDF, ZIP, log de distribuição, substituídos.
- Portal do cliente (caixa de entrada, revisão, ciência), e-mail transacional, SSE e webhooks com HMAC.

**Gate:** documento → verificação → aprovação → GRD → acknowledgment → aprovação do cliente → R1; push.

### Fase 5 — Inteligência Bramen (IA) (8–14 dias)
- Gateway de IA agnóstico, feature flag por organização/contrato, log de custo, sem treino com dados do cliente.
- Extração de carimbo/legenda com revisão humana; MDR inteligente; busca semântica com `pgvector`;
  assistente RAG com citações; resumo de diferenças; pré-flight de GRD; consolidação de comentários;
  copilot do portfólio com consultas seguras.
- Evals e meta de acurácia para campos-chave.

**Gate:** evals documentadas; teste de não-vazamento cross-tenant; degradação sem chave; push.

### Fase 6 — White-label, colaboração e mobilidade (4–6 dias)
- Branding por organização (logo, cor, slug, remetente), portal white-label, PWA, QR de verificação de
  revisão vigente, onboarding wizard, colaboração em tempo real.

### Fase 7 — Analytics e Planejamento (4–6 dias)
- KPIs de ciclo, SLA, retrabalho, GRDs vencidas, portfólio por cliente; relatórios PDF/XLSX e envio agendado;
  WorkPackage 2.0 com pesos de progresso.

### Fase 8 — Comercialização e Operação (8–12 dias)
- Landing page, signup/trial, billing (Pix/boleto/cartão), console SYSADMIN.
- Observabilidade, backup/restore testado, LGPD/DPA, OpenAPI, worker Docker + DLQ.
- Deploy staging/produção + CD.

### Fase 9 — Piloto e go-to-market (contínua)
- 3 consultorias design partners; onboarding assistido; métricas; ajustes; estudo de caso; validação de preço.

## 3. Onde estamos agora

**Fase 6 - em andamento na branch `feat/fase-6-white-label-colaboracao-mobilidade`.**
Etapas 6.1/6.2/6.3 concluidas; etapa 6.4 (colaboracao em tempo real, DEC-037) implementada com testes/docs, pronta para commit/push.


**Fase 0 — concluída e mergeada na `main`** (CI verde, marca Bramen Docs aplicada, higiene feita).

**Fase 1 — em andamento na branch `feat/fase-1-nucleo-multi-tenant`.**
Etapa 1A.1 concluída: schema com `Client.organizationId` obrigatório, `ClientMembership`/`ClientRole`,
`ContractRole.DOC_CONTROL`, `Organization.branding/settings` e limites de plano por cliente/usuário;
migration catch-up validada em banco vazio; backfill idempotente executado no banco atual (11 memberships,
8 clientes vinculados); CI ganhou o job `Migrations (banco vazio)`.

Etapa 1A.2 concluída: API `/clients` (listar, detalhar, criar, renomear) com organização validada por
`OrganizationMembership`, escrita restrita a `ORG_ADMIN`, cota de clientes ativos do plano e CNPJ único;
8 testes de integração cobrindo isolamento entre organizações, membership negado e limite do plano.

Etapa 1A.3 concluída: API `/contracts` (listar, criar, atualizar, membros) com isolamento por
`client.organizationId`, criador como `GESTOR`, vínculo por e-mail e cota de usuários internos; 7 testes novos.

Etapa 1A.4 concluída: portal do cliente gerencia usuários existentes com `ClientRole`
(`GET/POST/PATCH/DELETE /clients/:id/members`), recusa time interno e protege o último administrador.

Etapa 1B.1 concluída: autenticação endurecida — access token RS256 (15 min) com refresh token opaco de
30 dias em cookie HttpOnly, rotação com detecção de replay, logout revogável, reset de senha com token de
1 hora e resposta neutra contra enumeração de e-mails (DEC-020). Models `RefreshToken` e
`PasswordResetToken` com migration validada em banco vazio; 68 testes na época.

Etapa 1B.2 concluída: convite do portal por token opaco (SHA-256, 7 dias) com preview público e aceite que
cria/vincula o usuário `isClient` e a `ClientMembership`; rotas `POST /clients/:id/invitations`,
`GET /invitations/:token/preview`, `POST /invitations/:token/accept` (DEC-019). Frontend: página de aceite
`/convite/:token`, esqueci/redefinir senha, link no login, renovação automática de sessão no axios e logout
chamando a API.

Etapa 1B.3 concluída: RLS por organização/contrato em 20 tabelas, políticas `WITH CHECK`, `AuditLog`
append-only no banco e helper `withRlsContext`. A suíte `rls_policies` cria um role `NOBYPASSRLS` e comprova
isolamento, bloqueio de gravação cross-tenant e imutabilidade do log (DEC-021). Script operacional do role
`bramen_app`: `prisma/rls/app_role.sql`.

Etapa 1B.4 concluída: portal mínimo do cliente (`GET /portal/contracts` + página `/portal`) listando apenas
os contratos dos clientes vinculados e os documentos no estágio `CLIENTE`; login de cliente redireciona para
o portal (DEC-022).

**Status da Fase 1:** implementação concluída na branch `feat/fase-1-nucleo-multi-tenant`, suíte com 89 testes
verdes, typecheck/lint/build limpos. Aguardando OK do usuário para merge na `main`.

**Pendências conhecidas (não bloqueiam o merge da Fase 1):**
- `User.isClient=true` sem vínculo inferível (1 usuário no banco atual) — vincular pela UI de clientes.
- Migrations reproduzem o schema em banco vazio; o banco de desenvolvimento segue com `db push` +
  `prisma db execute` do SQL de RLS (baseline documentado em `05-DECISOES.md`).
- Testes usam o banco de desenvolvimento por padrão local (`DATABASE_URL`); no CI usam `DATABASE_URL_TEST`
  (Neon `ged_test`) ou o Postgres efêmero.
- Portal do cliente ainda é read-only; aprovação/ciência/GRD entram na Fase 4.

**Fase 2 — Design System concluída e mergeada na `main` (`97a3424`).**
Tokens semânticos Tailwind v4 em `src/index.css`, UI kit `ged-frontend/src/ui/*` (Button, Badge, Card, Input,
Textarea, Label, Select, Skeleton, Separator, Avatar, PageHeader, EmptyState, BrandMark, Dialog, DropdownMenu,
Tabs, Tooltip, Command, ThemeToggle, Toaster, cn), `ThemeContext` com persistência `@GED:theme`, Vitest + RTL
configurados no frontend (18 testes) e override de lint em `src/ui/**/*.tsx`. CI verde.

**Fase 3 — em andamento na branch `feat/fase-3-document-control`.**
Etapa 3.1 concluída: schema com enums `DocumentFormat`, `InformationState`, `SuitabilityCode`, models
`DocumentType`/`DocumentTypeField` e campos ISO 19650/upload/check-out em `Revision`; migration
`20261215220731_fase3_document_control` validada em banco vazio; policies RLS para `DocumentType` e
`DocumentTypeField` em `20261216090000_fase3_rls_document_types`; `DocumentType` incluído no isolamento
automático do Prisma.

Etapa 3.2 concluída: API `/document-types?contractId=X` (listar, detalhar, criar, atualizar, remover)
com validação Zod de `numberingPattern` (`{DISC}`, `{PROJ}`, `{TIPO}` e exatamente um `{SEQ}`/`{SEQ:0Nd}`),
campos dinâmicos (`DocumentTypeField`), código único por contrato e papéis de escrita
`GESTOR`/`COORDENADOR`/`DOC_CONTROL`; testes unitários e de integração incluindo negativos de tenant.

Etapa 3.3 concluída: upload de documento/revisão aceita campos ISO 19650 (`informationState`,
`suitabilityCode`, `classification`), formato físico (`format`), upload avançado (`pageCount`,
`thumbnailUrl`, `originalFileName`, `convertedFrom`) e `metadata` dinâmico validado contra os campos
do `DocumentType`; numeração automática pelo `numberingPattern` com sequência por tipo+contexto;
check-out/check-in de revisão (`/documents/:id/revisions/:revId/checkout|checkin`) com lock
exclusivo, RBAC interno, bloqueio de edição por terceiros e auditoria; `Document.documentTypeId`
(migration `20261216100000_fase3_document_type_link`, ON DELETE RESTRICT → `409 DOCUMENT_TYPE_IN_USE`).
Suíte backend: 21 arquivos / 147 testes verdes.

Etapa 3.4 **CONCLUÍDA** (RLS Runtime Enablement): `RlsPool` aplica contexto tenant no checkout via
`set_config(..., false)` lendo ALS + reset no release (erro no reset → conexão destruída);
`withRlsContext` (`SET LOCAL`) para workers; `adminPrisma` (`ADMIN_DATABASE_URL`/BYPASSRLS) apenas
para bootstrap estreito; autorização/dados sempre via `prisma` sob RLS; `PrismaPg` com
`disposeExternalPool: true`; middlewares de escopo resolvem escopo via `adminBootstrap` + `runWithTenant`;
script `rls:setup-role` idempotente para role `bramen_app` (NOBYPASSRLS); **bug crítico ALS corrigido**:
`runWithTenant` reescrito para adotar `PrismaPromise` dentro do contexto ALS (hooks lazy do Prisma);
teste de integração `rls_runtime.test.ts` com swap REAL de role NOBYPASSRLS (46 testes HTTP positivos/
negativos + RLS fail-closed direto no Prisma); testes unitários de cobertura `auth-middleware-errors.test.ts`
(31 testes, branches de erro); suíte completa 23 arquivos / 224 testes + 1 skipped, verde; coverage ≥80%
nos arquivos alterados.

Etapa 3.5 concluída: UI de tipos de documento (`/document-types`) com CRUD, editor de `numberingPattern`
com preview em tempo real, campos dinâmicos de metadados (`string`/`number`/`boolean`/`enum`/`date`) e
`metadataSchema` JSON validado; `UploadForm` integrado ao tipo de documento (numeração automática +
metadados dinâmicos); `ContractRole` do frontend alinhado ao backend (`DOC_CONTROL`); testes Vitest + RTL
em `tests/documentTypes/*` e `tests/documents/UploadForm.documentTypes.test.tsx`; lint/build verdes.

Etapa 3.6 concluída: viewer nativo de PDF com PDF.js (paginação, zoom, carregamento lazy e worker Vite),
viewer DXF com `dxf-parser` + three.js (pan/zoom/recentralizar, camadas, textos e fallback de erro/download),
markup/redlining sobre PDF (retângulo/caneta/texto em coordenadas normalizadas, persistência local por
revisão, desfazer/limpar), comparação de revisões (diff textual com contagem de palavras + comparação
visual lado a lado/sobreposição de PDFs com fallback de extração PDF.js para OCR pendente), MDR 2.0 no
browser (exportação `.xlsx` com colunas configuráveis + metadados dinâmicos e importação com mapeamento
editável, preview validado e criação em lote de documentos casca; `xlsx` vulnerável substituído por
`write-excel-file`/`read-excel-file`) e busca full-text PT-BR com destaque tolerante a acentos/caixa;
testes unitários e RTL de libs, viewer, comparação, MDR e lista; `tsc -b`, lint (0 erros), build e suíte
frontend (24 arquivos / 137 testes) verdes; cobertura dos arquivos 3.6: 91,06% statements e 94,28% linhas.

**Status da Fase 3:** implementação concluída na branch `feat/fase-3-document-control`
(etapas 3.1–3.6) e **mergeada na `main` em 2026-12-20** (`c09248d`).

**Fase 4 — em andamento na branch `feat/fase-4-workflow-grd`.**
Etapa 4.1 concluída: templates de workflow configuráveis por contrato/tipo (`WorkflowTemplate` +
`WorkflowTemplateStage`, migration `20261220120000_fase4_workflow_templates` com RLS); API
`/workflow-templates?contractId=X` (CRUD com RBAC e isolamento de tenant); estágios validados na ordem
canônica com papel exigido, SLA (horas), modo paralelo e estágio opcional; upload/correção interna
herdam `templateStageId`/`requiredRole`/`dueAt`; máquina de estados pula opcionais, respeita o papel do
template e a GRD só cria carimbo `CLIENTE` quando o estágio é obrigatório; gatekeeper `CLIENTE` valida
`ClientMembership`; suíte backend 25 arquivos / 240 testes verdes; cobertura 4.1: 90,6% statements e
93,64% linhas.

Etapa 4.2 concluída: tela de revisão com checklist por estágio (`WorkflowTemplateStage.checklist` e
`ApprovalWorkflow.checklist`), comentários consolidados por revisão, download do PDF comentado e
assinatura eletrônica do parecer (`signatureHash` SHA-256 canônico + `signerIp` + revisor + timestamp
em `ApprovalWorkflow`, migration `20261220130000_fase4_review_signature`); backend valida o checklist
na decisão (itens desconhecidos/malformados → 400; aprovação limpa exige todos os itens marcados;
ressalvas/reprovação preservam o estado enviado), grava o hash da assinatura na auditoria e mantém o
fluxo legado sem template; `GET /approvals` expõe checklist, prazo SLA e papel exigido; frontend
(`ApprovalDashboard`, `DocumentDetail`, `ReviewChecklist`, `SignatureStamp`, `lib/review.ts`) permite
marcar o checklist, exibe prazo/atraso, consolida comentários/anexos e mostra hash + revisor + IP +
timestamp; testes unitários e de integração (incluindo cross-tenant) verdes; suíte backend 27 arquivos
/ 252 testes e frontend 25 arquivos / 148 testes; cobertura 4.2: 100% linhas nos helpers
`approvalChecklist`/`approvalSignature` e em `review.ts`/`ReviewChecklist`.

Etapa 4.3 concluída (GRD 2.0, DEC-028): múltiplos destinatários internos/externos e substituição de
revisões/GRD (`TransmittalRecipient`, `TransmittalDistributionLog`, snapshot imutável em
`TransmittalItem` + `snapshotHash`, migration `20261220140000_fase4_grd_v2` com RLS herdada do
`Transmittal`); acknowledgment público por link de uso único sem login (`/public/transmittals/ack/:token`,
token persistido só como SHA-256, TTL padrão 30 dias, preview/confirmação/replay/expiração/revogação e
log de distribuição); worker Python `transmittal_worker.py` gera capa PDF (reportlab) + ZIP determinístico
com manifest e notifica o webhook de conclusão; fila SQS opcional (`AWS_SQS_TRANSMITTAL_QUEUE_URL`);
frontend com editor de destinatários, links de acknowledgment, detalhe com snapshot/log e página pública
`/grd/confirmar/:token`; testes backend 29 arquivos / 263 testes, frontend 26 arquivos / 161 testes e
worker 9 testes verdes; cobertura 4.3 backend: 88,52% statements e 88,73% linhas.

Etapa 4.4 concluída (Portal do cliente, notificações e webhooks, DEC-029): caixa de entrada do portal
(`GET /portal/inbox`) com pendências `CLIENT_APPROVAL` e `GRD_ACKNOWLEDGMENT`, revisão de documento
sanitizada (`GET /portal/documents/:documentId`), decisão do cliente com RBAC `CLIENT_ADMIN`/
`CLIENT_REVIEWER` e somente leitura para `CLIENT_VIEWER` (`POST /portal/approvals/:id/action`), ciência
de GRD pelo portal (`POST /portal/inbox/grd/:recipientId/acknowledge` com validação de vínculo/e-mail,
expiração/revogação, log, auditoria, webhook e SSE); e-mail transacional via outbox (`EmailOutbox` com
retry exponencial e DLQ lógica, provedores SES/Resend/Noop e templates escapados) integrado a convites,
emissão de GRD e decisões; SSE autenticado (`GET /portal/events`, `SseHub` por contratos do cliente,
heartbeat e reconexão no frontend); webhooks de saída (`OutboundWebhook`/`WebhookDelivery`, HMAC-SHA256
com timestamp + nonce, anti-replay, bloqueio SSRF, retry/backoff/DLQ e retry manual) e jobs internos
protegidos por segredo; migration `20261221120000_fase4_portal_notifications_webhooks` (DDL + RLS);
frontend com `PortalInbox`, `PortalHome` em tempo real e `PortalDocumentPage` (`/portal/documentos/:id`);
testes backend 37 arquivos / 316 testes, frontend 27 arquivos / 174 testes e worker 9 testes verdes;
cobertura 4.4 backend ≥ 80% statements em todos os arquivos novos/alterados (novos: 100% `sseHub` e
`emailTemplates`, 95,9% `webhook.controller`, 93,8% `webhookSignature`, 91,3% `mailProvider`, 91,0%
`webhook.service`, 86,3% `webhookUrl`; portal: 97,5% `portal.controller` e 93,1% `portal.service`).

**Status da Fase 4:** implementação concluída na branch `feat/fase-4-workflow-grd`
(etapas 4.1–4.4) e **mergeada na `main` em 2026-12-21** (`d1f26ee`).

**Fase 5 — concluída e mergeada na `main` em 2026-12-22 (`7485e6c`)** (O4 respondida: gateway
agnóstico + Gemini com fallback OpenAI; DEC-030).

**Fase 6 — em andamento na branch `feat/fase-6-white-label-colaboracao-mobilidade`.** Etapas 6.1,
6.2 e 6.3 concluídas: branding white-label por organização + remetente de e-mail na outbox (DEC-034),
PWA instalável + QR de verificação de revisão vigente com rota pública sem vazamento de dados
internos (DEC-035) e onboarding wizard com progresso derivado de dados reais e dispensa auditada
(DEC-036). Próxima etapa: 6.4 colaboração em tempo real.
Etapa 5.1 concluída: gateway de IA agnóstico (`src/lib/ai/*`: interface `AiProvider`, Gemini padrão,
OpenAI fallback, Noop na ausência de chave), feature flag efetiva por contrato/organização
(`contract.aiEnabled ?? organization.aiEnabled`), orçamento mensal em cascata
(contrato → organização → `AI_MONTHLY_BUDGET_USD_CENTS`, padrão 5000 centavos) com bloqueio antes de
chamar o provedor, log de custo por chamada (`AiUsageLog` com tokens, `costUsd Decimal(12,6)`,
latência, `requestId`, status `SUCCESS`/`ERROR`/`BLOCKED` e RLS + extensão Prisma) e preços
configuráveis por env; API `GET /contracts/:contractId/ai/status`,
`PATCH /contracts/:contractId/ai/settings`, `GET /contracts/:contractId/ai/usage` e
`GET/PATCH /organizations/:organizationId/ai-settings` com RBAC e isolamento cross-tenant;
degradação explícita sem chave (`503 AI_NOT_CONFIGURED`), erro de provedor (`502 AI_PROVIDER_ERROR`),
teto excedido (`429 AI_BUDGET_EXCEEDED`) e flag desligada (`403 AI_FEATURE_DISABLED`); migration
`20261221150000_fase5_ai_gateway` + `prisma/rls/fase5_ai_gateway_rls.sql`; testes backend 40 arquivos
/ 332 testes verdes; cobertura 5.1 ≥ 80% statements/lines nos arquivos novos.

Etapa 5.2 concluída (Extração de carimbo/legenda com revisão humana, DEC-031): enum
`AiExtractionStatus` e model `AiExtractionSuggestion` (tenant-scoped com RLS `tenant_isolation`,
`fields`/`appliedFields` JSON, `usageLogId`, revisor/data/observação), migration
`20261222120000_fase5_ai_extraction` + `prisma/rls/fase5_ai_extraction_rls.sql`; catálogo canônico de
9 campos (`codigoDocumento`, `titulo`, `disciplina`, `projectNumber`, `revisao`, `emissor`,
`dataEmissao`, `escala`, `folha`) com prompt/JSON Schema, parser tolerante, normalização de datas e
merge em `Document.metadata.carimbo` (`src/lib/ai/extraction.ts`); `AiExtractionService` chama o
gateway (`feature: 'stamp.extract'`), persiste proposta `PENDING` sem alterar o documento e aplica
somente no aceite humano transacional (casando `ContractDiscipline` por código/nome, bloqueando
conflito de `codigoDocumento` com `409 AI_EXTRACTION_CODE_CONFLICT` e registrando auditoria
`AI_EXTRACTION_CREATED`/`ACCEPTED`/`REJECTED`); API `POST/GET /contracts/:contractId/ai/extractions`,
`GET /:extractionId`, `POST /:extractionId/accept|reject` (escrita para `GESTOR`/`COORDENADOR`/
`ENGENHEIRO`/`DOC_CONTROL`, leitura para membros; `422 AI_EXTRACTION_NO_TEXT`, `502
AI_EXTRACTION_INVALID_RESPONSE`/`AI_PROVIDER_ERROR`, `409 AI_EXTRACTION_ALREADY_REVIEWED`); env
`AI_EXTRACTION_MAX_CHARS`; testes backend 43 arquivos / 347 testes verdes; cobertura 5.2: 97,6%
statements e 99,3% linhas nos arquivos novos.

Etapa 5.3 concluída (`pgvector`, busca semântica e assistente RAG com citações, DEC-032): extensão
`vector` e model `DocumentChunk` (`embedding vector(768)`, unique `(revisionId, chunkIndex)`,
tenant-scoped com RLS `tenant_isolation` + extensão Prisma), migration
`20261222150000_fase5_ai_semantic` + `prisma/rls/fase5_ai_semantic_rls.sql`; gateway ganha
`AiProvider.embed`/`AiService.embed` (Gemini `text-embedding-004`, OpenAI `text-embedding-3-small`
com `dimensions: 768`, Noop sem chave) herdando flag, orçamento e log de custo; chunking determinístico
com sobreposição (`AI_CHUNK_MAX_CHARS`, `AI_CHUNK_OVERLAP_CHARS`, `AI_MAX_CHUNKS_PER_REVISION`,
`AI_EMBEDDING_BATCH_SIZE`) em `src/lib/ai/semantic.ts`; `AiSemanticService` indexa revisões com texto
OCR substituindo chunks atomicamente (`AI_SEMANTIC_INDEXED`), busca por similaridade com `<=>` em SQL
parametrizado e filtros de contrato/documento/revisão/similaridade, e responde RAG com citações
validadas contra as fontes do contrato atual (`AI_RAG_ANSWERED`; sem fontes não chama o modelo; JSON
inválido → `502 AI_RAG_INVALID_RESPONSE`); API `POST /contracts/:contractId/ai/indexing` (papéis
internos), `POST /contracts/:contractId/ai/search` e `POST /contracts/:contractId/ai/ask` (membros);
testes unitários `aiSemantic.test.ts`/`aiSemanticController.test.ts` + `aiGateway.test.ts` estendido e
integração `ai_semantic.test.ts` (pgvector real, RBAC, filtros, cross-tenant, degradação sem chave,
orçamento e erro de provedor); suíte backend 46 arquivos / 366 testes verdes; cobertura 5.3: 96,8%
statements e 98,6% linhas nos arquivos novos/alterados.

Etapa 5.4 concluída (MDR inteligente, resumo de diferenças, pré-flight de GRD, consolidação de
comentários e copilot do portfólio, DEC-033): lib pura `src/lib/ai/insights.ts` (diff determinístico
com LCS/fallback e limites `AI_DIFF_MAX_LINES`/`AI_DIFF_MAX_CHARS`, snapshot/estatísticas do MDR
com `AI_MDR_MAX_DOCUMENTS`, checks determinísticos do gatekeeper de GRD, prompts/JSON Schemas e
parsers que descartam alucinações, catálogo fechado de intents do copilot com Zod strict e resposta
determinística); `AiInsightsService` com `analyzeMdr` (`mdr.analyze`, issues fora do snapshot
descartadas, `422 AI_MDR_NO_DOCUMENTS`), `summarizeRevisionDiff` (`diff.summary`, revisões do mesmo
documento com OCR, `404 AI_DIFF_REVISION_NOT_FOUND`/`422 AI_DIFF_DIFFERENT_DOCUMENT`/`AI_DIFF_NO_TEXT`),
`preflightGrd` (`grd.preflight`, `ready = errorCount === 0` sempre no servidor, checks espelhando o
gatekeeper real, `PENDING_APPROVAL` como aviso), `consolidateComments` (`comments.consolidate`,
citações de `approvalId` inválidas descartadas, `404 AI_COMMENTS_REVISION_NOT_FOUND`/`422
AI_COMMENTS_NO_COMMENTS`) e `copilot` (`copilot.classify`, dados restritos aos contratos com
`ContractMembership` do usuário na organização do contrato da rota, `403 AI_COPILOT_FORBIDDEN`,
`422 AI_COPILOT_UNSUPPORTED_QUERY`/`AI_COPILOT_INVALID_QUERY`); API `POST /contracts/:contractId/ai/
mdr/analysis`, `/revisions/diff-summary`, `/grds/preflight`, `/revisions/comments/consolidate`
(papéis internos) e `/copilot/query` (membros), com auditoria `AI_MDR_ANALYZED`,
`AI_DIFF_SUMMARIZED`, `AI_GRD_PREFLIGHT`, `AI_COMMENTS_CONSOLIDATED` e `AI_COPILOT_QUERIED`;
nenhuma tabela/migration nova; testes unitários `aiInsights.test.ts`/`aiInsightsController.test.ts`
e integração `ai_insights.test.ts` (servidor Gemini local real, RBAC, cross-tenant em todas as
rotas, catálogo fechado, respostas inválidas, degradação sem chave e orçamento); suíte backend 49
arquivos / 391 testes verdes; cobertura 5.4: 97,6% statements e 98,9% linhas nos arquivos
novos/alterados.

**Gate da Fase 5:** evals e metas de acurácia documentadas em `docs/bramen/EVALS-IA.md`; teste de
não-vazamento cross-tenant em todas as rotas de IA; degradação sem chave (`503 AI_NOT_CONFIGURED` +
log `BLOCKED`); branch com etapas 5.1–5.4 pushadas.

## 4. Como retomar o contexto em uma nova sessão

1. Leia `AGENTS.md` e este roadmap.
2. Leia `05-DECISOES.md` para saber o que já foi decidido.
3. Leia `03-ARQUITETURA-TENANT.md` antes de tocar em tenancy.
4. Rode `git status`, `git log --oneline -10` e verifique a fase/etapa atual na seção 3.
5. Rode os gates locais: `npm test`, `npx tsc --noEmit`, `cd ged-frontend && npm run lint && npm run build`.

## 5. Backlog (não fazer agora)

BIM/IFC federado, clash detection, BCF completo, assinatura ICP-Brasil, marketplace/plugins, app nativo
offline, integração ERP/SAP, multi-região, digital twin, SSO corporativo.
