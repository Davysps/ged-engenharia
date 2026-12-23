# Bramen Docs — Registro de Decisões

> Formato inspirado em ADR. Toda decisão que muda arquitetura, produto ou processo entra aqui.
> **Status:** `aceita` · `em avaliação` · `substituída`.
> Última atualização: 2026-12-22.

---

## DEC-001 — Nomes: Bramen Tech / Bramen Docs
- **Data:** 2026-12-14
- **Status:** aceita
- **Decisão:** a empresa é **Bramen Tech**; o produto é **Bramen Docs** (nome provisório).
- **Consequência:** a marca é centralizada em `ged-frontend/src/lib/brand.ts`; textos de UI, metadados e
  documentação usam "Bramen Docs". O nome pode mudar, mas a troca deve ser em um único ponto.

## DEC-002 — Cobrança por cliente ativo + faixa de usuários
- **Data:** 2026-12-14
- **Status:** aceita
- **Decisão:** cobrar por quantidade de **clientes ativos** e faixa de **usuários internos**; usuários do
  portal do cliente são ilimitados e gratuitos.
- **Racional:** alinha o preço ao valor entregue (clientes atendidos) e remove a barreira de convidar o cliente.
- **Consequência:** `Plan` ganha `maxActiveClients`, `maxInternalUsers`, `maxStorageGB`; `maxContracts` vira legado.
  Valores em reais serão definidos após os pilotos.

## DEC-003 — Foco do MVP: base + visual + core documental
- **Data:** 2026-12-14
- **Status:** aceita
- **Decisão:** até o primeiro cliente pagante, priorizar Fases 0–4 (multi-tenant, design system, documentos,
  workflow/GRD). IA entra na Fase 5, sobre base vendável.
- **Consequência:** a IA não bloqueia a primeira venda; o portal do cliente e a GRD são must-have.

## DEC-004 — Identidade visual própria
- **Data:** 2026-12-14
- **Status:** aceita
- **Decisão:** criar identidade Bramen: azul-petróleo profundo + verde-sinal, tipografia Inter/Geist,
  dark mode nativo, estilo enterprise moderno.
- **Consequência:** tokens e componentes em `ged-frontend/src/ui/*` na Fase 2. Até lá, a marca textual é aplicada
  sem redesenho completo.

## DEC-005 — Infraestrutura: Neon + AWS S3/SQS
- **Data:** 2026-12-14
- **Status:** aceita
- **Decisão:** manter PostgreSQL Neon, S3 presigned e SQS; adicionar `pgvector` no Neon para IA.
- **Consequência:** sem migração de banco/storage no curto prazo; worker continua consumindo SQS.

## DEC-006 — Git: branch por fase + push a cada etapa
- **Data:** 2026-12-14
- **Status:** aceita
- **Decisão:** `feat/fase-N-slug`; push após cada etapa; merge na `main` somente após OK do usuário no fim da fase.
- **Consequência:** o trabalho nunca fica só na máquina local; cada fase tem isolamento e histórico.

## DEC-007 — Assinatura eletrônica simples primeiro
- **Data:** 2026-12-14
- **Status:** aceita
- **Decisão:** no MVP, registrar assinatura com SHA-256 do arquivo, usuário, IP e timestamp + PDF selado.
  ICP-Brasil via provedor entra depois.
- **Consequência:** o modelo de dados já prevê `Signature` e metadados de certificado para evolução.

## DEC-008 — CI com banco de teste real
- **Data:** 2026-12-14
- **Status:** aceita
- **Decisão:** o CI usa `DATABASE_URL_TEST` (branch/DB Neon) quando o secret existir; até lá, usa um
  Postgres 16 efêmero do runner como fallback. Em ambos os casos, testes de integração rodam contra Postgres real.
- **Consequência:** o banco de teste `ged_test` foi criado no Neon e o secret `DATABASE_URL_TEST` está
  cadastrado no repositório; o pipeline não fica bloqueado pela criação do secret e, quando ele não existir
  em outro ambiente, usa o fallback. Nunca usar o banco de desenvolvimento no CI.

## DEC-009 — Artefatos locais fora do Git
- **Data:** 2026-12-14
- **Status:** aceita
- **Decisão:** `GEMINI.TXT` e `teste-upload.html` saem do versionamento e são preservados em `.local/` (ignorado).
- **Consequência:** `.gitignore` inclui `.local/`; o histórico antigo permanece.

## DEC-010 — Tenancy: Organization → Client → Project → Contract
- **Data:** 2026-12-14
- **Status:** aceita
- **Decisão:** `Organization` é o tenant raiz (consultoria). `Client` é o cliente da consultoria e a fronteira
  de privacidade. `Project` e `Contract` pertencem a um `Client`. Usuários externos são vinculados por
  `ClientMembership` (`CLIENT_ADMIN`, `CLIENT_REVIEWER`, `CLIENT_VIEWER`), não por `User.isClient`.
- **Consequência:** Fase 1 faz migration + backfill + CRUD; `isClient` vira legado e é removido após migração.
  Novo papel `DOC_CONTROL` no contrato.

## DEC-011 — Isolamento em profundidade (RLS na Fase 1)
- **Data:** 2026-12-14
- **Status:** aceita
- **Decisão:** validar `OrganizationMembership`/`ClientMembership` no servidor antes de qualquer query e
  adicionar RLS no Postgres com role de aplicação sem `BYPASSRLS`, atrás da flag `RLS_ENFORCEMENT`.
- **Consequência:** toda rota nova precisa de teste negativo de tenant; a migration de RLS é separada e testada.

## DEC-012 — Campos ISO 19650 no modelo documental
- **Data:** 2026-12-14
- **Status:** aceita
- **Decisão:** revisões passam a carregar estado da informação (WIP/Shared/Published/Archive), código de
  revisão, código de adequação (suitability) e classificação; códigos são configuráveis por contrato.
- **Consequência:** Fase 3 adiciona campos e UI; o fluxo de 3 estágios continua sendo o padrão.

## DEC-013 — Roadmaps antigos são históricos
- **Data:** 2026-12-14
- **Status:** aceita
- **Decisão:** `docs/roadmap/*`, a tabela de Fases 01–14 de `docs/PROJECT-CONTEXT.md` e o roadmap de `AGENTS.md`
  não guiam mais o desenvolvimento. O roadmap vigente é `docs/bramen/04-ROADMAP.md`.
- **Consequência:** documentos antigos recebem banner de "histórico"; nenhum agente deve segui-los.

## DEC-014 — Lint do frontend: erros corrigidos, warnings adiados
- **Data:** 2026-12-14
- **Status:** aceita
- **Decisão:** corrigir os 28 erros de lint pré-existentes para o CI ficar verde; os 7 warnings do React Compiler
  (react-hook-form/TanStack Table) serão resolvidos na Fase 2, junto com a refatoração de componentes.
- **Consequência:** CI bloqueia novos erros, mas não novos warnings.

## DEC-015 — E-mail transacional: AWS SES
- **Data:** 2026-12-14
- **Status:** aceita (proposta técnica; revisável nos pilotos)
- **Decisão:** usar **AWS SES** (mesma conta AWS de S3/SQS) para convites, reset de senha e notificações,
  atrás de uma interface `MailProvider` para permitir troca sem tocar nas regras de negócio.
- **Racional:** evita um novo fornecedor e reaproveita a infraestrutura/credenciais já existentes. Se a
  verificação de domínio ou a saída do sandbox do SES atrasar os pilotos, a implementação pode usar Resend
  pela mesma interface.
- **Consequência:** Fase 1B/4 implementa o provider, templates e o fluxo de verificação de domínio; nenhum
  e-mail é enviado em testes (provider fake em memória apenas nos testes unitários, nunca em produção).

## DEC-016 — Dados legados: backfill do banco atual
- **Data:** 2026-12-14
- **Status:** aceita
- **Decisão:** a Fase 1 migra apenas os dados existentes no banco Neon atual, por meio de backfill idempotente
  (`prisma/backfill/fase1-tenant-backfill.ts`). Não há importação de planilhas de clientes na Fase 1.
- **Consequência:** usuários com `isClient=true` sem vínculo inferível recebem aviso e precisam ser vinculados
  manualmente ao `Client` correto; a vinculação em massa entra na UI de clientes (Fase 1A).

## DEC-017 — Contexto de organização validado por membership
- **Data:** 2026-12-14
- **Status:** aceita
- **Decisão:** na Fase 1, a organização ativa continua vindo do header `x-organization-id`, mas **sempre
  validada server-side** contra `OrganizationMembership` antes de qualquer query (middleware central de
  tenant). O `organizationId` só vira claim do JWT quando o refresh token/RS256 entrar (Fase 1B), e o header
  permanece para troca de organização sem novo login.
- **Consequência:** nenhuma rota pode confiar no header sem validação; RLS usa o id já validado no contexto.
  Testes negativos de membership passam a ser obrigatórios em toda rota nova.

## DEC-018 — Convite do usuário do portal fica para a 1B
- **Data:** 2026-12-14
- **Status:** aceita
- **Decisão:** na 1A o portal do cliente gerencia apenas usuários **já existentes** (`ClientMembership`
  por e-mail, com `ClientRole`). Criação de conta e definição de senha por convite dependem do provedor de
  e-mail (DEC-015) e do fluxo de token/reset — entram na 1B, junto com RS256 + refresh token.
- **Consequência:** nenhum usuário é criado com senha temporária "de mentira"; a API responde
  `USER_NOT_FOUND` para e-mails sem conta e a UI orienta o administrador. Usuário do time interno não pode
  ser vinculado ao portal (`CLIENT_MEMBER_IS_INTERNAL`).

## DEC-019 — Convite do portal por token opaco (hash SHA-256)
- **Data:** 2026-12-15
- **Status:** aceita
- **Decisão:** o convite do cliente é um token aleatório de 32 bytes enviado por link/e-mail; o banco guarda
  apenas o SHA-256 (`ClientInvitation.tokenHash`). O link expira em 7 dias e só pode ser aceito uma vez.
  Convites pendentes anteriores para o mesmo e-mail/cliente são revogados ao gerar um novo.
- **Consequência:** vazamento do banco não permite aceitar convites; a resposta de criação devolve `inviteUrl`
  para o administrador compartilhar quando o provedor de e-mail não estiver configurado (SES/noop).
  A senha é criada no aceite (mínimo 12 caracteres, bcrypt cost 12) e o usuário é marcado como `isClient`.

## DEC-020 — RS256 + refresh token rotativo e reset de senha
- **Data:** 2026-12-15
- **Status:** aceita
- **Decisão:** access token **RS256 com 15 minutos** (`JWT_PRIVATE_KEY`/`JWT_PUBLIC_KEY`); refresh token
  **opaco de 30 dias** guardado como SHA-256 (`RefreshToken`), enviado em cookie **HttpOnly** `bramen_refresh`
  com `path=/auth`, `SameSite=Lax` e `Secure` em produção. Cada renovação rotaciona o refresh; reutilização de
  um token já rotacionado revoga todas as sessões do usuário (detecção de replay). `POST /auth/logout` revoga
  a sessão e limpa o cookie. `POST /auth/forgot-password` responde **202 neutro** (anti-enumeração) e
  `POST /auth/reset-password` troca a senha, consome o token de 1 hora e revoga todas as sessões.
- **Racional:** reduz a janela de um access token vazado, permite logout real e prepara JWKS/rotação de chaves
  (Fase 8) sem novo modelo de dados.
- **Consequência:** HS256 continua aceito apenas fora de produção (ou com `JWT_ALLOW_HS256=true`) para não
  travar ambientes locais e suítes legadas; tokens antigos sem claim `type` seguem válidos no `verifyToken`
  até expirarem. Em produção, a API **deve** subir com o par RSA configurado. O frontend usa
  `withCredentials` e renova a sessão automaticamente no 401 (uma única renovação concorrente por vez).

## DEC-021 — RLS como defesa final, ativação por role de aplicação
- **Data:** 2026-12-15
- **Status:** aceita (políticas e testes prontos; troca de role é passo de deploy)
- **Decisão:** todas as tabelas com dado de tenant têm `ROW LEVEL SECURITY` e política `tenant_isolation`
  lendo `app.organization_id` / `app.contract_id` via `current_setting(..., true)`; sem contexto, a query
  retorna zero linhas. `AuditLog` recebe políticas **restritivas** que bloqueiam UPDATE/DELETE no banco.
  O contexto é definido por transação (`set_config(..., true)` / `SET LOCAL`) por meio de
  `src/lib/db/rls.ts`.
- **Racional:** mesmo com um bug de aplicação, o banco não entrega dado cross-tenant. O dono do banco
  (`neondb_owner` no Neon) tem `BYPASSRLS`, então a proteção efetiva depende de a API conectar com um role
  próprio (`bramen_app`, `NOBYPASSRLS`, sem ownership) descrito em `prisma/rls/app_role.sql`.
- **Consequência:** a suíte `rls_policies` cria um role de teste `NOBYPASSRLS`, aplica o mesmo SQL versionado
  e comprova isolamento, bloqueio de INSERT cross-tenant e append-only do AuditLog. A troca do `DATABASE_URL`
  para `bramen_app` exige antes: (a) middleware/rotas definindo o contexto por transação; (b) workers usando
  `withRlsContext`; (c) caminho privilegiado para o bootstrap de login (leitura de `User`/memberships antes de
  haver organização ativa). Esses três itens são pré-requisito do deploy de staging e estão no backlog da
  Fase 3 — até lá, a proteção em runtime continua sendo a validação server-side de membership.

## DEC-022 — Portal do cliente mínimo na Fase 1
- **Data:** 2026-12-15
- **Status:** aceita
- **Decisão:** na Fase 1 o portal entrega apenas a visão read-only dos contratos dos clientes aos quais o
  usuário tem `ClientMembership` (`GET /portal/contracts`) e a lista de documentos já no estágio `CLIENTE`
  (`GET /projects/:id/documents`, filtrado no service). Aprovação do cliente, caixa de entrada, ciência de GRD
  e download ficam para a Fase 4.
- **Consequência:** usuário interno recebe 403 `PORTAL_ONLY_FOR_CLIENTS`; cliente sem vínculo recebe lista
  vazia; login de `isClient` redireciona para `/portal`.

## DEC-023 — RLS Runtime: arquitetura de pools + adminPrisma + RlsPool + withRlsContext
- **Data:** 2026-12-16
- **Status:** aceita
- **Decisão:**
  1. **`RlsPool`** (classe em `src/lib/db/rlsPool.ts`): estende `pg.Pool`; no `connect()` aplica o contexto de
     tenant (`app.organization_id`, `app.contract_id`, `app.user_id`) via `set_config(..., false)` lendo o
     `tenantStorage` (ALS) — `is_local = false` para valer fora de transação; no `release` executa
     `RESET_CONTEXT_SQL` (limpa as 3 variáveis); se o reset falhar, a conexão é destruída em vez de devolvida
     ao pool com contexto residual.
  2. **`withRlsContext`** (`src/lib/db/rls.ts`): helper para jobs/workers que precisam de contexto em uma
     única transação — usa `SET LOCAL` (vale só dentro da transação).
  3. **`adminPrisma`** (`src/lib/db/adminPool.ts`): instancia `PrismaClient` com `PrismaPg(adminPool, { disposeExternalPool: true })`
     conectado via `ADMIN_DATABASE_URL` (role dono/BYPASSRLS); fallback para `DATABASE_URL` em dev/test sem
     `ADMIN_DATABASE_URL`. Em produção, **sem `ADMIN_DATABASE_URL`** emite warning; se `DATABASE_URL` apontar
     para role de aplicação (NOBYPASSRLS), o bootstrap falha — obrigatório provisionar `ADMIN_DATABASE_URL`
     separadamente.
  4. **`adminBootstrap.ts`** helpers de resolução de escopo (ex.: `resolveContractScope`,
     `resolveDocumentScope`, `findContractMembershipOrganizationIds`, etc.) usam `adminPrisma` para descobrir
     o tenant **antes** de aplicar o contexto RLS; as middlewares de escopo chamam esses helpers e depois
     envolvem o handler em `runWithTenant`.
  5. **Autorização e dados operacionais SEMPRE via `prisma` (pool normal + RlsPool)** sob contexto RLS.
     `adminPrisma` é **apenas** para bootstrap estreito de escopo (login, convites, criação de org, webhooks).
  6. `PrismaPg` criado com `{ disposeExternalPool: true }` em `src/prisma.ts` e `src/lib/db/adminPool.ts` para
     evitar vazamento de conexões no shutdown.
- **Racional:** separação clara de responsabilidades — pool normal (RLS enforçado) para dados, pool admin
  (BYPASSRLS) para descobrir escopo antes de haver tenant ativo, transação local para workers. O `adminPrisma`
  **não** substitui a validação de membership; ele resolve o `organizationId`/`contractId` que o middleware
  valida via `runWithTenant` + `prisma.contractMembership.findUnique`.
- **Consequência:** suíte `rls_runtime` testa swap real de role NOBYPASSRLS + HTTP; middlewares de escopo
  atualizados; script `rls:setup-role` provisiona `bramen_app` (LOGIN NOBYPASSRLS, grants DML/sequences,
  verifica `rolsuper=false`/`rolbypassrls=false`); `.env.example` atualizado com `ADMIN_DATABASE_URL`,
  `APP_DB_PASSWORD`.

## DEC-024 — Fix crítico ALS: `runWithTenant` reescrito para hooks LAZY do Prisma
- **Data:** 2026-12-16
- **Status:** aceita
- **Problema:** hooks de query do Prisma Client Extensions (`$allOperations`) rodam **LAZY** — o delegate
  (`prisma.model.findMany()`) retorna uma `PrismaPromise`; a execução real (onde o hook injeta o `contractId`)
  ocorre no `then`/`await`, **fora** do escopo síncrono do `AsyncLocalStorage`. Callbacks síncronos em
  `runWithTenant(ctx, () => prisma.x())` faziam o hook + o checkout do `RlsPool` rodarem sem contexto ALS →
  extensão não injetava filtro E `set_config` recebia contexto vazio → sob RLS real a app quebraria
  (403/404 em tudo) e a extensão não protegia nada.
- **Fix:** `runWithTenant` agora executa o callback **dentro** do contexto ALS adotando a `PrismaPromise`:
  ```ts
  export const runWithTenant = <T>(ctx: TenantContext, fn: () => T | Promise<T>): Promise<Awaited<T>> => {
    return tenantStorage.run(ctx, async () => fn()) as Promise<Awaited<T>>;
  };
  ```
  A chamada `fn()` ocorre dentro do `tenantStorage.run`, então quando a promise é aguardada, o hook do Prisma
  lê o ALS correto E o `RlsPool.connect()` (que roda no checkout preguiçoso) também vê o contexto.
- **Validação empírica:** probes em `tests/scratch-ext-probe.test.ts` (deletado após validação) provaram
  os 6 padrões perigosos: `findUnique` null, `findMany` filtrado, `Promise.all(map)` por org correta,
  update cross-tenant rejeita, create herda `contractId`, async callback ok. Suíte completa 224 testes verde.
- **Consequência:** padrões `.map()` + `Promise.all` (ex.: `organization.controller.ts`), `.then()` chains
  em middlewares, e callbacks síncronos agora funcionam corretamente sob RLS. Nenhuma alteração necessária
  no código consumidor além do uso correto de `runWithTenant`.

## DEC-025 — Viewer PDF/DXF, markup, comparação de revisões e MDR 2.0 no browser (Fase 3.6)
- **Data:** 2026-12-19
- **Status:** aceita
- **Decisão:**
  1. **PDF viewer:** `pdfjs-dist` com worker empacotado pelo Vite (`?url`), renderização em `<canvas>`
     (`page.render({ canvas, viewport, transform })`) e destroy via `loadingTask.destroy()`; fallback de
     extração de texto (`extractPdfText`) quando `Revision.extractedText` do OCR ainda não existe.
  2. **DXF viewer:** `dxf-parser` para geometria/layers/textos + `three` (WebGLRenderer, OrthographicCamera,
     LineSegments, Sprites) com enquadramento por bounds, pan/zoom/recentralizar; falhas exibem estado de
     erro com link para baixar o arquivo original.
  3. **Markup/redlining:** anotações de retângulo, caneta e texto em coordenadas normalizadas (0..1) por
     página, persistidas localmente por documento/revisão (`localStorage` com fallback silencioso quando
     indisponível); ações de desfazer/limpar no viewer.
  4. **Comparação de revisões:** diff textual (`diff` por palavras, contagem de adicionadas/removidas) +
     comparação visual apenas para PDFs (lado a lado ou sobreposição com opacidade e navegação de páginas);
     fallback de extração de texto via PDF.js quando o OCR ainda não indexou.
  5. **MDR 2.0:** exportação `.xlsx` gerada no browser com `write-excel-file` (colunas selecionáveis +
     metadados dinâmicos enriquecidos via `GET /documents/:id`, com fallback parcial) e importação com
     `read-excel-file` (detecção automática de cabeçalhos PT-BR/EN, mapeamento editável, preview validado
     espelhando as regras do backend e criação em lote de documentos casca via `POST /documents/upload` sem
     `fileKey`). `xlsx` (vulnerabilidades high sem correção) foi removido do frontend.
  6. **Busca full-text PT-BR:** `normalizeSearchText`/`splitHighlight` normalizam acentos e caixa para
     destacar ocorrências em código/título sem alterar o texto original; banner indica o modo de busca.
- **Racional:** manter processamento no browser elimina dependência de backend para geração/leitura de
  planilhas e permite validar o lote antes de criar documentos; separar helpers puros (parse DXF, markup,
  diff, mapeamento MDR, busca) dos componentes WebGL/canvas permite testes unitários reais em jsdom.
- **Consequência:** novas dependências frontend (`pdfjs-dist`, `three`, `dxf-parser`, `diff`,
  `write-excel-file`, `read-excel-file`); converters DWG/ODA no worker seguem fora do escopo desta etapa
  (campo `convertedFrom` já existe no schema). Testes Vitest/RTL cobrem libs, viewer, comparação, MDR e
  `DocumentList`; `vitest.config.ts` usa `testTimeout`/`hookTimeout` de 15s para suítes RTL pesadas.

## DEC-026 — Templates de workflow configuráveis por contrato/tipo (Fase 4.1)
- **Data:** 2026-12-20
- **Status:** aceita
- **Decisão:**
  1. **Models:** `WorkflowTemplate` (contractId, documentTypeId opcional, isDefault, isActive) e
     `WorkflowTemplateStage` (stage, ordem, mode `SEQUENCIAL|PARALELO`, isOptional, slaHours,
     requiredRole). `ApprovalWorkflow` recebe `dueAt`, `requiredRole` e `templateStageId` (SetNull).
  2. **Validação:** estágios únicos na ordem canônica `VERIFICACAO → APROVACAO → CLIENTE`, exigindo
     `VERIFICACAO`; `slaHours` inteiro 1..8760; `requiredRole` fora de `CLIENTE` e restrito ao catálogo
     por estágio (`VERIFICACAO`: GESTOR/COORDENADOR/ENGENHEIRO/DOC_CONTROL; `APROVACAO`: GESTOR/COORDENADOR).
  3. **Resolução:** default ativo específico do tipo → default ativo do contrato → padrão embutido de 3
     estágios. Apenas `isDefault=true` é aplicado automaticamente; um default por escopo (contrato+tipo).
  4. **Semântica de opcional:** `isOptional=true` é pulado na transição; `CLIENTE` opcional dispensa o
     carimbo pós-GRD. `CLIENTE` nunca é criado por transição interna — continua disparado pela emissão da GRD.
  5. **Gatekeeper:** `requiredRole` do carimbo restringe a decisão interna; carimbos legados (sem
     `templateStageId`) mantêm o comportamento anterior. No estágio `CLIENTE` o vínculo é validado por
     `ClientMembership` no cliente dono do contrato (portal real), não por `ContractMembership`.
- **Racional:** permite SLA/papel/etapas opcionais sem quebrar o padrão de 3 estágios nem os fluxos já
  existentes; a decisão de próximos estágios fica em helpers puros testáveis (`workflowTemplate.lib.ts`).
- **Consequência:** migration `20261220120000_fase4_workflow_templates` com RLS em template/stage;
  `WorkflowTemplate` adicionado ao tenant isolation da extensão Prisma; `purgeOrganizationsBySlugPrefix`
  remove GRDs/templates antes do contrato.

## DEC-027 — Checklist de revisão e assinatura eletrônica do parecer (Fase 4.2)
- **Data:** 2026-12-20
- **Status:** aceita
- **Decisão:**
  1. **Checklist por estágio:** `WorkflowTemplateStage.checklist` guarda até 20 rótulos únicos (1..255
     caracteres). Ao criar o carimbo (upload, nova revisão, correção interna ou próximo estágio), os
     rótulos são copiados para `ApprovalWorkflow.checklist` como `{ label, checked: false }`.
  2. **Decisão:** o revisor envia o estado final do checklist (JSON estruturado ou string JSON via
     multipart). Itens fora do checklist canônico e payloads malformados retornam `400`; `APROVADO`
     limpo exige todos os itens marcados; `APROVADO_COM_COMENTARIOS`/`REPROVADO` preservam o estado
     enviado (itens omitidos mantêm o estado atual). Carimbos legados sem template seguem sem checklist.
  3. **Assinatura eletrônica:** toda decisão grava `signatureHash` = SHA-256 de um payload JSON canônico
     (`contractId`, `approvalId`, `revisionId`, `fileHash`, `stage`, `status`, `reviewerId`,
     `reviewedAt` ISO, `ip`, `comments`, `checklist`), além de `signerIp` e timestamp em `reviewedAt`.
     O hash é devolvido na resposta e replicado em `AuditLog.details`; qualquer auditor pode recomputá-lo
     a partir dos dados persistidos (`src/lib/approvalSignature.ts`).
  4. **Frontend:** `ReviewChecklist` e `SignatureStamp` exibem/coletam checklist e assinatura;
     `DocumentDetail` consolida comentários e PDFs comentados de todos os carimbos em ordem cronológica;
     `ApprovalDashboard` exibe prazo SLA/atraso e exige checklist completo antes da aprovação limpa.
- **Racional:** checklist estruturado evita aprovação sem conferência dos itens exigidos pelo contrato e
  a assinatura hash-based fornece trilha verificável (revisor + IP + timestamp) sem acoplar ICP-Brasil
  (backlog pós-MVP), mantendo compatibilidade com carimbos e fluxos legados.
- **Consequência:** migration `20261220130000_fase4_review_signature` adiciona `ApprovalWorkflow.checklist`,
  `signatureHash`, `signerIp` e `WorkflowTemplateStage.checklist` (sem novas tabelas; RLS existente cobre
  as linhas); `GET /approvals` passa a expor `checklist`, `dueAt` e `requiredRole`; helpers puros novos
  `src/lib/approvalChecklist.ts`, `src/lib/approvalSignature.ts` e `ged-frontend/.../lib/review.ts`.

## DEC-028 — GRD 2.0: snapshot imutável, múltiplos destinatários e acknowledgment público (Fase 4.3)
- **Data:** 2026-12-20
- **Status:** aceita
- **Decisão:**
  1. **Destinatários e distribuição:** `TransmittalRecipient` (nome, e-mail/organização opcionais,
     tipo `INTERNO`/`EXTERNO`, status `PENDENTE`/`CONFIRMADO`/`EXPIRADO`/`REVOGADO`, token apenas como
     hash SHA-256, expiração, visualização/acknowledgment com nome, observação e IP) e
     `TransmittalDistributionLog` (ações `CREATED`, `VIEWED`, `ACKNOWLEDGED`, `EXPIRED`, `SUPERSEDED`,
     `WORKER_COMPLETED`, `WORKER_FAILED`). Payload legado com `destinatario` único continua aceito.
  2. **Snapshot imutável:** na emissão cada `TransmittalItem` copia os metadados da revisão/documento
     (`codigoDocumento`, `titulo`, `disciplina`, `versionLabel`, `filePath`, `fileHash`, `format`,
     `informationState`, `suitabilityCode`, `originalFileName`, `pageCount`, `snapshotAt`) e a GRD grava
     `snapshotHash` SHA-256 de um payload JSON canônico. `supersededRevisions` registra o par
     revisão nova → substituída e `supersedesTransmittalId` encadeia GRDs (log `SUPERSEDED`).
  3. **Acknowledgment por link sem login:** token opaco aleatório devolvido só na criação; banco guarda
     SHA-256. TTL padrão de 30 dias (`GRD_ACK_TTL_DAYS`, 1..365) ou `acknowledgmentDueAt` futuro.
     `GET /public/transmittals/ack/:token` valida, registra `VIEWED` uma única vez, marca `EXPIRADO` +
     log `EXPIRED` e responde 404/410; `POST` idem com confirmação (nome obrigatório, observação
     opcional, IP, log `ACKNOWLEDGED`), replay devolve 409 com o acknowledgment original.
  4. **Worker e fila:** `POST` enfileira opcionalmente na fila SQS `AWS_SQS_TRANSMITTAL_QUEUE_URL`
     (ausência apenas emite warning); `ged-worker-python/transmittal_worker.py` gera capa PDF + ZIP
     determinístico com `manifest.json`, publica em S3 e notifica
     `PATCH /webhooks/transmittals/:id/complete` (logs de conclusão/falha).
  5. **Isolamento:** `TransmittalRecipient` e `TransmittalDistributionLog` recebem RLS herdada do
     `Transmittal` pai (`EXISTS`); rotas públicas resolvem o escopo exclusivamente pelo hash do token
     via `adminBootstrap` estreito antes de operar sob `runWithTenant`.
- **Racional:** snapshot imutável garante que a GRD emitida reflita exatamente o que foi distribuído,
  mesmo após correções/revisões posteriores; acknowledgment por token sem login elimina atrito para
  clientes externos mantendo trilha auditável (token hash, IP, timestamp) e isolamento multi-tenant.
- **Consequência:** migration `20261220140000_fase4_grd_v2` com DDL + RLS para as duas tabelas novas;
  `xlsx` não envolvido; worker Python passa a depender de `reportlab`/`boto3`/`requests` para a GRD;
  frontend ganha rota pública `/grd/confirmar/:token` e componentes `RecipientEditor`,
  `AcknowledgmentLinksPanel`, `GrdDetailPanel` e `lib/grd.ts`.

## DEC-029 — Portal do cliente, notificações transacionais, SSE e webhooks de saída (Fase 4.4)
- **Data:** 2026-12-21
- **Status:** aceita
- **Decisão:**
  1. **Portal do cliente:** `GET /portal/inbox` agrega pendências de análise (`CLIENT_APPROVAL`,
     somente carimbos `CLIENTE`/`PENDENTE`) e de ciência de GRD (`GRD_ACKNOWLEDGMENT`, destinatário
     com e-mail do ator), com resumo e flags `canDecide`/`canAcknowledge` (`false` para
     `CLIENT_VIEWER`), sem jamais expor carimbos `VERIFICACAO`/`APROVACAO`. `GET
     /portal/documents/:documentId` delega ao `DocumentService` com `{ isClient: true }`
     (sanitização canônica). `POST /portal/approvals/:id/action` exige `ClientMembership` com
     `CLIENT_ADMIN`/`CLIENT_REVIEWER`, carimbo `CLIENTE` pendente e delega à máquina de estados
     canônica de aprovações. `POST /portal/inbox/grd/:recipientId/acknowledge` valida membership,
     papel de decisão e e-mail do destinatário, trata expiração/revogação/idempotência, grava log
     `ACKNOWLEDGED` + auditoria `ACKNOWLEDGE_GRD` e publica webhook/SSE.
  2. **E-mail transacional via outbox:** `EmailOutbox` (`PENDENTE`/`ENVIANDO`/`ENVIADO`/`FALHA`)
     recebe enfileiramento no contexto de tenant (`enqueueSafe` best-effort); o processador usa
     `adminPrisma` com claim atômico `PENDENTE → ENVIANDO`, backoff exponencial
     (`EMAIL_OUTBOX_RETRY_BASE_MS`, teto 24 h) e DLQ lógica `FALHA` após
     `EMAIL_OUTBOX_MAX_ATTEMPTS`. Provedores atrás de `MailProvider`: AWS SES (padrão),
     `ResendMailProvider` (fallback, `RESEND_API_KEY`/`RESEND_FROM_ADDRESS`/`RESEND_API_URL`) e
     `NoopMailProvider` em dev/testes (nenhum e-mail real em teste). Templates com escape HTML para
     convite, acknowledgment/pendência de GRD e decisão do cliente. `EmailOutbox` fica fora do
     isolamento automático da extensão Prisma (tem `organizationId`/`contractId` opcionais) e é
     protegido por RLS.
  3. **SSE:** `SseHub` em memória assina cada conexão de `GET /portal/events` com os `contractIds`
     derivados das `ClientMembership` do ator; publica `ready`, `inbox.updated` e heartbeat
     (`SSE_HEARTBEAT_MS`, padrão 25 s). O frontend usa `fetch` com header `Authorization` (EventSource
     nativo não permite headers customizados), parser incremental de SSE e reconexão exponencial.
     Limitação conhecida: hub em memória não cruza múltiplas instâncias da API (evoluir para
     pub/sub Redis quando houver escala horizontal).
  4. **Webhooks de saída:** `OutboundWebhook` e `WebhookDelivery` (tenant-scoped, RLS + extensão
     Prisma) com eventos `grd.emitted`, `grd.acknowledged`, `approval.decided` e wildcard `*`; CRUD
     restrito a `GESTOR`/`COORDENADOR`, segredo devolvido apenas na criação/rotação. Assinatura
     `sha256=<hex>` = HMAC-SHA256 sobre `${timestamp}.${nonce}.${body}` com headers
     `x-bramen-event`, `x-bramen-delivery`, `x-bramen-timestamp`, `x-bramen-nonce` e
     `x-bramen-signature`; `WebhookReplayGuard` rejeita nonce reutilizado; validação de URL bloqueia
     esquemas não HTTP(S) e redes privadas em produção (exceto `WEBHOOK_ALLOW_PRIVATE_NETWORKS=true`).
     Entrega com timeout (`WEBHOOK_TIMEOUT_MS`), retry exponencial (`WEBHOOK_RETRY_BASE_MS`), DLQ
     lógica `DESCARTADO` após `WEBHOOK_MAX_ATTEMPTS` e retry manual que recoloca em `PENDENTE`.
     Dispatch inline desligado em `NODE_ENV=test`; jobs internos
     `POST /internal/email-outbox/process` e `POST /internal/webhooks/process` exigem
     `x-internal-secret` (`GED_INTERNAL_SECRET`).
  5. **Isolamento e migration:** `OutboundWebhook` e `WebhookDelivery` entram em
     `TENANT_SCOPED_MODELS`; `TransmittalRecipient`/logs continuam com RLS herdada do `Transmittal`;
     `EmailOutbox` tem RLS por `organization_id`/`contract_id`; migration
     `20261221120000_fase4_portal_notifications_webhooks` contém DDL + políticas.
- **Racional:** separar envio externo do fluxo transacional evita perda de notificações e bloqueio
  por falha de provedor; SSE dá atualização em tempo real sem polling agressivo; assinatura
  HMAC com timestamp + nonce e guarda de replay permite ao receptor comprovar autenticidade e
  bloquear reenvio; o portal reutiliza a máquina de estados e a sanitização existentes, garantindo
  vazamento zero de carimbos internos e isolamento multi-tenant.
- **Consequência:** novas envs `EMAIL_OUTBOX_MAX_ATTEMPTS`, `EMAIL_OUTBOX_RETRY_BASE_MS`,
  `RESEND_API_KEY`/`RESEND_FROM_ADDRESS`/`RESEND_API_URL`, `SSE_HEARTBEAT_MS`,
  `WEBHOOK_MAX_ATTEMPTS`, `WEBHOOK_RETRY_BASE_MS`, `WEBHOOK_TIMEOUT_MS`, `WEBHOOK_DISPATCH_INLINE`,
  `WEBHOOK_ALLOW_PRIVATE_NETWORKS` e `GED_INTERNAL_SECRET` (já usado pelos callbacks); frontend ganha
  rota `/portal/documentos/:documentId` e componentes `PortalInbox`/`usePortalEvents`; testes backend
  37 arquivos / 316 testes, frontend 27 arquivos / 174 testes.

---

## DEC-030 — Gateway de IA agnóstico com Gemini, feature flag por contrato/organização e teto de custo
- **Data:** 2026-12-22
- **Status:** aceita
- **Decisão:** a Inteligência Bramen (Fase 5) acessa provedores exclusivamente por uma interface
  `AiProvider` (`src/lib/ai/types.ts`), com `AiService` (`src/modules/ai/ai.service.ts`) como único
  ponto de entrada para os módulos de domínio. O provedor preferido é **Gemini** (`GEMINI_API_KEY`,
  modelo padrão `gemini-2.0-flash`), com **OpenAI** como fallback (`OPENAI_API_KEY`, modelo padrão
  `gpt-4o-mini`, `store: false` para não retenção/treino) e `NoopProvider` quando nenhuma chave está
  configurada. O gateway aplica:
  1. **Feature flag efetiva:** `Contract.aiEnabled ?? Organization.aiEnabled` (ambos `false` por padrão).
     Contrato `null` herda a organização; flag desligada lança `AI_FEATURE_DISABLED` (403) sem chamar o provedor.
  2. **Orçamento mensal em cascata:** `Contract.aiMonthlyBudgetCents` → `Organization.aiMonthlyBudgetCents`
     → `AI_MONTHLY_BUDGET_USD_CENTS` (padrão 5000 centavos = US$ 50). O teto é comparado ao somatório
     do mês UTC de `AiUsageLog.costUsd` com status `SUCCESS` (micro-USD inteiro para evitar erro de
     ponto flutuante); ao atingir, a chamada é bloqueada com `AI_BUDGET_EXCEEDED` (429) e loga `BLOCKED`
     sem chamar o provedor.
  3. **Log de custo obrigatório:** cada chamada grava `AiUsageLog` (tenant-scoped por contrato/organização,
     RLS `tenant_isolation` + extensão Prisma) com `feature`, `provider`, `model`, `status`
     (`SUCCESS`/`ERROR`/`BLOCKED`), tokens de prompt/completions/total, `costUsd` `Decimal(12,6)`
     calculado por tabela de preços em `src/lib/ai/pricing.ts` (com overrides
     `AI_PRICE_INPUT_USD_PER_MTOK`/`AI_PRICE_OUTPUT_USD_PER_MTOK`), latência, `requestId`, mensagem de
     erro sanitizada e `metadata` opcional. Falha ao gravar o log nunca mascara a resposta do provedor.
  4. **Degradação explícita:** sem chave configurada, `complete` registra `BLOCKED`/`AI_NOT_CONFIGURED`
     e responde 503; erro/timeout do provedor (`AI_TIMEOUT_MS`, padrão 30 s) registra `ERROR` e responde
     502 `AI_PROVIDER_ERROR` sem expor chaves. `GET /contracts/:contractId/ai/status` continua 200
     informando `provider.configured=false`.
  5. **API:** `GET /contracts/:contractId/ai/status` (membros), `PATCH /contracts/:contractId/ai/settings`
     e `GET /contracts/:contractId/ai/usage` (`GESTOR`/`COORDENADOR`; filtros `status`, `feature`,
     `from`, `to`, paginação), `GET/PATCH /organizations/:organizationId/ai-settings`
     (`requireOrganizationMembership`; escrita `ORG_ADMIN`). Alteração de settings de contrato gera
     auditoria `AI_SETTINGS_UPDATED`.
  6. **Sem treino com dados do cliente:** prompts não são persistidos no log (apenas metadados
     fornecidos pelo chamador); OpenAI recebe `store: false`; o gateway não envia dados entre tenants.
- **Racional:** isola o domínio de um fornecedor específico (troca de provedor/modelo por env sem
  refatoração), permite ativação gradual por consultoria/contrato e garante controle de custo antes de
  expor IA a dados sensíveis de engenharia. Logs por chamada viabilizam rateio e evals de custo/acurácia
  nas próximas etapas.
- **Consequência:** novas envs `AI_PROVIDER`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_API_URL`,
  `OPENAI_API_KEY`, `OPENAI_MODEL`, `OPENAI_API_URL`, `AI_TIMEOUT_MS`, `AI_MONTHLY_BUDGET_USD_CENTS`,
  `AI_PRICE_INPUT_USD_PER_MTOK`, `AI_PRICE_OUTPUT_USD_PER_MTOK`; nova tabela `AiUsageLog` e campos
  `aiEnabled`/`aiMonthlyBudgetCents` em `Organization` e `Contract` (migration
  `20261221150000_fase5_ai_gateway` + `prisma/rls/fase5_ai_gateway_rls.sql`); `AiUsageLog` entra em
  `TENANT_SCOPED_MODELS`; `requireOrganizationMembership` passa a ler `x-organization-id` com validação
  de membership sob RLS. O4 respondida: gateway + Gemini como padrão, OpenAI como fallback. Testes
  backend passam a 40 arquivos / 332 testes.

---

## DEC-031 — Extração de carimbo/legenda por IA com revisão humana obrigatória
- **Data:** 2026-12-22
- **Status:** aceita
- **Decisão:** a Fase 5.2 adiciona extração assistida de campos do carimbo/legenda (`title block`) a
  partir de `Revision.extractedText`, sem aplicar nada automaticamente ao documento:
  1. **Catálogo canônico de campos:** `codigoDocumento`, `titulo`, `disciplina`, `projectNumber`,
     `revisao`, `emissor`, `dataEmissao` (normalizada para `YYYY-MM-DD`, aceitando `DD/MM/YYYY`),
     `escala` e `folha` (`src/lib/ai/extraction.ts`). Chaves desconhecidas e valores vazios são
     ignorados; confiança fica em `[0,1]`. O texto de entrada é truncado por `AI_EXTRACTION_MAX_CHARS`
     (padrão 12 000, clamp 500..60 000) antes de ir ao provedor.
  2. **Sugestão persistida (`AiExtractionSuggestion`):** status `PENDING` → `ACCEPTED`/`REJECTED`,
     tenant-scoped por contrato/organização (RLS `tenant_isolation` + extensão Prisma), guarda campos
     propostos, `usageLogId` da chamada `stamp.extract`, revisor, data, observação e campos aplicados.
     Nenhum prompt/texto integral é persistido na sugestão.
  3. **API (`/contracts/:contractId/ai/extractions`):** `POST` gera a sugestão (papéis internos
     `GESTOR`/`COORDENADOR`/`ENGENHEIRO`/`DOC_CONTROL`; revisão deve pertencer ao contrato; sem texto
     OCR → `422 AI_EXTRACTION_NO_TEXT`), `GET` lista/filtra (`status`, `documentId`, `revisionId`,
     paginação — qualquer membro do contrato), `GET /:id` detalha, `POST /:id/accept` aplica campos
     propostos e/ou editados pelo revisor (`fields` parcial, `null`/vazio remove) ao `Document` e
     `POST /:id/reject` encerra sem alterar o documento. Revisão já decidida → `409
     AI_EXTRACTION_ALREADY_REVIEWED`; conflito de `codigoDocumento` no contrato → `409
     AI_EXTRACTION_CODE_CONFLICT`; campo/data inválidos → `400 AI_EXTRACTION_INVALID_FIELDS`; resposta
     do provedor não-JSON → `502 AI_EXTRACTION_INVALID_RESPONSE`.
  4. **Aplicação no aceite:** `codigoDocumento`/`titulo`/`projectNumber`/`revisao` → colunas do
     `Document` (`extractedRevision`); `disciplina` casa por código/nome com `ContractDiscipline` do
     contrato e vincula `contractDisciplineId`; `disciplina`/`emissor`/`dataEmissao`/`escala`/`folha`
     vão para `Document.metadata.carimbo` preservando o restante do metadata. Tudo em transação, com
     auditoria `AI_EXTRACTION_CREATED`, `AI_EXTRACTION_ACCEPTED` e `AI_EXTRACTION_REJECTED`.
  5. **Gateway:** a geração usa `AiService.complete({ feature: 'stamp.extract' })`, portanto herda
     feature flag, orçamento mensal, log de custo, degradação sem chave e erros tipados da DEC-030.
- **Racional:** carimbos de engenharia têm variações de layout e OCR ruidoso; propor com confiança e
  exigir aceite humano elimina alteração silenciosa de metadados críticos (código/número de projeto),
  mantém rastreabilidade de quem aprovou cada valor e permite medir acurácia por campo nas evals.
- **Consequência:** migration `20261222120000_fase5_ai_extraction` + `prisma/rls/fase5_ai_extraction_rls.sql`;
  `AiExtractionSuggestion` em `TENANT_SCOPED_MODELS`; nova env `AI_EXTRACTION_MAX_CHARS`; testes
  backend passam a 43 arquivos / 347 testes (unit `aiExtraction.test.ts`/`aiExtractionController.test.ts`
  e integração `ai_extraction.test.ts`, incluindo cross-tenant e degradação).

---

## DEC-032 — Busca semântica com `pgvector` e assistente RAG com citações
- **Data:** 2026-12-22
- **Status:** aceita
- **Decisão:** a Fase 5.3 indexa o texto OCR das revisões em chunks vetoriais e expõe busca semântica
  e um assistente RAG estritamente ancorado nas fontes do contrato atual:
  1. **Armazenamento vetorial:** model `DocumentChunk` (tenant-scoped por organização/contrato,
     `documentId`/`revisionId`, `chunkIndex`, `content`, `charStart`/`charEnd` e
     `embedding Unsupported("vector(768)")?`), extensão `vector` criada pela migration
     `20261222150000_fase5_ai_semantic`; índice único `(revisionId, chunkIndex)` e índices por
     contrato/documento/revisão; RLS `tenant_isolation` em `prisma/rls/fase5_ai_semantic_rls.sql` e
     `DocumentChunk` em `TENANT_SCOPED_MODELS`.
  2. **Gateway de embeddings:** `AiProvider.embed` (Gemini `text-embedding-004` via
     `batchEmbedContents`, OpenAI `text-embedding-3-small` com `dimensions: 768`, Noop sem chave);
     `AiService.embed` reutiliza feature flag efetiva, orçamento mensal em cascata e log de custo
     (`AiUsageLog` com tokens de prompt e `costUsd`), respondendo `503 AI_NOT_CONFIGURED` sem chave,
     `429 AI_BUDGET_EXCEEDED` no teto e `502 AI_PROVIDER_ERROR` em falha do provedor.
  3. **Chunking e indexação:** `src/lib/ai/semantic.ts` divide o texto OCR normalizado em chunks
     determinísticos com sobreposição (`AI_CHUNK_MAX_CHARS` padrão 1200, `AI_CHUNK_OVERLAP_CHARS`
     padrão 150, `AI_MAX_CHUNKS_PER_REVISION` padrão 200, `AI_EMBEDDING_BATCH_SIZE` padrão 16, todos
     com clamp) preferindo quebras de parágrafo/frase. `POST /contracts/:contractId/ai/indexing`
     (`{ revisionId }`) exige revisão do contrato com `extractedText`, gera embeddings em lotes antes
     da transação (falha do provedor preserva o índice anterior), substitui os chunks da revisão
     atomicamente, grava auditoria `AI_SEMANTIC_INDEXED` e retorna contagem de chunks/lotes e custo.
     Papéis autorizados: `GESTOR`/`COORDENADOR`/`ENGENHEIRO`/`DOC_CONTROL`.
  4. **Busca semântica:** `POST /contracts/:contractId/ai/search` (`{ query, limit?, documentId?,
     revisionId?, minSimilarity? }`, qualquer membro) usa `1 - (embedding <=> $query::vector)` em SQL
     parametrizado com filtro obrigatório de `contractId` (reforçado pela RLS), ordem determinística e
     devolve hits com trecho, documento, revisão e similaridade.
  5. **Assistente RAG:** `POST /contracts/:contractId/ai/ask` (`{ question, limit?, documentId?,
     revisionId?, minSimilarity? }`, qualquer membro) recupera até 10 chunks do contrato atual
     (`rag.retrieve`), envia fontes numeradas ao modelo (`rag.answer`, JSON Schema
     `{answer, citations}`) e devolve resposta com citações validadas contra as fontes realmente
     enviadas (índices fora do intervalo/duplicados descartados; JSON inválido → `502
     AI_RAG_INVALID_RESPONSE`). Sem fontes acima do limiar, responde que não encontrou a informação
     sem chamar o modelo. Auditoria `AI_RAG_ANSWERED`.
  6. **Sem vazamento e sem treino:** prompts nunca são persistidos; o contexto enviado ao provedor
     contém apenas chunks do contrato corrente (testes cross-tenant cobrem indexação, busca, RAG e
     filtros por `documentId`/`revisionId` de outro contrato).
- **Racional:** `pgvector` no PostgreSQL existente evita infraestrutura vetorial adicional e mantém o
  isolamento por RLS como defesa final; chunking determinístico com offsets permite citar trechos
  verificáveis; respostas RAG só citam fontes efetivamente recuperadas no tenant, reduzindo alucinação
  e vazamento entre contratos; orçamento/log compartilhados com o gateway mantêm controle de custo.
- **Consequência:** migration `20261222150000_fase5_ai_semantic` + `prisma/rls/fase5_ai_semantic_rls.sql`;
  `DocumentChunk` em `TENANT_SCOPED_MODELS` e no teardown de testes; novas envs `AI_CHUNK_MAX_CHARS`,
  `AI_CHUNK_OVERLAP_CHARS`, `AI_MAX_CHUNKS_PER_REVISION`, `AI_EMBEDDING_BATCH_SIZE`,
  `GEMINI_EMBEDDING_MODEL`, `OPENAI_EMBEDDING_MODEL`; testes unitários `aiSemantic.test.ts` e
  `aiSemanticController.test.ts`, integração `ai_semantic.test.ts` (pgvector real, RBAC, filtros,
  cross-tenant, degradação sem chave e orçamento) e `aiGateway.test.ts` estendido para `embed`;
  suíte backend passa a 46 arquivos / 366 testes; cobertura 5.3: 96,8% statements e 98,6% linhas nos
  arquivos novos/alterados.

---

## DEC-033 — Inteligência documental: MDR, resumo de diferenças, pré-flight de GRD, consolidação de comentários e copilot do portfólio
- **Data:** 2026-12-22
- **Status:** aceita
- **Decisão:** a Fase 5.4 adiciona cinco recursos assistivos sobre dados reais e tenant-scoped do
  contrato, todos passando pelo gateway (`AiService.complete`, herdam flag/orçamento/log/degradação
  da DEC-030), sem novas tabelas ou migrations:
  1. **Lib pura (`src/lib/ai/insights.ts`):** diff de linhas determinístico (`computeLineDiff` com
     LCS até 250 000 células, fallback prefixo/sufixo, entrada limitada a 2000 linhas, saída limitada
     por `AI_DIFF_MAX_LINES` padrão 400 / `AI_DIFF_MAX_CHARS` padrão 12000 com clamp), estatísticas
     e snapshot do MDR (`buildMdrStats`, limite `AI_MDR_MAX_DOCUMENTS` padrão 300, clamp 1..1000),
     checks determinísticos do pré-flight de GRD (`runGrdPreflightChecks`), prompts/JSON Schemas e
     parsers tolerantes que descartam alucinações (códigos de documento fora do snapshot no MDR,
     `approvalId` desconhecidos na consolidação de comentários, citações inválidas no RAG) e
     erros tipados (`AiInsightsError`, `AiInsightsInvalidResponseError` 502,
     `AiCopilotUnsupportedQueryError` 422, `AiCopilotInvalidQueryError` 422,
     `AiCopilotForbiddenQueryError` 403).
  2. **MDR inteligente:** `POST /contracts/:contractId/ai/mdr/analysis` (papéis internos
     `GESTOR`/`COORDENADOR`/`ENGENHEIRO`/`DOC_CONTROL`; feature `mdr.analyze`) monta o snapshot
     determinístico do contrato (documentos, revisão atual, último carimbo e pendências), calcula
     estatísticas e pede parecer `{summary, issues, recommendations}`; issues com código fora do
     snapshot são descartadas e contadas em `ignoredIssues`. Contrato sem documentos →
     `422 AI_MDR_NO_DOCUMENTS` sem chamar o modelo. Auditoria `AI_MDR_ANALYZED`.
  3. **Resumo de diferenças:** `POST /contracts/:contractId/ai/revisions/diff-summary`
     (`{ baseRevisionId, targetRevisionId }`, papéis internos; feature `diff.summary`) exige revisões
     distintas do mesmo documento e com `extractedText` (`404 AI_DIFF_REVISION_NOT_FOUND`,
     `422 AI_DIFF_DIFFERENT_DOCUMENT`, `422 AI_DIFF_NO_TEXT`); o diff é calculado no servidor e o
     modelo apenas resume as linhas alteradas em `{summary, changes[{type, description}]}` (tipos
     normalizados para `ADDED`/`REMOVED`/`MODIFIED`/`IMPACT`, máximo 20). Auditoria
     `AI_DIFF_SUMMARIZED`.
  4. **Pré-flight de GRD:** `POST /contracts/:contractId/ai/grds/preflight` (papéis internos; feature
     `grd.preflight`) reproduz as travas do gatekeeper real de emissão em checks determinísticos
     (`REVISION_NOT_FOUND`, `REVISION_NOT_APPROVED` erro; `PENDING_APPROVAL`, `NO_OCR_TEXT`,
     `REVISION_ALREADY_EMITTED`, `DUPLICATE_REVISION`, `SUPERSEDED_TRANSMITTAL_NOT_FOUND`,
     `TRANSMITTAL_ALREADY_SUPERSEDED`, `SUPERSEDED_PAIR_INVALID`, `SUPERSEDED_SELF`,
     `SUPERSEDED_REVISION_NOT_FOUND`, `SUPERSEDED_DOCUMENT_MISMATCH`, `INVALID_DUE_AT`,
     `NO_RECIPIENTS`), e a IA gera apenas parecer/recomendações. `ready` é sempre `errorCount === 0`
     calculado no servidor, nunca derivado do modelo; revisões/GRDs de outro contrato são tratados
     como inexistentes (`REVISION_NOT_FOUND`/`SUPERSEDED_TRANSMITTAL_NOT_FOUND`) e nunca vão ao
     prompt. Auditoria `AI_GRD_PREFLIGHT`.
  5. **Consolidação de comentários:** `POST /contracts/:contractId/ai/revisions/comments/consolidate`
     (`{ revisionId }`, papéis internos; feature `comments.consolidate`) envia até 50 carimbos com
     comentário (cada um truncado em 4000 caracteres) da revisão no contrato atual, com estágio,
     status, revisor e data, e recebe grupos `{theme, summary, actionItems, approvalIds}`; citações
     de `approvalId` desconhecidos são descartadas e grupos sem citação válida são removidos
     (`ignoredCitations`). Revisão de outro contrato → `404 AI_COMMENTS_REVISION_NOT_FOUND`; sem
     comentários → `422 AI_COMMENTS_NO_COMMENTS`. Auditoria `AI_COMMENTS_CONSOLIDATED`.
  6. **Copilot do portfólio:** `POST /contracts/:contractId/ai/copilot/query` (`{ question }`,
     qualquer membro do contrato; feature `copilot.classify`) usa catálogo fechado de intents
     (`portfolio.overview`, `approvals.pending`, `grds.pending_ack`, `documents.status_summary`) com
     parâmetros validados por Zod strict (sem SQL livre, `intent: unsupported` →
     `422 AI_COPILOT_UNSUPPORTED_QUERY`). O modelo só classifica a pergunta; os dados são consultados
     no servidor exclusivamente nos contratos em que o usuário tem `ContractMembership` dentro da
     organização do contrato da rota (RLS reforça); `contractId` fora desse conjunto →
     `403 AI_COPILOT_FORBIDDEN` sem consultar dados. Resposta textual é montada de forma
     determinística (`buildCopilotAnswer`). Auditoria `AI_COPILOT_QUERIED`.
  7. **Evals e meta de acurácia:** documentadas em `docs/bramen/EVALS-IA.md` (conjunto dourado por
     tarefa, métricas, metas mínimas e procedimento de execução/regressão); os testes automatizados
     cobrem o contrato determinístico de cada recurso e o não-vazamento cross-tenant.
- **Racional:** separar o cálculo determinístico (diff, estatísticas, checks de gatekeeper, consultas
  SQL, resposta textual) da inferência do modelo reduz alucinação e mantém a decisão final no
  servidor; o copilot com catálogo fechado elimina superfície de injeção de SQL e de acesso
  cross-tenant; a consolidação e o pré-flight dão ganho operacional sem alterar estados por si só.
- **Consequência:** novos arquivos `src/lib/ai/insights.ts`, `src/modules/ai/aiInsights.service.ts`,
  `src/modules/ai/aiInsights.controller.ts`, schemas/rotas em `src/modules/ai/ai.schemas.ts` e
  `ai.routes.ts`, erros mapeados em `handleAiError`; novas envs `AI_MDR_MAX_DOCUMENTS`,
  `AI_DIFF_MAX_LINES` e `AI_DIFF_MAX_CHARS`; nenhuma tabela/migration nova; testes unitários
  `aiInsights.test.ts`/`aiInsightsController.test.ts` e integração `ai_insights.test.ts` (servidor
  Gemini local real, RBAC, cross-tenant em todas as rotas, catálogo do copilot, degradação sem chave
  e orçamento); suíte backend passa a 49 arquivos / 391 testes; cobertura 5.4: 97,6% statements e
  98,9% linhas nos arquivos novos/alterados; `docs/bramen/EVALS-IA.md` publicado como evidência do
  gate.

---

## DEC-034 — Branding white-label por organização e remetente de e-mail
- **Data:** 2026-12-22
- **Status:** aceita
- **Decisão:** a Fase 6.1 usa `Organization.branding` (JSON já existente, ADR-010) como fonte única de
  branding por organização, sem migration:
  1. **Lib pura (`src/lib/branding.ts`):** schema Zod strict com limites (`logoUrl` http(s) sem
     credenciais até 2048, cores `#RRGGBB` normalizadas em maiúscula, e-mails até 254 em minúsculas,
     `portalTitle`/`senderName` 120, `footerText` 500), defaults da marca Bramen Docs
     (`#0B2230`/`#0F766E`), merge parcial (`null`/vazio limpa, ausente preserva), leitura tolerante
     de dados legados (`resolveBranding`), projeção pública (`toPublicBranding`) que exclui
     remetente/reply-to e sanitização de nome de remetente contra injeção de cabeçalhos.
  2. **API autenticada:** `GET /organizations/:organizationId/branding` (qualquer membro, via
     `requireOrganizationMembership`) e `PUT /organizations/:organizationId/branding` (apenas
     `ORG_ADMIN`; `403 BRANDING_FORBIDDEN`; validação inválida `400 BRANDING_INVALID` com lista de
     issues). Como `AuditLog` é contract-scoped e branding é da organização, a trilha fica em
     `Organization.settings.brandingAudit` (últimas 20 entradas com ação, data, usuário e campos) e em
     log estruturado `ORGANIZATION_BRANDING_UPDATED`.
  3. **API pública:** `GET /public/branding/:slug` resolve somente organização ativa
     (`adminBootstrap.resolveActiveOrganizationBrandingBySlug`) e devolve apenas campos públicos
     (`organizationName`, `slug`, `logoUrl`, `primaryColor`, `secondaryColor`, `portalTitle`,
     `footerText`, `supportEmail`); slug inexistente/inválido/inativo → `404 BRANDING_NOT_FOUND`.
  4. **Remetente de e-mail:** `MailMessage` ganha `from`/`replyTo` opcionais; SES (`FromEmailAddress`/
     `ReplyToAddresses`) e Resend (`from`/`reply_to`) respeitam o override; `EmailOutboxService`
     resolve o remetente da organização dona do e-mail (`senderName ?? nome <senderEmail>`,
     `replyTo ?? senderEmail`) com cache por lote e fallback para o remetente global quando
     `senderEmail` não está configurado.
  5. **Frontend:** `lib/branding.ts` (slug por `?org=` ou subdomínio via `VITE_BRANDING_BASE_DOMAIN`,
     variáveis CSS `--brand-primary`/`--brand-secondary`), `branding.service.ts`,
     `BrandingContext`/`useBranding` (organização ativa quando autenticado; público por slug quando
     anônimo), aplicação de logo/título/cores/rodapé em login, `AuthShell`, portal do cliente,
     dashboard e layout do contrato, e página `/organizacao/branding` (ORG_ADMIN) com formulário,
     preview, estados de erro/sucesso e link no dashboard.
- **Racional:** reutilizar o JSON `Organization.branding` evita migration e mantém o white-label
  isolado por tenant; a projeção pública separada impede vazamento de configurações internas de
  remetente; o remetente resolvido no processador da outbox mantém o envio assíncrono sem acoplar os
  fluxos de negócio; a trilha em `settings.brandingAudit` preserva auditabilidade sem alterar o
  modelo contract-scoped de `AuditLog`.
- **Consequência:** novos arquivos `src/lib/branding.ts`,
  `src/modules/organizations/organizationBranding.controller.ts`,
  `src/modules/organizations/publicBranding.routes.ts`,
  `ged-frontend/src/lib/branding.ts`, `ged-frontend/src/services/branding.service.ts`,
  `ged-frontend/src/contexts/BrandingContext.tsx`,
  `ged-frontend/src/features/organization/pages/BrandingSettingsPage.tsx`; alterações em
  `organization.routes.ts`, `app.ts`, `adminBootstrap.ts`, `mailProvider.ts`,
  `emailOutbox.service.ts`, `App.tsx`, `LoginForm.tsx`, `AuthShell.tsx`, `PortalHome.tsx`,
  `Dashboard.tsx` e `ContractLayout.tsx`; nova env opcional `VITE_BRANDING_BASE_DOMAIN`; testes
  unitários `branding.test.ts`, `brandingController.test.ts`, `mailProvider.test.ts` e
  `emailOutbox.test.ts` estendidos; integração `organization_branding.test.ts`; frontend
  `tests/branding/branding.test.tsx`; cobertura backend dos arquivos alterados ≥ 87% statements/lines
  (novos: 97,5% `lib/branding`, 100% `organizationBranding.controller`).

---

## DEC-035 — PWA instalável e QR de verificação de revisão vigente
- **Data:** 2026-12-22
- **Status:** aceita
- **Decisão:** a Fase 6.2 entrega mobilidade e verificação pública de documentos:
  1. **PWA:** `public/manifest.webmanifest` (standalone, tema `#0B2230`, ícones 192/512), ícones PNG
     em `public/icons/` + `apple-touch-icon.png`, metadados em `index.html` e service worker
     `public/sw.js` com shell em cache-first, navegação em network-first com fallback offline do
     `index.html` e exclusão explícita de requisições não-GET, cross-origin, com `Authorization` ou
     de `/auth`/`/api`. Registro apenas em produção (`src/lib/pwa.ts` chamado em `main.tsx`), hook
     `useInstallPrompt` (eventos `beforeinstallprompt`/`appinstalled`) e componente
     `InstallAppButton` ("Instalar app") no dashboard.
  2. **Token de verificação (`src/lib/verification.ts`):** token auto-contido
     `base64url(payload).base64url(HMAC-SHA256)` com payload Zod strict
     `{v:1, d, r, c, iat, exp?}` (documento, revisão, contrato). Segredo
     `VERIFICATION_SECRET || JWT_SECRET`; comparação de assinatura em tempo constante; TTL opcional
     via `VERIFICATION_TTL_DAYS` (ausente/0 = sem expiração, inteiro 1..3650 com clamp); erros
     tipados `VERIFICATION_INVALID` (400) e `VERIFICATION_EXPIRED` (410); URL pública
     `APP_URL/verificar/:token`.
  3. **API autenticada:** `GET /contracts/:contractId/documents/:documentId/verification`
     (`verifyToken` + `requireContractMembership`) devolve token/URL da revisão vigente (mais
     recente por `createdAt desc, id desc`) ou `?revisionId=` para revisão específica; documento ou
     revisão fora do contrato/inexistente → `404 VERIFICATION_NOT_FOUND` (cross-tenant não vaza
     existência); documento sem revisões → 404.
  4. **API pública:** `GET /public/verify/:token` valida assinatura/expiração, resolve o tenant de
     forma estreita via `adminPrisma` e consulta os dados sob `runWithTenant`/RLS, conferindo se
     `documentId` e `contractId` do token correspondem à revisão. Devolve somente `valid`,
     `verifiedAt`, `issuedAt`, `expiresAt`, `isCurrent` (comparado à revisão mais recente),
     `document` (código, título, disciplina), `revision` (rótulo, status, estado da informação,
     adequação, data), `contract` (código, nome) e `organization` (projeção pública do branding);
     nunca expõe OCR, comentários, carimbos, `filePath` ou remetente.
  5. **Frontend:** página pública `/verificar/:token` com estados vigente/superada/não aprovada/
     inválida (e expirada), dados do documento e branding público; painel `VerificationQrPanel` no
     detalhe do documento gerando QR (`qrcode`) da revisão vigente, com copiar link e abrir
     verificação.
- **Racional:** o token assinado permite verificação offline/impressa sem sessão e sem armazenar
  estado por QR; a checagem de vigência acontece sempre no servidor contra a revisão mais recente,
  evitando QR "congelado" em revisão superada; a projeção pública mínima e o RLS preservam o
  isolamento e não vazam dados internos.
- **Consequência:** novos arquivos `src/lib/verification.ts`,
  `src/modules/verification/{verification.controller.ts,verification.routes.ts,publicVerification.routes.ts}`,
  `ged-frontend/src/lib/pwa.ts`, `ged-frontend/src/hooks/useInstallPrompt.ts`,
  `ged-frontend/src/components/pwa/InstallAppButton.tsx`,
  `ged-frontend/src/services/verification.service.ts`,
  `ged-frontend/src/features/verification/pages/VerificationPage.tsx`,
  `ged-frontend/src/features/documents/components/VerificationQrPanel.tsx`,
  `ged-frontend/public/{manifest.webmanifest,sw.js,icons/icon-192.png,icons/icon-512.png,apple-touch-icon.png}`;
  alterações em `app.ts`, `index.html`, `main.tsx`, `App.tsx`, `Dashboard.tsx`,
  `DocumentDetail.tsx` e `ged-frontend/package.json`/lock (dependência `qrcode` + `@types/qrcode`);
  novas envs opcionais `VERIFICATION_SECRET`, `VERIFICATION_TTL_DAYS` e `APP_URL`; testes unitários
  `verification.test.ts`/`verificationController.test.ts`, integração `revision_verification.test.ts`
  (RBAC, cross-tenant, token adulterado/expirado, revisão superada, sem vazamento) e frontend
  `tests/verification/verification.test.tsx`; cobertura backend 6.2: 96,35% statements e 97,7% linhas
  (novos: 95,71% `lib/verification`, 97,01% controller).

---

## DEC-036 — Onboarding wizard com progresso derivado de dados reais
- **Data:** 2026-12-22
- **Status:** aceita
- **Decisão:** a Fase 6.3 entrega um guia de primeiros passos por organização sem persistir
  estado de conclusão manual:
  1. **Lib `src/lib/onboarding.ts`:** define 6 passos fixos (`branding`, `client`, `contract`,
     `team`, `document`, `workflow`) com título, descrição e rota de ação; `isBrandingConfigured`
     considera branding personalizado quando há qualquer campo além dos defaults globais;
     `buildOnboardingSteps` deriva `completed` dos fatos; `computeOnboardingProgress` calcula
     `completed/total/percent/isComplete`; dispensa persistida em `Organization.settings.onboarding`
     (`dismissedAt`, `dismissedBy`) com histórico `settings.onboardingAudit` (últimos 20 eventos).
  2. **API autenticada:** `GET /organizations/:organizationId/onboarding` (membros via
     `requireOrganizationMembership`) consulta contagens reais sob o contexto de tenant (clientes,
     contratos, membros da organização, documentos, aprovações e GRDs) e devolve passos, progresso e
     dispensa; `400 ONBOARDING_INVALID` para id inválido e `404 ONBOARDING_NOT_FOUND` para
     organização inexistente. `POST /organizations/:organizationId/onboarding/dismiss` exige
     `ORG_ADMIN` (`403 ONBOARDING_FORBIDDEN`), persiste a dispensa e registra auditoria
     (`settings.onboardingAudit` + log `ONBOARDING_DISMISSED`), já que `AuditLog` é contract-scoped.
  3. **Frontend:** página `/onboarding` com barra de progresso, checklist com links de ação e
     dispensa para `ORG_ADMIN`; card `OnboardingCard` no dashboard enquanto o onboarding não estiver
     concluído nem dispensado, com atalho para o guia e dispensa rápida.
- **Racional:** derivar o progresso de dados reais evita “completion theater” e mantém o guia
  coerente mesmo se dados forem criados por outra rota; a dispensa é apenas preferência de UI e não
  altera o cálculo de progresso.
- **Consequência:** novos arquivos `src/lib/onboarding.ts`,
  `src/modules/organizations/organizationOnboarding.controller.ts`,
  `ged-frontend/src/services/onboarding.service.ts`,
  `ged-frontend/src/features/organization/pages/OnboardingPage.tsx`,
  `ged-frontend/src/features/organization/components/OnboardingCard.tsx`; alterações em
  `organization.routes.ts`, `App.tsx` e `Dashboard.tsx`; testes unitários `onboarding.test.ts` e
  `onboardingController.test.ts`, integração `onboarding.test.ts` (cross-tenant, progresso real,
  dispensa/RBAC/auditoria) e frontend `tests/onboarding/onboarding.test.tsx`; cobertura backend
  6.3: 100% statements/branches/functions/lines nos arquivos novos.

---

## Decisões abertas (resolver antes da fase indicada)

| # | Decisão | Fase | Opções |
|---|---|---|---|
| O1 | ~~Provedor de e-mail transacional~~ | 1/4 | ✅ AWS SES (DEC-015; Resend como fallback pela mesma interface) |
| O2 | ~~Dados legados a migrar~~ | 1 | ✅ Backfill do banco atual (DEC-016) |
| O3 | Estratégia DWG/DXF | 3/4 | 🔄 DXF viewer nativo entregue (DEC-025); conversão DWG/ODA no worker permanece em aberto |
| O4 | ~~Provedor de IA e orçamento~~ | 5 | ✅ Gateway agnóstico + Gemini (padrão) com fallback OpenAI; feature flag por organização/contrato + caps mensais e log de custo por chamada (DEC-030) |
| O5 | Gateway de pagamento | 8 | Stripe · Asaas · Pagar.me |
| O6 | Alvo de deploy | 8 | ECS Fargate + CloudFront · PaaS |
| O7 | Provedor ICP-Brasil | pós-MVP | Clicksign · D4Sign · outro |

---

## DEC-037 - Colaboracao em tempo real por contrato/documento (comentarios + presenca SSE)
- **Data:** 2026-12-22
- **Status:** aceita
- **Decisao:** a Fase 6.4 adiciona colaboracao em tempo real no contexto do documento, sem vazar dados entre contratos/organizacoes:
  1. **Modelo tenant-scoped:** `CollaborationComment` (`organizationId`, `contractId`, `documentId`, `revisionId?`, `authorId`, `body`, `status OPEN|RESOLVED`, `resolvedAt/resolvedById`) com FK para Organization/Contract/Document/Revision/User, indices por contrato/documento/revisao/autor/organizacao e `onDelete` coerente (`Cascade` para escopo documental, `SetNull` para revisao/resolvedor). Migration `20261222180000_fase6_collaboration` + politica RLS idempotente `prisma/rls/fase6_collaboration_rls.sql` (`tenant_isolation` por `contractId`/organizacao do contrato); modelo incluido em `TENANT_SCOPED_MODELS`.
  2. **Hub SSE em memoria:** `src/modules/collaboration/collaborationHub.ts` registra conexoes por `contractId`+`documentId`, calcula presenca por usuario e publica eventos apenas para conexoes do mesmo contrato/documento (`comment.created`, `comment.updated`, `comment.deleted`, `presence.updated`), com remocao defensiva de conexoes quebradas.
  3. **API autenticada (contract-scoped):** `GET /contracts/:contractId/collaboration/comments?documentId=&revisionId?`, `POST .../comments?documentId=`, `PATCH .../comments/:commentId`, `DELETE .../comments/:commentId` e `GET .../events?documentId=` (SSE). Todas exigem `verifyToken` + `requireContractMembership`; documento/revisao sao validados como pertencentes ao contrato antes da leitura/escrita/stream.
  4. **RBAC/auditoria:** leitura para membros do contrato; criacao restrita a papeis internos (`GESTOR`, `COORDENADOR`, `ENGENHEIRO`, `PLANEJADOR`, `DOC_CONTROL`); edicao/resolucao/reabertura/exclusao apenas pelo autor ou `GESTOR`. Auditoria contract-scoped (`COLLAB_COMMENT_CREATED|UPDATED|RESOLVED|REOPENED|DELETED`) via `AuditService`.
  5. **Frontend:** `CollaborationPanel` no detalhe do documento com lista de comentarios, presenca online, criacao, resolver/reabrir e excluir; hook `useCollaborationEvents` consome SSE autenticado (`Authorization: Bearer`) com reconexao exponencial (sem `EventSource` nativo por limitacao de header). O painel so habilita escrita para papeis internos (`canCollaborate`).
- **Racional:** comentarios de revisao precisam de contexto contratual e trilha auditavel; SSE com hub em memoria entrega atualizacao/presenca sem polling agressivo e sem infraestrutura adicional nesta fase; filtragem por contrato/documento + RLS + validacao de escopo impede vazamento cross-tenant.
- **Consequencia:** novos arquivos de backend (`src/modules/collaboration/*`), frontend (`ged-frontend/src/features/collaboration/*`), migration/RLS e testes (`tests/unit/collaboration*.test.ts`, `tests/integration/collaboration.test.ts`, `ged-frontend/tests/collaboration/CollaborationPanel.test.tsx`). A presenca e efemera (memoria do processo); read-receipts/threads avancadas ficam fora do escopo 6.4.

