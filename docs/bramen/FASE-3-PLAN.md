# Fase 3 — Document Control 2.0: Plano de Implementação

> Baseado no roadmap em `docs/bramen/04-ROADMAP.md` (Fase 3) e decisões em `05-DECISOES.md`.
> Duração estimada: 8–12 dias. Entregas incrementais com commit/push a cada etapa.

---

## 1. Escopo da Fase 3 (Roadmap)

| Item | Descrição | Status |
|------|-----------|--------|
| **Tipos de documento + schema de metadados** | CRUD de tipos, validação dinâmica por contrato | 🔄 Planejado |
| **Numeração configurável** | Padrões por tipo/contrato (ex: `DISC-PROJ-####`) | 🔄 Planejado |
| **ISO 19650** | `informationState`, `suitabilityCode`, `classification` em Revision | 🔄 Planejado |
| **Formatos A0–A4 + A1 eq.** | Campo `format` + validação de tamanho | 🔄 Planejado |
| **Upload presigned SHA-256** | Já existe; adicionar páginas, check-in/out, Office→PDF, thumbnails | 🔄 Parcial |
| **Viewer PDF.js + DXF** | Frontend: viewer nativo, markup/redlining, comparação revs | 🔄 Planejado |
| **MDR 2.0** | Import/export, busca full-text PT-BR | 🔄 Parcial |

---

## 2. Escopo Operacional (Pré-requisito de Staging)

| Item | Descrição | Status |
|------|-----------|--------|
| **RLS em runtime** | Trocar `DATABASE_URL` para role `bramen_app` (NOBYPASSRLS) | ✅ Concluído |
| **Middleware RLS context** | Definir `app.organization_id`/`app.contract_id` via `set_config` no checkout (RlsPool) + `SET LOCAL` (withRlsContext) | ✅ Concluído |
| **Pool admin para login** | Pool privilegiado (`adminPrisma` via `ADMIN_DATABASE_URL`) para bootstrap (User/memberships antes de org ativa) | ✅ Concluído |
| **Workers com RLS** | `withRlsContext` em todos os workers (OCR, GRD, webhook) | ✅ Concluído (workers usam pool normal + RlsPool) |

---

## 3. Modelo de Dados — Alterações Necessárias

### 3.1 Novos Enums
```prisma
enum DocumentFormat {
  A0   // 841x1189
  A1   // 594x841
  A2   // 420x594
  A3   // 297x420
  A4   // 210x297
  A1_EQ // A1 equivalente (594x841 mm plotado)
  OUTRO
}

enum InformationState {        // ISO 19650
  WIP          // Work in Progress
  SHARED       // Shared
  PUBLISHED    // Published
  ARCHIVED     // Archived
}

enum SuitabilityCode {        // ISO 19650
  S0           // Status undefined
  S1           // For coordination
  S2           // For information
  S3           // For review and comment
  S4           // For construction
  S5           // For manufacture
  S6           // For handover
  S7           // For operation
}
```

### 3.2 Novos Models
```prisma
model DocumentType {
  id            Int    @id @default(autoincrement())
  contract      Contract @relation(fields: [contractId], references: [id])
  contractId    Int
  nome          String  // Ex: "Planta", "Isométrico", "Especificação"
  codigo        String  // Prefixo curto: "PLT", "ISO", "ESP"
  descricao     String?
  numberingPattern String // Ex: "{DISC}-{PROJ}-{SEQ:04d}"
  format        DocumentFormat @default(A4)
  metadataSchema Json?   // Zod/JSON Schema para validação dinâmica
  isActive      Boolean @default(true)
  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt

  @@unique([contractId, codigo])
  @@index([contractId])
}

model DocumentTypeField {
  id           Int    @id @default(autoincrement())
  documentType DocumentType @relation(fields: [documentTypeId], references: [id], onDelete: Cascade)
  documentTypeId Int
  nome         String  // Ex: "Área", "Sistema", "Classificação"
  key          String  // Chave no JSON: "area", "sistema", "classificacao"
  tipo         String  // "string" | "number" | "boolean" | "enum" | "date"
  obrigatorio  Boolean @default(false)
  opcoes       String[]? // Para enum
  ordem        Int     @default(0)
  createdAt    DateTime @default(now())
  updatedAt    DateTime @updatedAt
}
```

### 3.3 Campos Adicionais em Models Existentes
```prisma
model Revision {
  // ... campos existentes ...
  
  // ISO 19650 (DEC-012)
  informationState  InformationState?  @default(WIP)
  suitabilityCode   SuitabilityCode?   @default(S1)
  classification    String?            // Ex: "PÚBLICO", "RESTRITO", "CONFIDENCIAL"
  
  // Formato físico
  format            DocumentFormat?    @default(A4)
  
  // Upload avançado
  pageCount         Int?
  thumbnailUrl      String?
  originalFileName  String?
  
  // Check-in/Check-out
  checkedOutById    Int?
  checkedOutAt      DateTime?
  checkedOutBy      User?              @relation("CheckedOutRevisions", fields: [checkedOutById], references: [id])
  
  // Conversão Office→PDF
  convertedFrom     String?            // Ex: "docx", "xlsx", "dwg"
}
```

---

## 4. Etapas de Implementação

### Etapa 3.1 — Schema & Migration (1-2 dias) ✅
- [x] Adicionar enums e models no `schema.prisma`
- [x] Criar migration `20261215220731_fase3_document_control`
- [x] Adicionar políticas RLS para novas tabelas (`DocumentType`, `DocumentTypeField`) — `20261216090000_fase3_rls_document_types`
- [x] Testar migration em banco vazio (`prisma migrate dev`) — validada no CI (`Migrations (banco vazio)`)

### Etapa 3.2 — Backend: Document Types CRUD (1-2 dias) ✅
- [x] `documentType.schemas.ts` (Zod)
- [x] `documentType.service.ts` (CRUD + validação de numberingPattern)
- [x] `documentType.controller.ts` + routes
- [x] Middleware de validação de membership no contrato
- [x] Testes de integração (isolamento cross-tenant)

### Etapa 3.3 — Backend: Revision Enhancements (1-2 dias) ✅
- [x] Atualizar `uploadDocumentSchema` / `uploadRevisionSchema` com novos campos ISO 19650, formato e upload avançado
- [x] Atualizar `document.controller.ts` / `document.service.ts` para popular campos ISO 19650 (com defaults `WIP`/`S1`/formato herdado do tipo/A4) e expor `documentType` no detalhe/listagem
- [x] Implementar numeração automática baseada em `DocumentType.numberingPattern` (`{DISC}`, `{PROJ}`, `{TIPO}`, `{SEQ}`, `{SEQ:0Nd}`; sequência por tipo+contexto e checagem de colisão)
- [x] Validação dinâmica de `Document.metadata` contra os `DocumentTypeField` (obrigatórios, tipos, enum, chaves desconhecidas) + migration `20261216100000_fase3_document_type_link` (`Document.documentTypeId` ON DELETE RESTRICT)
- [x] Implementar check-in/check-out (`POST /documents/:id/revisions/:revId/checkout|checkin`) com lock exclusivo na revisão mais recente editável, bloqueio de upload/correção por outro usuário, RBAC e auditoria (`REVISION_CHECKOUT`/`REVISION_CHECKIN`); remoção de tipo em uso retorna `409 DOCUMENT_TYPE_IN_USE`
- [x] Testes: unitários de numeração/metadados, integração `document_control.test.ts` (7 testes, isolamento cross-tenant/BAC negativos); suíte backend completa 21 arquivos / 147 testes verdes; cobertura dos arquivos novos ≥ 85%

### Etapa 3.4 — RLS Runtime Enablement (1-2 dias) — **CRÍTICO PARA STAGING** ✅
- [x] Criar pool administrativo separado (`src/lib/db/adminPool.ts`) + `adminBootstrap.ts` helpers
- [x] `RlsPool` aplica contexto de tenant no checkout via `set_config(..., false)` lendo `tenantStorage` em ALS; reset no release (`RESET_CONTEXT_SQL`); erro no reset → conexão destruída
- [x] `withRlsContext` (`SET LOCAL`) mantido para jobs/workers
- [x] `adminPrisma` (`ADMIN_DATABASE_URL ?? DATABASE_URL`) apenas para bootstrap estreito de escopo; autorização/dados sempre por `prisma` sob RLS
- [x] `PrismaPg` criado com `{ disposeExternalPool: true }` em `src/prisma.ts` e `src/lib/db/adminPool.ts`
- [x] `verifyToken` + middlewares de escopo (`requireContractMembership`, `requireDocumentMembership`, `requireDocumentMembershipOrClient`, `requireOrganizationMembership`) resolvem escopo via `adminBootstrap` e validam membership/`next()` em `runWithTenant`
- [x] Controllers de approvals/projects/timesheets/documents/transmittals, services de clients/invitations/contracts/organizations/portal atualizados
- [x] Script `scripts/setup-rls-role.ts` idempotente (role `bramen_app` LOGIN NOBYPASSRLS, grants DML/sequences, verifica `rolsuper=false`/`rolbypassrls=false`); npm script `rls:setup-role`; `.env.example` atualizado
- [x] **Bug crítico corrigido**: `runWithTenant` reescrito para ser ALS-safe — hooks de query do Prisma (`$allOperations`) rodam LAZY (no `then`/`await`, não na chamada do delegate); nova implementação: `tenantStorage.run(ctx, async () => fn()) as Promise<Awaited<T>>` — a adoção da PrismaPromise ocorre dentro do contexto, garantindo injeção da extensão E `set_config` do RlsPool com contexto correto. Validado empiricamente com probes; suíte completa verde.
- [x] Testes de integração RLS: `tests/integration/rls_runtime.test.ts` com swap REAL de role NOBYPASSRLS (fase 1: owner + seed + provisiona role efêmera; fase 2: reimport dinâmico + testes HTTP positivos/negativos + RLS fail-closed direto no Prisma); 46 testes passam
- [x] Testes unitários de cobertura: `tests/unit/auth-middleware-errors.test.ts` (31 testes, branches de erro); suíte completa 23 arquivos / 224 testes + 1 skipped, verde

### Etapa 3.5 — Frontend: Document Types UI (2-3 dias)
- [ ] Página de gestão de tipos de documento (listar, criar, editar, excluir)
- [ ] Editor de `numberingPattern` com preview
- [ ] Editor de `metadataSchema` (JSON Schema builder ou textarea validado)
- [ ] Integração no fluxo de criação de documento (selecionar tipo)
- [ ] Testes Vitest + RTL

### Etapa 3.6 — Frontend: Viewer & MDR 2.0 (2-3 dias)
- [ ] Integrar PDF.js viewer (substituir/expandir `DocumentViewer.tsx`)
- [ ] Suporte a DXF (three.js ou viewer especializado)
- [ ] Markup/redlining básico (anotações sobre PDF)
- [ ] Comparação de revisões (texto: diff; visual: overlay)
- [ ] MDR import/export aprimorado (mapear colunas do Excel para campos)
- [ ] Busca full-text PT-BR (já usa `extractedText` do worker)

---

## 5. Dependências Técnicas

| Dependência | Uso | Status |
|-------------|-----|--------|
| `pdfjs-dist` | PDF viewer | ⬜ Instalar |
| `three.js` + `dxf-parser` | DXF viewer | ⬜ Instalar |
| `diff` / `diff-match-patch` | Comparação de texto | ⬜ Instalar |
| `zod-to-json-schema` | Metadata schema validation | ⬜ Instalar |

---

## 6. Critérios de Aceitação (Gate da Fase 3)

1. **Schema**: Migration roda limpo em banco vazio; RLS policies cobrem novas tabelas
2. **API**: CRUD de DocumentType + campos ISO 19650 em Revision; 100% rotas com teste negativo de tenant
3. **RLS Runtime**: Suite `rls_policies` passa com role `NOBYPASSRLS`; middleware define contexto por transação
4. **Frontend**: Gestão de tipos, viewer PDF/DXF, MDR import/export, busca full-text — build/lint/testes verdes
5. **CI**: Pipeline completo (backend + frontend) verde no GitHub Actions

---

## 7. Próximos Passos Imediatos

1. **Criar branch** `feat/fase-3-document-control` ✅ (feito)
2. **Etapa 3.1**: Atualizar `schema.prisma` + gerar migration ✅ (feito — `174a4c7` + complemento RLS `c9e2d5a`)
3. **Etapa 3.2**: Backend Document Types CRUD ✅ (feito — `c781d11`)
4. **Etapa 3.3**: Backend Revision Enhancements ✅ (feito)
5. **Etapa 3.4**: RLS Runtime Enablement ✅ (concluída — commit pendente)
6. **Etapa 3.5**: Frontend: Document Types UI (próxima)
7. **Etapa 3.6**: Frontend: Viewer & MDR 2.0
8. **Commit + push** de cada etapa + CI verde