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

### Etapa 4.3 — GRD 2.0 (pendente)
- Múltiplos destinatários (internos/externos) por GRD.
- Propósito da emissão (`PARA_APROVACAO`, `PARA_CONHECIMENTO`, etc.) e substituídos.
- Snapshot imutável da revisão/documento no momento da emissão.
- Acknowledgment por link sem login (token com expiração) e log de distribuição.
- Worker: capa PDF + ZIP com snapshot; webhook de conclusão.
- Testes: integração de emissão/snapshot/acknowledgment + negativos de tenant/replay.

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
