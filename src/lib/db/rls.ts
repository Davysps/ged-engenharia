import { prisma } from '../../prisma';

/**
 * Contexto de isolamento aplicado no PostgreSQL (DEC-021).
 *
 * As políticas de RLS criadas em `20261215130000_rls_tenant_isolation` leem
 * estas variáveis de sessão. Elas são definidas com `set_config(..., true)`
 * (equivalente a `SET LOCAL`), portanto valem apenas dentro da transação e não
 * vazam para outras requisições que reutilizem a conexão do pool.
 */
export interface RlsContext {
  organizationId?: number | null;
  contractId?: number | null;
  userId?: number | null;
}

/**
 * Cliente transacional do Prisma já com as extensões da aplicação.
 * (Equivalente a `Prisma.TransactionClient`, mas derivado da instância real.)
 */
export type RlsTransaction = Omit<
  typeof prisma,
  '$connect' | '$disconnect' | '$on' | '$transaction' | '$extends'
>;

function toSetting(value: number | null | undefined): string | null {
  return value === null || value === undefined ? null : String(value);
}

/**
 * Executa `fn` dentro de uma transação com o contexto de tenant aplicado.
 *
 * Use este helper em qualquer acesso que rode fora do ciclo de requisição
 * autenticada (workers, jobs, scripts) quando o `DATABASE_URL` apontar para o
 * role de aplicação sem BYPASSRLS. Sem contexto, as políticas retornam zero
 * linhas por design.
 */
export async function withRlsContext<T>(
  context: RlsContext,
  fn: (tx: RlsTransaction) => Promise<T>
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT
      set_config('app.organization_id', ${toSetting(context.organizationId)}::text, true),
      set_config('app.contract_id', ${toSetting(context.contractId)}::text, true),
      set_config('app.user_id', ${toSetting(context.userId)}::text, true)`;
    return fn(tx);
  });
}
