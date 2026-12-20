# Changelog

Alterações relevantes do GED Engenharia e, a partir de 2026-12-14, do Bramen Docs (Bramen Tech).

## Não lançado

### Fase 4 — Workflow configurável, GRD 2.0, assinatura e notificações (em andamento)

- Etapa 4.2: checklist de revisão por estágio (`WorkflowTemplateStage.checklist` + `ApprovalWorkflow.checklist`, até 20 itens validados no template) e assinatura eletrônica do parecer (`signatureHash` SHA-256 de payload canônico + `signerIp` + revisor + timestamp em `ApprovalWorkflow`, migration `20261220130000_fase4_review_signature`); decisão via multipart/JSON aceita checklist, rejeita itens desconhecidos/malformados (400), exige checklist completo em `APROVADO` limpo e preserva estado em `APROVADO_COM_COMENTARIOS`/`REPROVADO`; `GET /approvals` expõe checklist/prazo SLA/papel exigido; fluxo legado sem template inalterado; frontend: `ApprovalDashboard` e `DocumentDetail` com checklist interativo, prazo/atraso, comentários consolidados da revisão, download do PDF comentado e bloco de assinatura (`ReviewChecklist`, `SignatureStamp`, `lib/review.ts`); testes unitários (`approvalReview.test.ts`) e integração (`approval_review_signature.test.ts`, incluindo cross-tenant e fluxo legado) + testes frontend (`tests/documents/review.test.tsx`); suíte backend 27 arquivos / 252 testes e frontend 25 arquivos / 148 testes verdes; cobertura 4.2: 100% linhas em `approvalChecklist`/`approvalSignature`/`review.ts`/`ReviewChecklist`.
- Etapa 4.1: models `WorkflowTemplate`/`WorkflowTemplateStage` + enum `WorkflowStageMode`, campos `dueAt`/`requiredRole`/`templateStageId` em `ApprovalWorkflow` (migration `20261220120000_fase4_workflow_templates` com RLS para template/stage); API `GET/POST/PATCH/DELETE /workflow-templates?contractId=X` (leitura para membros; escrita `GESTOR`/`COORDENADOR`/`DOC_CONTROL`) com estágios validados na ordem `VERIFICACAO → APROVACAO → CLIENTE`, papel exigido por estágio, SLA em horas, modo `SEQUENCIAL`/`PARALELO` e estágio opcional; resolução default do tipo de documento → default do contrato → padrão embutido; upload de documento/revisão e correção interna criam o primeiro carimbo com `templateStageId`/`requiredRole`/`dueAt`; máquina de estados respeita o template (pula opcionais, exige `requiredRole`, calcula SLA do próximo carimbo) e a GRD só cria o carimbo `CLIENTE` quando o estágio não é opcional; gatekeeper do estágio `CLIENTE` passa a validar `ClientMembership` no cliente dono do contrato (portal real, sem exigir `ContractMembership`); testes unitários (`workflowTemplate.test.ts`) + integração (`workflow_templates.test.ts`, 10 testes incluindo tenant negativo/cross-tenant e fluxo completo até GRD/Cliente); suíte backend 25 arquivos / 240 testes verdes; cobertura dos arquivos 4.1: 90,6% statements e 93,64% linhas.

### Fase 3 — Document Control 2.0

- Etapa 3.1: enums `DocumentFormat` (A0–A4, A1_EQ, OUTRO), `InformationState` e `SuitabilityCode` (ISO 19650); models `DocumentType` e `DocumentTypeField`; novos campos em `Revision` (`informationState`, `suitabilityCode`, `classification`, `format`, `pageCount`, `thumbnailUrl`, `originalFileName`, `checkedOutById/At`, `convertedFrom`); migration `20261215220731_fase3_document_control`; policies RLS em `20261216090000_fase3_rls_document_types`; `DocumentType` no isolamento automático da extensão Prisma.
- Etapa 3.2: API `GET/POST/PATCH/DELETE /document-types?contractId=X` com validação Zod do padrão de numeração (`{DISC}`, `{PROJ}`, `{TIPO}` + exatamente um `{SEQ}`/`{SEQ:0Nd}`), campos de metadados dinâmicos (enum com opções), código curto normalizado em maiúsculas e único por contrato; leitura para membros do contrato, escrita para `GESTOR`/`COORDENADOR`/`DOC_CONTROL`; 7 testes de integração (incluindo isolamento cross-tenant e RBAC) + 12 casos unitários do validador de padrão. Total: 125 testes backend verdes.
- Etapa 3.3: `Document.documentTypeId` (migration `20261216100000_fase3_document_type_link`, ON DELETE RESTRICT → `409 DOCUMENT_TYPE_IN_USE`); upload de documento/revisão com campos ISO 19650 (`informationState`, `suitabilityCode`, `classification`) e formato físico herdado do tipo, fields de upload avançado (`pageCount`, `thumbnailUrl`, `originalFileName`, `convertedFrom`), numeração automática pelo `numberingPattern` (`{DISC}`, `{PROJ}`, `{TIPO}`, `{SEQ}`/`{SEQ:0Nd}`), validação dinâmica de `metadata` contra os `DocumentTypeField`; check-out/check-in de revisão (`POST /documents/:id/revisions/:revId/checkout|checkin`) com lock exclusivo, RBAC interno e auditoria; testes unitários de numeração/metadados + 7 testes de integração (`document_control.test.ts`). Total: 147 testes backend verdes.
- Etapa 3.4 (RLS Runtime Enablement): `RlsPool` aplica contexto tenant no checkout via `set_config(..., false)` lendo ALS + reset no release; `withRlsContext` (`SET LOCAL`) para workers; `adminPrisma` (`ADMIN_DATABASE_URL`/BYPASSRLS) apenas para bootstrap estreito; autorização/dados sempre via `prisma` sob RLS; `PrismaPg` com `disposeExternalPool: true`; middlewares de escopo (`verifyToken`, `requireContractMembership`, `requireDocumentMembership`, `requireDocumentMembershipOrClient`, `requireOrganizationMembership`) resolvem escopo via `adminBootstrap` + `runWithTenant`; script `rls:setup-role` idempotente para role `bramen_app` (NOBYPASSRLS); **bug crítico ALS corrigido**: `runWithTenant` reescrito para adotar `PrismaPromise` dentro do contexto ALS (hooks lazy do Prisma); teste de integração `rls_runtime.test.ts` com swap REAL de role NOBYPASSRLS (seed owner → provisiona role efêmera → reimport dinâmico → 46 testes HTTP positivos/negativos + RLS fail-closed); testes unitários de cobertura `auth-middleware-errors.test.ts` (31 testes); suíte completa 23 arquivos / 224 testes + 1 skipped, verde; coverage ≥80% nos arquivos alterados.
- Etapa 3.5: UI de tipos de documento (`/document-types`) com CRUD, editor de `numberingPattern` com preview em tempo real, campos dinâmicos de metadados e `metadataSchema` JSON validado; `UploadForm` integrado ao tipo de documento (numeração automática e metadados dinâmicos); `ContractRole` frontend com `DOC_CONTROL`; testes Vitest + RTL em `tests/documentTypes/*` e `UploadForm.documentTypes.test.tsx`.
- Etapa 3.6 (DEC-025): viewer nativo de PDF com PDF.js (`PdfPageView`, `PdfViewer` com paginação/zoom/lazy e worker Vite); viewer DXF com `dxf-parser` + three.js (pan/zoom/recentralizar/camadas/textos e fallback de erro/download); markup/redlining sobre PDF (retângulo/caneta/texto em coordenadas normalizadas, persistência por revisão em `localStorage`, desfazer/limpar); comparação de revisões (diff textual com contagem de palavras + visual lado a lado/sobreposição de PDFs e fallback de extração de texto via PDF.js); MDR 2.0 no browser com `write-excel-file` (colunas configuráveis + metadados dinâmicos e fallback parcial) e `read-excel-file` (mapeamento detectado/editável, preview validado e criação em lote de documentos casca via `POST /documents/upload` sem `fileKey`); `xlsx` vulnerável removido; busca full-text PT-BR com destaque tolerante a acentos/caixa e banner de modo busca; testes unitários/RTL de libs, viewer, comparação, MDR, `DocumentList` e `DocumentViewer`; `npx tsc -b`, lint (0 erros), build e suíte frontend (24 arquivos / 137 testes) verdes; cobertura dos arquivos 3.6: 91,06% statements e 94,28% linhas; `vitest.config.ts` com timeouts de 15s.

### Fase 2 — Design System & Experiência Bramen

- Tokens semânticos Tailwind v4 e tema claro/escuro (`ThemeContext` com `@GED:theme`).
- UI kit `ged-frontend/src/ui/*` (Button, Badge, Card, Input, Textarea, Label, Select, Skeleton, Separator, Avatar, PageHeader, EmptyState, BrandMark, Dialog, DropdownMenu, Tabs, Tooltip, Command, ThemeToggle, Toaster, cn).
- Vitest + React Testing Library configurados no frontend (18 testes) e override de lint para `src/ui/**/*.tsx`.

### Fase 1 — Núcleo multi-tenant (em andamento)

- Schema: `Client.organizationId` obrigatório; `ClientMembership` + `ClientRole` (portal do cliente); `ContractRole.DOC_CONTROL`; `Organization.branding/settings`; `Plan.maxActiveClients`/`maxInternalUsers` (limites antigos mantidos como legado).
- Migration catch-up `20261214120000_bramen_fase1_tenant_core` que reproduz o schema completo em banco vazio (inclui `Organization`, `Plan`, `Subscription`, `OrganizationMembership`, `OrganizationInvitation` que estavam sem migration).
- Backfill idempotente `prisma/backfill/fase1-tenant-backfill.ts` (`npm run backfill:fase1`): organização raiz, vínculo dos clientes legados, memberships e planos base.
- CI: novo job `Migrations (banco vazio)` roda `prisma migrate deploy` + `migrate status` em Postgres efêmero.
- Seed atualizado para criar organização, plano, assinatura e vínculos de portal do cliente; teste de auditoria agora limpa os dados que cria.
- API `GET/POST/PATCH /clients` (1A.2): carteira de clientes sempre resolvida pela organização validada no header `x-organization-id`; escrita restrita a `ORG_ADMIN`; cota de clientes ativos do plano aplicada no servidor (`CLIENT_QUOTA_EXCEEDED`); CNPJ duplicado rejeitado (`CNPJ_ALREADY_EXISTS`); `OrganizationRole` exposto em `req.organizationRole`.
- 8 testes de integração novos provando isolamento entre organizações, bloqueio de membership e cota de plano.
- API `GET/POST/PATCH /contracts` e gestão de membros (`1A.3`): contratos resolvidos por `client.organizationId`, criador vira `GESTOR`; membro comum só enxerga contratos em que participa; vínculo por e-mail cria `OrganizationMembership` respeitando a cota de usuários internos (`INTERNAL_USER_QUOTA_EXCEEDED`); remoção do último gestor bloqueada (`LAST_CONTRACT_MANAGER`).
- 7 testes de integração novos para contratos (isolamento, código único, papéis e cota de usuários).
- Portal do cliente (1A.4): `GET/POST/PATCH/DELETE /clients/:id/members` vincula usuários externos com `ClientRole`, promove `isClient`, recusa usuários do time interno (`CLIENT_MEMBER_IS_INTERNAL`) e protege o último administrador (`LAST_CLIENT_ADMIN`).
- 5 testes de integração novos para o portal do cliente.
- Autenticação endurecida (1B.1): access token RS256 de 15 minutos (HS256 apenas fora de produção ou com `JWT_ALLOW_HS256=true`), refresh token opaco de 30 dias com hash SHA-256, rotação por uso, cookie `bramen_refresh` HttpOnly e revogação total em caso de replay; `POST /auth/refresh`, `POST /auth/logout` revogável, `POST /auth/forgot-password` neutro e `POST /auth/reset-password` com token de 1 hora. Models `RefreshToken` e `PasswordResetToken` (migration `20261215120000_auth_tokens`).
- Convite do portal por token opaco (1B.2): `POST /clients/:id/invitations` (guard `ORG_ADMIN`), `GET /invitations/:token/preview` e `POST /invitations/:token/accept`; banco guarda apenas SHA-256 do token, validade de 7 dias, convite pendente anterior revogado e vínculo automático de `ClientMembership`.
- Frontend (1B.2): renovação automática de sessão no 401 com `withCredentials`, logout revogando no servidor, páginas `/esqueci-senha`, `/redefinir-senha/:token` e `/convite/:token`, e card de convite por e-mail com link copiável na tela do cliente.
- RLS (1B.3): `20261215130000_rls_tenant_isolation` habilita `ROW LEVEL SECURITY` e políticas `tenant_isolation` em 20 tabelas tenant-scoped, lendo `app.organization_id`/`app.contract_id`; `AuditLog` fica append-only no banco por políticas restritivas; helper `withRlsContext` para workers/jobs e script `prisma/rls/app_role.sql` do role `bramen_app` (`NOBYPASSRLS`).
- Portal mínimo do cliente (1B.4): `GET /portal/contracts` lista apenas clientes/contratos com `ClientMembership`, com contadores de documentos e pendências do cliente; página `/portal` para `isClient` e redirecionamento de login.
- 25 testes de integração novos na 1B (auth/refresh/reset, convites, RLS e portal), total de 89 verdes.

### Fase 0 — Fundação do programa Bramen Docs

- Criar documentação viva em `docs/bramen/` (visão, mercado, arquitetura de tenancy, roadmap e decisões) e `README.md`.
- Marcar roadmaps e contexto anteriores como históricos/superseded.
- Adicionar pipeline de CI no GitHub Actions: backend (Prisma generate/db push, typecheck, testes de integração) e frontend (lint + build).
- Corrigir o passo de sincronização do schema no CI: `prisma db push` não aceita mais `--skip-generate` no Prisma 7; actions atualizadas para v5.
- Corrigir 28 erros de lint pré-existentes no frontend (0 erros; 7 warnings do React Compiler adiados para a Fase 2).
- Rebrand textual para **Bramen Docs**: marca centralizada em `ged-frontend/src/lib/brand.ts`, login, layout de contrato, título/metadados e favicon.
- Mover `GEMINI.TXT`, `teste-upload.html`, `arquitetura.md` e `uploads/GED-1782266718445-932525807.pdf` para `.local/` (ignorado) e remover do versionamento.

### Isolamento de contratos — Etapa 2.1

- Exigir membership e papel de escrita para gerar URLs pré-assinadas por contrato ou documento.
- Validar o acesso ao documento antes de detalhar/enviar revisões e impedir associação de disciplina ou pacote de outro contrato.
- Exigir membership vigente para excluir apontamentos de horas.
- Exigir segredo interno configurado nos callbacks; comparar segredo em tempo constante e conferir vínculo entre documento e revisão no retorno do OCR.
- Remover valor do segredo dos logs do worker.

### Segurança e fundação SaaS

- Aplicar Helmet, limites de payload JSON e rate limiting global e de autenticação; manter `/health` fora da cota geral.
- Configurar confiança de proxy com `TRUST_PROXY_HOPS` e ignorar caches/temporários locais no Git.
- Centralizar verificação de membership em rotas selecionadas de contrato.
- Documentar gates de piloto, limitações operacionais e threat model inicial para evolução multi-tenant.
- Atualizar dependências dentro das faixas semver permitidas; advisories remanescentes continuam exigindo triagem.
