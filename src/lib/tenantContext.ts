import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Contexto assíncrono da requisição (Etapa 2.2 — Isolamento Multi-Tenant).
 *
 * No nosso modelo, a unidade isolada (tenant) é o CONTRATO. Não existe uma
 * coluna `tenantId`: o identificador do tenant é o `contractId`, presente
 * nas tabelas que pertencem a um contrato (Document, Transmittal,
 * WorkPackage, ContractDiscipline, ContractMembership, AuditLog).
 *
 * Como um usuário pode ser membro de VÁRIOS contratos, o tenant ativo de
 * uma requisição NÃO vem do JWT (que carrega apenas userId/globalRole) e sim
 * da própria requisição — query string (`?contractId=`), rota
 * (`/contracts/:contractId/...`) ou body. O AsyncLocalStorage propaga esse
 * contexto por toda a cadeia de operações assíncronas da requisição,
 * permitindo que a extensão do Prisma injete o filtro automaticamente.
 */
export interface TenantContext {
  userId?: number;
  contractId?: number;
  organizationId?: number;
}

export const tenantStorage = new AsyncLocalStorage<TenantContext>();

/** Retorna o contexto completo do tenant ativo (ou undefined fora de uma requisição). */
export function getTenantContext(): TenantContext | undefined {
  return tenantStorage.getStore();
}

/** ID do usuário autenticado ativo na requisição. */
export function getTenantUserId(): number | undefined {
  return getTenantContext()?.userId;
}

/** ID do contrato (tenant) ativo na requisição. */
export function getTenantContractId(): number | undefined {
  return getTenantContext()?.contractId;
}

/** ID da organização (tenant corporativo) ativo na requisição. */
export function getTenantOrganizationId(): number | undefined {
  return getTenantContext()?.organizationId;
}

/**
 * Executa uma função dentro do contexto de tenant informado.
 * O middleware de autenticação usa este helper para envolver o `next()` do
 * Express, garantindo que o handler e todas as suas queries herdaram o
 * contexto via AsyncLocalStorage.
 *
 * IMPORTANTE (Fase 3.4): os hooks de query do Prisma (`$allOperations`) são
 * executados de forma LAZY — no momento em que a promise da query é
 * aguardada (`then`), não quando o delegate é chamado. Um callback síncrono
 * que apenas retorna a PrismaPromise faria o hook rodar FORA do contexto
 * ALS (depois que `tenantStorage.run` já terminou), desativando a injeção
 * automática de tenant e o `set_config` do RlsPool. Por isso o resultado de
 * `fn` é sempre adotado dentro de uma promise nativa criada AQUI DENTRO do
 * contexto — garantindo que a cadeia da query (hook + checkout do pool)
 * herde o AsyncLocalStorage correto, independentemente do estilo do caller.
 */
export function runWithTenant<T>(ctx: TenantContext, fn: () => T): Promise<Awaited<T>> {
  // A promise nativa criada dentro de `run` achata T (Awaited) e garante que a
  // adoção da PrismaPromise — onde o hook de query é executado — ocorra ainda
  // dentro do AsyncLocalStorage. O cast é seguro: o runtime já achata T.
  return tenantStorage.run(ctx, async () => fn()) as Promise<Awaited<T>>;
}