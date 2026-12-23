# Fase 6 — White-label, colaboração e mobilidade

> Plano vivo da Fase 6 (branch `feat/fase-6-white-label-colaboracao-mobilidade`). Decisões:
> `05-DECISOES.md` (DEC-034 e seguintes). Roadmap: `04-ROADMAP.md`.

## 1. Escopo (roadmap)
- Branding por organização (logo, cor, slug, remetente), portal white-label.
- PWA instalável.
- QR de verificação de revisão vigente.
- Onboarding wizard.
- Colaboração em tempo real.

**Gate da fase:** branding aplicado no login/portal/app + remetente por organização; PWA com
manifest/service worker; QR verifica revisão vigente sem vazar dados internos; onboarding wizard
funcional; colaboração em tempo real (SSE + presença + comentários) com isolamento cross-tenant;
testes verdes, typecheck/lint/build, cobertura ≥ 80% nos arquivos novos/alterados e push.

## 2. Etapas

### Etapa 6.1 — Branding por organização e remetente de e-mail (DEC-034) — **concluída**
- Backend:
  - Lib `src/lib/branding.ts`: schema/normalização de branding (`logoUrl`, `primaryColor`,
    `secondaryColor`, `portalTitle`, `senderName`, `senderEmail`, `replyTo`, `footerText`,
    `supportEmail`), defaults da marca Bramen Docs, validação estrita (URL https/http local,
    cores hex, e-mails, limites de tamanho) e serialização pública (sem campos internos).
  - `Organization.branding` (JSON já existente no schema) com merge seguro; sem migration.
  - API autenticada: `GET /organizations/:organizationId/branding` (membros) e
    `PUT /organizations/:organizationId/branding` (`ORG_ADMIN`; 403 `BRANDING_FORBIDDEN`;
    400 `BRANDING_INVALID`; auditoria `ORGANIZATION_BRANDING_UPDATED`).
  - API pública: `GET /public/branding/:slug` (organização ativa; apenas campos públicos;
    404 `BRANDING_NOT_FOUND` para slug inexistente/inativo).
  - Remetente: `MailMessage` ganha `from`/`replyTo` opcionais; `EmailOutboxService` resolve o
    remetente da organização (`senderName <senderEmail>`, `replyTo`) no processamento com fallback
    para o remetente global; SES/Resend/Noop respeitam o override.
- Frontend:
  - `branding.service.ts` + `BrandingContext`/`usePublicBranding`: aplica cor primária
    (`--brand-primary`), logo, título e rodapé em login, portal e layout interno; slug público
    resolvido por `?org=<slug>` ou subdomínio.
  - Página `/organizacao/branding` (ORG_ADMIN) com formulário, preview e estados de erro/sucesso;
    link a partir do dashboard.
- Testes: unit `branding.test.ts`, `brandingController.test.ts`; integração
  `organization_branding.test.ts` (RBAC, validação, cross-tenant, público sem vazamento, auditoria,
  remetente no outbox); frontend `tests/branding/branding.test.tsx`.

### Etapa 6.2 — PWA e QR de verificação de revisão vigente (DEC-035) — **concluída**
- PWA: `manifest.webmanifest`, ícones 192/512, service worker (`public/sw.js`) com cache do shell e
  network-first para navegação, registro em produção (`registerServiceWorker`), hook
  `useInstallPrompt` e botão "Instalar app"; metadados em `index.html`.
- QR de verificação:
  - Lib `src/lib/verification.ts`: token HMAC-SHA256 (base64url payload + assinatura, segredo
    `VERIFICATION_SECRET || JWT_SECRET`, expiração opcional `VERIFICATION_TTL_DAYS`), comparação em
    tempo constante, URL pública `APP_URL/verificar/:token`.
  - API autenticada: `GET /contracts/:contractId/documents/:documentId/verification` (membros)
    devolve token/URL da revisão vigente (ou `?revisionId=` para uma revisão específica).
  - API pública: `GET /public/verify/:token` valida assinatura/expiração e devolve apenas dados de
    verificação (documento, revisão, status, se é a vigente, contrato, branding público); nunca
    expõe texto OCR, comentários ou carimbos internos.
  - Frontend: página pública `/verificar/:token` com estados vigente/superada/não aprovada/inválida;
    painel QR no detalhe do documento (geração de QR + copiar link).
- Testes: unit `verification.test.ts`, controller; integração `revision_verification.test.ts`
  (RBAC, cross-tenant, token adulterado/expirado, revisão superada, sem vazamento); frontend.

### Etapa 6.3 — Onboarding wizard (DEC-036) — **concluída**
- Backend: lib `src/lib/onboarding.ts` com passos e cálculo de progresso; API
  `GET /organizations/:organizationId/onboarding` (membros) derivando conclusão de dados reais
  (branding, cliente, contrato, equipe, documento, aprovação/GRD) e
  `POST /organizations/:organizationId/onboarding/dismiss` (`ORG_ADMIN`, persiste em
  `Organization.settings.onboarding`; auditoria `ONBOARDING_DISMISSED`).
- Frontend: página `/onboarding` com checklist, progresso, links de ação e dispensa; card no
  dashboard enquanto não concluído/dispensado.
- Testes: unit/integração `onboarding.test.ts` (tenant, RBAC, progresso real) e frontend.

### Etapa 6.4 - Colaboracao em tempo real (DEC-037) - IMPLEMENTADA (pendente commit/push)
- Backend: model `CollaborationComment` (tenant-scoped, RLS, migration + `prisma/rls/...`), lib
  `collaborationHub` (SSE + presença em memória por contrato/documento), API
  `GET/POST/PATCH/DELETE /contracts/:contractId/collaboration/comments` e
  `GET /contracts/:contractId/collaboration/events` (SSE autenticado com presença e eventos
  `comment.created|updated|deleted`, `presence.updated`), RBAC (escrita papéis internos, leitura
  membros, autor/gestor para editar/resolver/excluir) e auditoria.
- Frontend: painel `CollaborationPanel` no detalhe do documento (presença, comentários, adicionar,
  resolver, excluir) + hook SSE com reconexão.
- Testes: unit hub/controller, integração `collaboration.test.ts` (SSE real, presença, RBAC,
  cross-tenant, RLS) e frontend.
