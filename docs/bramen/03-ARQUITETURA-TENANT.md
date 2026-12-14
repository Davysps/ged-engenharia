# Bramen Docs — Arquitetura de Tenancy e Domínio

> Documento vivo. Última atualização: 2026-12-14.
> Substitui as decisões de tenancy descritas em `docs/architecture/current-state.md` e `target-state.md`
> **apenas no que conflitar** com este documento.

---

## 1. Modelo em uma imagem

```
Organization  (cliente pagante do Bramen Docs = consultoria)   <- TENANT RAIZ
├── OrganizationMembership / OrganizationInvitation / Subscription / Branding
└── Client  (cliente da consultoria)                            <- FRONTEIRA DE PRIVACIDADE
    ├── ClientMembership  (usuários do portal do cliente)
    └── Project
        └── Contract  (unidade operacional)
            ├── ContractDiscipline
            ├── ContractMembership  (roles internos)
            ├── DocumentType / NumberingScheme
            ├── Document → Revision → ApprovalWorkflow / Annotation / Signature
            ├── Transmittal (GRD) → TransmittalItem / Recipient / Event
            ├── WorkPackage, TimeLog, DocumentLink
            └── AuditLog
```

**Regra de ouro:** nenhum dado operacional existe fora de uma `Organization`. O `Client` é a fronteira
que separa o que um cliente externo pode ver.

## 2. Papéis

| Escopo | Papel | Pode |
|---|---|---|
| Organização | `ORG_ADMIN` | Administrar organização, clientes, usuários, planos e configurações |
| Organização | `ORG_MEMBER` | Trabalhar nos contratos em que tiver papel de contrato |
| Organização | `ORG_BILLING` | Ver assinatura, faturas e uso |
| Contrato | `GESTOR` | Tudo no contrato, incluindo gestão de membros |
| Contrato | `COORDENADOR` | Criar, aprovar e gerenciar documentos do contrato |
| Contrato | `ENGENHEIRO` | Verificar tecnicamente, comentar, apontar horas |
| Contrato | `DOC_CONTROL` *(novo)* | MDR, GRD, numeração, prazos, importação/exportação e distribuição |
| Contrato | `PLANEJADOR` | Pacotes de trabalho, progresso, planejamento |
| Contrato | `LEITOR` | Visualizar e baixar |
| Portal do cliente | `CLIENT_ADMIN` | Administrar usuários do próprio cliente |
| Portal do cliente | `CLIENT_REVIEWER` | Revisar, comentar, aprovar/reprovar GRDs e revisões |
| Portal do cliente | `CLIENT_VIEWER` | Visualizar e baixar o que foi emitido |

**Legado:** `User.isClient` deixa de ser a fonte de verdade. O vínculo passa a ser `ClientMembership`.
A migração será feita com backfill e feature flag.

## 3. Isolamento (defesa em profundidade)

1. **Contexto validado no servidor.** `organizationId` nunca é confiado do header/query/body. O middleware
   resolve a organização ativa e valida `OrganizationMembership` antes de qualquer query.
2. **Cliente externo resolvido por vínculo.** O `clientId` de um usuário do portal vem de `ClientMembership`,
   nunca do request.
3. **Prisma Extension.** Filtra automaticamente `organizationId`/`clientId` em modelos tenant-scoped.
4. **PostgreSQL RLS.** Policies em todas as tabelas tenant-scoped, com
   `set_config('app.current_org_id', ..., true)` por transação. A aplicação usa um role sem `BYPASSRLS`.
   Feature flag `RLS_ENFORCEMENT` para ativação gradual.
5. **Testes negativos obrigatórios.** Consultoria A não lê/edita B; usuário do cliente X não lê Y nem dados internos.
   Toda rota nova precisa de teste de isolamento.

## 4. Limites de plano (modelo decidido)

`Plan` passa a ter:

| Campo | Significado |
|---|---|
| `maxActiveClients` | Quantidade de clientes ativos na organização |
| `maxInternalUsers` | Usuários internos (não conta portal do cliente) |
| `maxStorageGB` | Armazenamento |
| `maxPortalUsers` | Ilimitado (`null`), por decisão de produto |
| `maxContracts` | Legado; descontinuado |

Quotas são validadas no servidor antes da escrita (clientes, usuários, storage) e expostas na UI de planos.

## 5. Mapa de módulos (alvo)

```
src/
├── middlewares/
│   ├── auth.middleware.ts          # JWT + contexto
│   └── tenant.middleware.ts        # requireOrganization / requireClientAccess / requireContractAccess
├── modules/
│   ├── auth/                       # login, refresh, reset, convites
│   ├── organizations/              # organização, membros, branding
│   ├── clients/                    # clientes da consultoria + ClientMembership
│   ├── projects/                   # projetos do cliente
│   ├── contracts/                  # contratos, membros, configurações
│   ├── documents/                  # documentos, revisões, numeração, metadados
│   ├── approvals/                  # workflow configurável + gatekeepers
│   ├── transmittals/               # GRD 2.0, destinatários, acknowledgment
│   ├── mdr/                        # registro mestre, import/export
│   ├── annotations/                # markup/redlining
│   ├── planning/                   # pacotes de trabalho
│   ├── timesheets/                 # apontamento de horas
│   ├── audit/                      # trilha imutável
│   ├── notifications/              # e-mail, in-app, SSE
│   ├── ai/                         # gateway, extração, RAG, pré-flight
│   └── billing/                    # planos, assinatura, faturas
├── lib/tenantContext.ts
└── prisma.ts
```

## 6. Regras de evolução do schema

1. Toda migration é versionada em `prisma/migrations` e revisada.
2. Backfill de dados legados é **idempotente**, com `--dry-run` por padrão e backup antes.
3. Nada de `organizationId` opcional em entidades operacionais após a Fase 1.
4. Revisão publicada é imutável: nunca sobrescrever `filePath`, `fileHash`, `versionLabel`, `status`
   de revisão aprovada/rejeitada. Correções geram nova revisão ou substituição controlada.
5. `AuditLog` é append-only (`CREATE` only).
6. Índices e RLS entram em migrations separadas, com feature flag e testes.
7. `pgvector` será habilitado no Neon para a busca semântica (Fase 5).

## 7. Dívidas estruturais conhecidas (Fase 1 em andamento)

- Não existe CRUD de `Client`, `Project` ou `Contract`; o frontend só lista o que já existe (1A.2).
- Prisma Extension filtra `Client` por organização, mas `findUnique/include` ainda pode atravessar relações
  sem filtro; validação central de membership entra no middleware de tenant (1A.2).
- Validação de membership duplicada em vários services — será centralizada em 1A.2.
- `User.isClient` segue como flag legada; `ClientMembership` já existe no schema e no backfill, mas a
  autorização ainda não a consulta (1B).
- Sem RLS, sem refresh token, sem reset de senha, sem e-mail transacional (1B/4).
- Banco de desenvolvimento usa `db push`; a migration catch-up já reproduz o schema em banco vazio e o CI
  valida isso no job `Migrations`. Baseline definitivo fica para o fim da Fase 1.
