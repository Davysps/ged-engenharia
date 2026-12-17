import { Pool } from 'pg';
import type { PoolClient } from 'pg';
import { tenantStorage } from '../tenantContext';

/**
 * Fase 3.4 / DEC-023 — Pool de conexões sujeito ao RLS de runtime.
 *
 * O `pg.Pool` padrão reutiliza conexões entre requisições. Para que as
 * políticas de RLS (`app.organization_id`, `app.contract_id`, `app.user_id`)
 * enxerguem o contexto do tenant atual, este pool aplica as variáveis de
 * sessão no momento em que uma conexão é retirada do pool — lendo o
 * `AsyncLocalStorage` da requisição/job — e limpa as variáveis ao devolver a
 * conexão.
 *
 * Por que sessão e não `SET LOCAL`? O `SET LOCAL` só vale dentro de uma
 * transação; a maioria das queries do Prisma roda fora de transações
 * explícitas, em conexões diferentes do pool. Aplicar o contexto a cada
 * checkout (com `is_local = false`) garante que toda query herde o tenant
 * correto, e o reset no release evita vazamento entre requisições. Como
 * defesa extra, as três variáveis são sempre sobrescritas (inclusive com
 * string vazia quando não há contexto) antes de qualquer query.
 *
 * O helper `withRlsContext` (`src/lib/db/rls.ts`) continua disponível para
 * jobs/workers que precisam de uma transação única com contexto transacional.
 */

const APPLY_CONTEXT_SQL = `SELECT
  set_config('app.organization_id', $1, false),
  set_config('app.contract_id', $2, false),
  set_config('app.user_id', $3, false)`;

const RESET_CONTEXT_SQL = `SELECT
  set_config('app.organization_id', '', false),
  set_config('app.contract_id', '', false),
  set_config('app.user_id', '', false)`;

type ReleaseFn = (err?: Error | boolean) => void;

type ConnectCallback = (
  error: Error | undefined,
  client: PoolClient | undefined,
  release: ReleaseFn
) => void;

function currentRlsSettings(): [string, string, string] {
  const ctx = tenantStorage.getStore();
  return [
    ctx?.organizationId !== undefined && ctx?.organizationId !== null
      ? String(ctx.organizationId)
      : '',
    ctx?.contractId !== undefined && ctx?.contractId !== null ? String(ctx.contractId) : '',
    ctx?.userId !== undefined && ctx?.userId !== null ? String(ctx.userId) : '',
  ];
}

export class RlsPool extends Pool {
  private async applyContext(client: PoolClient): Promise<void> {
    const [organizationId, contractId, userId] = currentRlsSettings();
    await client.query(APPLY_CONTEXT_SQL, [organizationId, contractId, userId]);
  }

  private wrapRelease(client: PoolClient, originalRelease: ReleaseFn): ReleaseFn {
    let released = false;
    const wrappedRelease: ReleaseFn = (err?: Error | boolean): void => {
      if (released) {
        // Repassa para o pg, que acusa double-release da forma padrão.
        originalRelease(err);
        return;
      }
      released = true;

      if (err) {
        // Conexão com erro/descartada: não devolve ao pool.
        originalRelease(err);
        return;
      }

      client.query(RESET_CONTEXT_SQL, (resetError) => {
        if (resetError) {
          // Se o reset falhar, destrói a conexão em vez de devolvê-la com
          // contexto residual.
          originalRelease(resetError);
          return;
        }
        originalRelease();
      });
    };
    return wrappedRelease;
  }

  connect(): Promise<PoolClient>;
  connect(callback: ConnectCallback): void;
  connect(callback?: ConnectCallback): Promise<PoolClient> | void {
    if (callback) {
      super.connect((error, client, release) => {
        if (error || !client) {
          callback(error, client, release as ReleaseFn);
          return;
        }
        const originalRelease = (release ?? client.release) as ReleaseFn;
        this.applyContext(client)
          .then(() => {
            const wrappedRelease = this.wrapRelease(client, originalRelease);
            client.release = wrappedRelease as PoolClient['release'];
            callback(undefined, client, wrappedRelease);
          })
          .catch((applyError: Error) => {
            originalRelease(applyError);
            callback(applyError, undefined, () => undefined);
          });
      });
      return;
    }

    return (async () => {
      const client = await super.connect();
      try {
        await this.applyContext(client);
      } catch (applyError) {
        client.release(applyError as Error);
        throw applyError;
      }
      const originalRelease = client.release.bind(client) as ReleaseFn;
      client.release = this.wrapRelease(client, originalRelease) as PoolClient['release'];
      return client;
    })();
  }
}
