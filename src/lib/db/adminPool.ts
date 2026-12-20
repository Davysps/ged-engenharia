import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';

/**
 * Fase 3.4 / DEC-023 — Pool administrativo (bootstrap privilegiado).
 *
 * Quando a API roda com o role de aplicação `bramen_app` (NOBYPASSRLS), as
 * políticas de RLS escondem qualquer linha sem contexto de tenant. Alguns
 * fluxos precisam descobrir QUAL é o tenant antes de poder aplicar o contexto:
 *
 *  - login/refresh/reset de senha (tabelas User/RefreshToken/PasswordResetToken
 *    não têm RLS, então continuam no pool normal);
 *  - convites do portal (token público → descobrir a organização do convite);
 *  - bootstrap de sessão: listar organizações/contratos/documentos do usuário
 *    quando a rota não traz contractId/organizationId;
 *  - criação de uma nova organização (o próprio tenant ainda não existe);
 *  - webhooks internos (worker de OCR/GRD informa apenas o ID do recurso).
 *
 * Esse pool usa `ADMIN_DATABASE_URL` (role dono/BYPASSRLS) e DEVE ser usado
 * apenas nessas consultas estreitas de resolução de escopo. A autorização e o
 * acesso aos dados continuam passando pelo client normal (`prisma`) dentro do
 * contexto de RLS.
 *
 * Em desenvolvimento/testes sem `ADMIN_DATABASE_URL`, reutiliza `DATABASE_URL`
 * (normalmente o role dono, que já ignora RLS).
 */
const appDatabaseUrl = process.env.DATABASE_URL;
const adminDatabaseUrl = process.env.ADMIN_DATABASE_URL || appDatabaseUrl;

if (!adminDatabaseUrl) {
  throw new Error('[RLS] DATABASE_URL ausente: não foi possível inicializar o pool administrativo.');
}

if (process.env.NODE_ENV === 'production' && !process.env.ADMIN_DATABASE_URL) {
  console.warn(
    '[RLS] ADMIN_DATABASE_URL não definida em produção; o pool administrativo reutilizará DATABASE_URL. ' +
      'Se DATABASE_URL apontar para o role de aplicação (NOBYPASSRLS), o bootstrap de sessão falhará.'
  );
}

const adminPool = new Pool({
  connectionString: adminDatabaseUrl,
  allowExitOnIdle: true,
});

export const adminPrisma = new PrismaClient({
  adapter: new PrismaPg(adminPool, { disposeExternalPool: true }),
});
