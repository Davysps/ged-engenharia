# Fase 4 — Workflow configurável, GRD 2.0, assinatura e notificações

> Plano vivo da Fase 4 (branch `feat/fase-4-workflow-grd`). Decisões: `05-DECISOES.md`
> (DEC-026 e DEC-027). Roadmap: `04-ROADMAP.md`.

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

### Etapa 4.4 — Portal do cliente, notificações e webhooks (pendente)
- Caixa de entrada do cliente, revisão e ciência (aprovação/reprovação) no portal.
- E-mail transacional (provedor conforme DEC-015, fallback Resend) via fila.
- SSE para atualizações de pendências/GRD.
- Webhooks de saída com HMAC-SHA256, timestamp + nonce, retry e DLQ.
- Testes: SSE, assinatura/anti-replay de webhooks, RBAC do portal e vazamento zero de carimbos internos.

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
- Merge da Fase 4 na `main` apenas após gate da fase e aprovação explícita.
