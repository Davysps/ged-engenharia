# Changelog

Alterações relevantes do GED Engenharia e, a partir de 2026-12-14, do Bramen Docs (Bramen Tech).

## Não lançado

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
