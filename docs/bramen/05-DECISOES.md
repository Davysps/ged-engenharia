# Bramen Docs — Registro de Decisões

> Formato inspirado em ADR. Toda decisão que muda arquitetura, produto ou processo entra aqui.
> **Status:** `aceita` · `em avaliação` · `substituída`.
> Última atualização: 2026-12-14.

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

---

## Decisões abertas (resolver antes da fase indicada)

| # | Decisão | Fase | Opções |
|---|---|---|---|
| O1 | ~~Provedor de e-mail transacional~~ | 1/4 | ✅ AWS SES (DEC-015; Resend como fallback pela mesma interface) |
| O2 | ~~Dados legados a migrar~~ | 1 | ✅ Backfill do banco atual (DEC-016) |
| O3 | Estratégia DWG/DXF | 3 | PDF plotado · DXF viewer · conversão ODA no worker |
| O4 | Provedor de IA e orçamento | 5 | OpenAI · Gemini · Azure · chave do cliente |
| O5 | Gateway de pagamento | 8 | Stripe · Asaas · Pagar.me |
| O6 | Alvo de deploy | 8 | ECS Fargate + CloudFront · PaaS |
| O7 | Provedor ICP-Brasil | pós-MVP | Clicksign · D4Sign · outro |
