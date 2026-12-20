import 'dotenv/config';
import { Client } from 'pg';

/**
 * Fase 3.4 / DEC-023 — provisiona o role de aplicação `bramen_app`.
 *
 * Equivale ao `prisma/rls/app_role.sql`, porém idempotente e com a senha
 * fornecida via variável de ambiente (nunca em texto no repositório).
 *
 * Uso:
 *   APP_DB_PASSWORD='<segredo forte>' npx ts-node --transpile-only scripts/setup-rls-role.ts
 *
 * Conexão administrativa: usa `ADMIN_DATABASE_URL` (role dono/BYPASSRLS) ou,
 * na ausência, `DATABASE_URL` (apenas dev/local).
 */

const APP_ROLE = 'bramen_app';

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

async function main(): Promise<void> {
  const adminUrl = process.env.ADMIN_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!adminUrl) {
    fail('Defina ADMIN_DATABASE_URL (role dono/BYPASSRLS) ou DATABASE_URL para executar o setup do role.');
  }

  const password = process.env.APP_DB_PASSWORD;
  if (!password || password.length < 12) {
    fail('Defina APP_DB_PASSWORD com pelo menos 12 caracteres (senha do role bramen_app).');
  }

  const client = new Client({ connectionString: adminUrl });
  await client.connect();

  try {
    const exists = await client.query<{ exists: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = $1) AS exists`,
      [APP_ROLE]
    );

    const statement = exists.rows[0]?.exists
      ? await client.query<{ stmt: string }>(
          `SELECT format('ALTER ROLE %I LOGIN PASSWORD %L NOBYPASSRLS', $1, $2) AS stmt`,
          [APP_ROLE, password]
        )
      : await client.query<{ stmt: string }>(
          `SELECT format('CREATE ROLE %I LOGIN PASSWORD %L NOBYPASSRLS', $1, $2) AS stmt`,
          [APP_ROLE, password]
        );

    const ddl = statement.rows[0]?.stmt;
    if (!ddl) fail('Não foi possível montar o comando de criação do role.');
    await client.query(ddl);
    await client.query(`ALTER ROLE ${APP_ROLE} NOBYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE`);

    await client.query('BEGIN');
    try {
      await client.query(`GRANT USAGE ON SCHEMA public TO ${APP_ROLE}`);
      await client.query(
        `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${APP_ROLE}`
      );
      await client.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APP_ROLE}`);
      await client.query(
        `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${APP_ROLE}`
      );
      await client.query(
        `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${APP_ROLE}`
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }

    const check = await client.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
      `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = $1`,
      [APP_ROLE]
    );
    const role = check.rows[0];
    if (!role || role.rolsuper || role.rolbypassrls) {
      fail('Verificação falhou: bramen_app precisa ter rolsuper = false e rolbypassrls = false.');
    }

    console.log('Role bramen_app provisionado com sucesso (LOGIN, NOBYPASSRLS, sem ownership).');
    console.log('Aponte DATABASE_URL da API para conectar como bramen_app.');
    console.log('Mantenha ADMIN_DATABASE_URL com um role dono/BYPASSRLS para o bootstrap de escopo.');
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  console.error(
    'Falha ao provisionar o role bramen_app:',
    error instanceof Error ? error.message : 'erro desconhecido'
  );
  process.exitCode = 1;
});
