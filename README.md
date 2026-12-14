# Bramen Docs

**Bramen Tech** · EDMS/CDE para consultorias de engenharia multidisciplinar.

O Bramen Docs é um SaaS B2B em que cada consultoria (organização assinante) administra seus próprios clientes, projetos e contratos, com portal do cliente, workflow de aprovação em estágios, GRD, MDR, auditoria e IA documental.

> **Norte vigente:** [`docs/bramen/04-ROADMAP.md`](docs/bramen/04-ROADMAP.md) e [`docs/bramen/05-DECISOES.md`](docs/bramen/05-DECISOES.md).
> Roadmaps anteriores (`docs/roadmap/*`, fases 01–14 em `docs/PROJECT-CONTEXT.md` e `AGENTS.md`) são **históricos** e não devem ser seguidos.

## Stack

| Camada | Tecnologia |
|--------|------------|
| Backend | Node.js 22 · Express 5 · TypeScript strict · Prisma 7 · PostgreSQL (Neon) |
| Storage/Fila | AWS S3 (presigned) · AWS SQS |
| Worker | Python 3.11+ · PyMuPDF (OCR/GRD) |
| Frontend | React 19 · Vite · Tailwind CSS v4 · TanStack Query/Table |
| Testes | Vitest + Supertest (integração com Postgres real) |

## Estrutura

```
.
├── src/                    # API Express (módulos DDD)
├── prisma/                 # schema + migrations + seed
├── ged-frontend/           # SPA React
├── ged-worker-python/      # worker OCR/GRD
├── tests/integration/      # testes de integração da API
├── docs/bramen/            # visão, mercado, arquitetura, roadmap e decisões
└── .github/workflows/      # CI (typecheck, testes, lint, build)
```

## Desenvolvimento local

Pré-requisitos: Node.js 22+, npm 10+, PostgreSQL acessível (Neon ou local).

```bash
# Backend
cp .env.example .env        # preencha DATABASE_URL, JWT_SECRET, etc.
npm install
npx prisma generate
npx prisma db push          # banco local/teste (migrations ainda têm drift)
npm run dev

# Frontend (outro terminal)
cd ged-frontend
cp .env.example .env        # VITE_API_URL=http://localhost:3000
npm install
npm run dev
```

> **Atenção:** não commite `.env` nem credenciais. Use `.local/` para artefatos locais (ignorado pelo Git).

## Testes e gates

```bash
npm test                    # testes de integração (Postgres real)
npx tsc --noEmit            # typecheck do backend
cd ged-frontend && npm run lint && npm run build
```

O CI em `.github/workflows/ci.yml` roda os mesmos gates. Os testes usam um Postgres efêmero do runner ou, se o secret `DATABASE_URL_TEST` existir, um banco Neon de teste.

## Processo de desenvolvimento

- Uma fase por vez, definida em `docs/bramen/04-ROADMAP.md`.
- Branch por fase (`feat/fase-N-slug`), commit convencional e push a cada etapa concluída.
- Ao fim de cada fase: evidências + pausa para aprovação antes do merge na `main`.
- Regras permanentes de engenharia: [`AGENTS.md`](AGENTS.md).

## Documentação

- [Visão e posicionamento](docs/bramen/01-VISAO.md)
- [Mercado e concorrência](docs/bramen/02-MERCADO-E-POSICIONAMENTO.md)
- [Arquitetura de tenancy](docs/bramen/03-ARQUITETURA-TENANT.md)
- [Roadmap por fases](docs/bramen/04-ROADMAP.md)
- [Registro de decisões](docs/bramen/05-DECISOES.md)
- [Contexto histórico do projeto](docs/PROJECT-CONTEXT.md)
