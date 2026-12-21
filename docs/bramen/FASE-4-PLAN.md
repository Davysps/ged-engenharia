# Fase 4 — Workflow configurável, GRD 2.0, assinatura e notificações

> Plano vivo da Fase 4 (branch `feat/fase-4-workflow-grd`, mergeada na `main` em 2026-12-21 em
> `d1f26ee`). Decisões: `05-DECISOES.md` (DEC-026 a DEC-029). Roadmap: `04-ROADMAP.md`.

## 1. Escopo (roadmap)
- Workflow templates por contrato/tipo (papel, estágio, SLA, paralelo, opcional), mantendo o padrão
  de 3 estágios.
- Tela de revisão com comentários consolidados, checklist, PDF comentado e assinatura eletrônica
  (hash + usuário + IP + timestamp).
- GRD 2.0: múltiplos destinatários, propósito, acknowledgment por link sem login, snapshot imutável,
  capa PDF, ZIP, log de distribuição e substituídos.
- Portal do cliente (caixa de entrada, revisão, ciência), e-mail transacional, SSE e webhooks com HMAC.

**Gate da fase:** documento → verificação → aprovação → GRD → acknowledgment → aprovação do cliente → R1.

## 2. Etapas

### Etapa 4.1 — Workflow Templates (concluída em 2026-12-20)
- Schema: `WorkflowTemplate`, `WorkflowTemplateStage`, enum `WorkflowStageMode`
  (`SEQUENCIAL`/`PARALELO`); `ApprovalWorkflow` ganhou `dueAt`, `requiredRole`, `templateStageId`.
- Migration `20261220120000_fase4_workflow_templates` (DDL + RLS).
- API `/workflow-templates?contractId=X` (CRUD; leitura para membros do contrato; escrita
  `GESTOR`/`COORDENADOR`/`DOC_CONTROL`; nome único por contrato → `409 WORKFLOW_TEMPLATE_NAME_ALREADY_EXISTS`).
- Resolução: default do tipo → default do contrato → padrão embutido de 3 estágios.
- Integração no upload, nova revisão e correção interna (`document.controller.ts`), máquina de estados
  (`approval.controller.ts`) e GRD (`transmittal.controller.ts`).
- Testes: `tests/unit/workflowTemplate.test.ts`, `tests/integration/workflow_templates.test.ts`.

### Etapa 4.2 — Tela de revisão, checklist e assinatura eletrônica (concluída em 2026-12-20)
- Schema: `WorkflowTemplateStage.checklist` (`Json?`), `ApprovalWorkflow.checklist` (`Json?`),
  `signatureHash` (`String?`) e `signerIp` (`String?`).
- Migration `20261220130000_fase4_review_signature` (apenas colunas; RLS existente cobre as tabelas).
- Backend:
  - `GET /approvals` expõe `checklist`, `dueAt`, `requiredRole`.
  - `POST /approvals/:id/action` aceita `checklist` (JSON estruturado ou string JSON em multipart),
    valida contra o checklist canônico do carimbo, rejeita itens desconhecidos/malformados (`400`),
    exige todos os itens marcados em `APROVADO` limpo e preserva estado enviado em
    `APROVADO_COM_COMENTARIOS`/`REPROVADO`.
  - Assinatura: `computeApprovalSignature` (SHA-256 canônico com contrato, carimbo, revisão,
    `fileHash`, estágio, status, revisor, `reviewedAt` ISO, IP, comentários e checklist) gravada em
    `ApprovalWorkflow.signatureHash`/`signerIp` e replicada em `AuditLog.details`.
  - Helpers: `src/lib/approvalChecklist.ts`, `src/lib/approvalSignature.ts`.
- Frontend:
  - `ApprovalDashboard`: checkbox de checklist no painel de decisão, prazo SLA/atraso, aprovação limpa
    com checklist bloqueada até marcar todos os itens.
  - `DocumentDetail`: histórico com checklist (edição na pendência), bloco de assinatura
    (`SignatureStamp`), painel de comentários consolidados da revisão e download do PDF comentado.
  - Libs/componentes novos: `lib/review.ts`, `ReviewChecklist.tsx`, `SignatureStamp.tsx`.
- Testes: `tests/unit/approvalReview.test.ts`, `tests/integration/approval_review_signature.test.ts`
  (inclui cross-tenant, papel exigido, checklist inválido/incompleto e fluxo legado sem template) e
  `ged-frontend/tests/documents/review.test.tsx`.

### Etapa 4.3 — GRD 2.0 (concluída em 2026-12-20)
- Schema: enums `TransmittalRecipientType` (`INTERNO`/`EXTERNO`) e `TransmittalRecipientStatus`
  (`PENDENTE`/`CONFIRMADO`/`EXPIRADO`/`REVOGADO`); models `TransmittalRecipient` e
  `TransmittalDistributionLog`; campos em `Transmittal` (`snapshotHash`, `acknowledgmentDueAt`,
  `supersedesTransmittalId` self-relation) e snapshot imutável em `TransmittalItem`
  (`codigoDocumento`, `titulo`, `disciplina`, `versionLabel`, `filePath`, `fileHash`, `format`,
  `informationState`, `suitabilityCode`, `originalFileName`, `pageCount`, `snapshotAt`,
  `supersededRevisionId`).
- Migration `20261220140000_fase4_grd_v2` (DDL + RLS `tenant_isolation` herdada do `Transmittal`
  pai para as duas tabelas novas).
- Backend:
  - `POST /contracts/:contractId/transmittals`: múltiplos destinatários (`destinatarios`),
    `supersededRevisions`, `supersedesTransmittalId`, `acknowledgmentDueAt` (TTL padrão de 30 dias,
    `GRD_ACK_TTL_DAYS` 1..365), snapshot canônico + `snapshotHash` SHA-256, logs `CREATED`/`SUPERSEDED`,
    auditoria `EMIT_GRD` e enfileiramento opcional na fila SQS `AWS_SQS_TRANSMITTAL_QUEUE_URL`
    (payload com snapshot e destinatários). Compatibilidade legada com `destinatario` preservada.
  - `GET /contracts/:contractId/transmittals` e `GET .../transmittals/:transmittalId`: listagem com
    resumo de destinatários e detalhe com snapshot, destinatários, substituições e log de distribuição.
  - `GET /contracts/:contractId/transmittals/approved-revisions`: revisão mais recente aprovada por
    documento (ordenação determinística) com `previousRevisions` para seleção de substituídos.
  - Rotas públicas sem login `GET/POST /public/transmittals/ack/:token` (token opaco de uso único,
    persistido apenas como SHA-256; preview 404/410, registro único de `VIEWED`, expiração marca
    `EXPIRADO` + log `EXPIRED`, confirmação grava nome/observação/IP e log `ACKNOWLEDGED`; replay
    devolve 409 com o acknowledgment original).
  - `PATCH /webhooks/transmittals/:transmittalId/complete`: webhook do worker com logs
    `WORKER_COMPLETED`/`WORKER_FAILED`.
  - Helpers: `src/lib/transmittalSnapshot.ts`, `resolveTransmittalRecipientScope` em
    `src/lib/db/adminBootstrap.ts` e `sendToTransmittalQueue` em `src/services/sqs.service.ts`.
- Worker: `ged-worker-python/transmittal_worker.py` gera capa PDF (reportlab) e pacote ZIP
  determinístico (capa + PDFs + `manifest.json`), publica em S3 (`grd/{contractId}/{codigo}/...`) e
  notifica o webhook; consome SQS quando configurado.
- Frontend:
  - `EmitirGrdModal` e `TransmittalDashboard`: múltiplos destinatários (`RecipientEditor`), seleção de
    revisões substituídas, GRD substituída, prazo de acknowledgment, painel de links de acknowledgment
    de uso único (`AcknowledgmentLinksPanel`) e detalhe/histórico com snapshot, destinatários, log de
    distribuição e indicadores de substituição (`GrdDetailPanel`, `lib/grd.ts`).
  - Página pública `/grd/confirmar/:token` (`AcknowledgmentPage`) com preview da GRD, confirmação por
    nome/observação e estados de erro/sucesso.
- Testes: `tests/unit/transmittalSnapshot.test.ts` (6), `tests/integration/grd_v2.test.ts` (5:
  emissão/snapshot/substituição/auditoria, webhook, acknowledgment público/replay/expiração/revogação,
  isolamento/RBAC e validações), RLS (`rls_policies`/`rls_runtime` cobrindo as tabelas novas),
  `ged-worker-python/tests/test_transmittal_worker.py` (9) e
  `ged-frontend/tests/transmittals/grd.test.tsx` (13). Suíte backend 29 arquivos / 263 testes e
  frontend 26 arquivos / 161 testes verdes; cobertura 4.3 backend: 88,52% statements e 88,73% linhas.

### Etapa 4.4 — Portal do cliente, notificações e webhooks (concluída em 2026-12-21)
- Schema: enums `EmailOutboxStatus` (`PENDENTE`/`ENVIANDO`/`ENVIADO`/`FALHA`) e
  `WebhookDeliveryStatus` (`PENDENTE`/`ENTREGUE`/`FALHA`/`DESCARTADO`); models `EmailOutbox`,
  `OutboundWebhook` e `WebhookDelivery`; migration `20261221120000_fase4_portal_notifications_webhooks`
  (DDL + RLS; `OutboundWebhook`/`WebhookDelivery` também no isolamento automático da extensão Prisma).
- Portal do cliente (backend):
  - `GET /portal/inbox`: caixa de entrada com pendências `CLIENT_APPROVAL` (somente carimbos
    `CLIENTE`/`PENDENTE`) e `GRD_ACKNOWLEDGMENT` (destinatário com e-mail do ator), resumo
    `{ pendingApprovals, pendingGrdAcknowledgments }` e flags `canDecide`/`canAcknowledge`
    (`false` para `CLIENT_VIEWER`). Nunca expõe carimbos `VERIFICACAO`/`APROVACAO`.
  - `GET /portal/documents/:documentId`: revisão no portal via `DocumentService.findDocumentById`
    com `{ isClient: true }` (sanitização de carimbos internos) e `clientRole`; documento sem carimbo
    `CLIENTE` ou de outro cliente retorna `404`.
  - `POST /portal/approvals/:id/action`: RBAC `CLIENT_ADMIN`/`CLIENT_REVIEWER` (viewer recebe
    `403 CLIENT_VIEWER_READ_ONLY`), exige carimbo `CLIENTE` pendente (`403 PORTAL_ONLY_CLIENT_STAGE`,
    `409 APPROVAL_ALREADY_PROCESSED`) e delega à máquina de estados canônica de aprovações
    (`approval.controller.ts`), incluindo assinatura eletrônica e checklist.
  - `POST /portal/inbox/grd/:recipientId/acknowledge`: ciência de GRD pelo portal validando
    `ClientMembership` + papel de decisão + e-mail do destinatário (`403 ACK_RECIPIENT_MISMATCH`),
    idempotência (`409 ACK_ALREADY_CONFIRMED`), revogação/exposição (`410 ACK_LINK_REVOKED`/
    `ACK_LINK_EXPIRED` com log `EXPIRED`), log `ACKNOWLEDGED`, auditoria `ACKNOWLEDGE_GRD`, webhook
    `grd.acknowledged` e SSE.
  - `GET /portal/events`: stream SSE autenticado por Bearer; `SseHub` em memória assina a conexão
    com os `contractIds` do ator (calculados a partir de `ClientMembership`), entrega `ready` +
    heartbeats (`SSE_HEARTBEAT_MS`, padrão 25000 ms) e nunca vaza eventos de outro contrato.
- E-mail transacional via outbox:
  - `EmailOutboxService.enqueue`/`enqueueSafe` gravam `EmailOutbox` no contexto de tenant;
    `processPending` usa `adminPrisma`, claim atômico `PENDENTE → ENVIANDO`, backoff exponencial
    (`EMAIL_OUTBOX_RETRY_BASE_MS`) e DLQ lógica `FALHA` após `EMAIL_OUTBOX_MAX_ATTEMPTS`.
  - `MailProvider`: AWS SES (padrão), `ResendMailProvider` como fallback pela mesma interface
    (`RESEND_API_KEY`, `RESEND_FROM_ADDRESS`/`SES_FROM_ADDRESS`, `RESEND_API_URL`) e `NoopMailProvider`
    para dev/testes; nenhum e-mail real é enviado em testes.
  - Templates com escape HTML (`src/lib/mail/emailTemplates.ts`): convite (`buildInvitationEmail`,
    `invitation.service.ts` migrado para outbox), acknowledgment de GRD e pendência de análise do
    cliente (enfileirados na emissão da GRD) e decisão do cliente (`client_decision`, enfileirado
    para o solicitante interno ao decidir).
- Webhooks de saída:
  - CRUD `GET/POST/PATCH/DELETE /contracts/:contractId/webhooks` e
    `POST .../webhooks/:webhookId/rotate-secret` (escrita `GESTOR`/`COORDENADOR`; segredo devolvido
    apenas na criação/rotação; eventos `grd.emitted`, `grd.acknowledged`, `approval.decided` e
    wildcard `*`); `GET .../webhooks/:webhookId/deliveries` e
    `POST .../webhooks/deliveries/:deliveryId/retry`.
  - Assinatura `sha256=<hex>` = HMAC-SHA256 sobre `${timestamp}.${nonce}.${body}` com headers
    `x-bramen-event`, `x-bramen-delivery`, `x-bramen-timestamp`, `x-bramen-nonce` e
    `x-bramen-signature`; `WebhookReplayGuard` rejeita nonce reutilizado; validação de URL bloqueia
    redes privadas em produção (exceto `WEBHOOK_ALLOW_PRIVATE_NETWORKS=true`).
  - Entrega com timeout (`WEBHOOK_TIMEOUT_MS`), retry com backoff exponencial
    (`WEBHOOK_RETRY_BASE_MS`), DLQ lógica `DESCARTADO` após `WEBHOOK_MAX_ATTEMPTS`; dispatch inline
    desligado em `NODE_ENV=test` (processamento determinístico via `processPendingDeliveries`).
  - Jobs internos `POST /internal/email-outbox/process` e `POST /internal/webhooks/process`
    protegidos por `x-internal-secret` (`GED_INTERNAL_SECRET`).
  - Helpers: `src/lib/webhookSignature.ts`, `src/lib/webhookUrl.ts`, `src/lib/mail/emailTemplates.ts`.
- Frontend:
  - `portal.service.ts`: tipos de inbox/documento, decisão via `FormData` (checklist + PDF comentado
    opcional), ciência de GRD, parser incremental de SSE (`createSseParser`) e stream autenticado via
    `fetch` com header `Authorization` (EventSource nativo não envia headers customizados).
  - `usePortalEvents`: conexão SSE com reconexão exponencial (até 30 s) e indicador de tempo real.
  - `PortalInbox`: caixa de entrada com pendências de análise/GRD, formulário de parecer
    (aprovar/aprovar com comentários/reprovar, checklist e anexo PDF), confirmação de ciência e
    modo somente leitura para `CLIENT_VIEWER`.
  - `PortalHome`: integra caixa de entrada, indicador SSE e links para revisão no portal;
    `PortalDocumentPage` (`/portal/documentos/:documentId`): revisões e pareceres do cliente sem
    carimbos internos, com download do arquivo/PDF comentado.
- Testes: unitários `sseHub.test.ts`, `webhookSignature.test.ts`, `emailTemplates.test.ts`,
  `webhookController.test.ts`, `portalController.test.ts`, `emailOutbox.test.ts` e
  `mailProvider.test.ts` (Resend); integração `portal_notifications.test.ts` (11 testes: inbox,
  RBAC viewer, isolamento cross-tenant, sanitização de carimbos, decisão cliente + outbox, emissão
  GRD + e-mails, ciência, SSE real via servidor HTTP, negações e caminhos de erro) e
  `webhooks_outbox.test.ts` (6 testes: CRUD RBAC/isolamento/segredo/URL, entrega HMAC + anti-replay
  + tamper, retry/backoff/DLQ/retry manual/inativo, outbox retry/DLQ/erro de provider, rotas
  internas com segredo e falha 500); RLS (`rls_policies`/`rls_runtime`) cobrindo as tabelas novas;
  frontend `ged-frontend/tests/portal/portal.test.tsx` (13 testes: SSE parser/stream, hook de
  eventos, inbox/ações/viewer, revisão do documento). Suíte backend 37 arquivos / 316 testes,
  frontend 27 arquivos / 174 testes e worker 9 testes verdes; cobertura 4.4 backend (statements):
  `sseHub` 100%, `portal.controller` 97,5%, `portal.service` 93,1%, `internal.routes` 100%,
  `webhook.controller` 95,9%, `webhook.service` 91,0%, `emailOutbox.service` 100%,
  `emailTemplates` 100%, `mailProvider` 91,3%, `webhookSignature` 93,8%, `webhookUrl` 86,3% e
  `approval.controller` 90,9%.

## 3. Gates locais
```powershell
# Backend (raiz)
npx prisma validate
npx tsc --noEmit
npx vitest run

# Frontend
cd ged-frontend
npx tsc -b
npm run lint
npm run build
npm run test
```

## 4. Pendências / riscos
- `prisma migrate dev` falha no Neon (shadow DB sem `app_current_contract_id()`); fluxo local:
  `npx prisma db push` + `npx prisma db execute --file` do trecho RLS; migration versionada manualmente.
  CI aplica migrations em banco vazio e valida replay.
- O3 (DWG/ODA) segue aberto: viewer DXF nativo entregue (DEC-025); conversão DWG no worker fora do
  escopo atual.
- Merge da Fase 4 na `main` realizado em 2026-12-21 (`d1f26ee`) após gate da fase e aprovação explícita.
