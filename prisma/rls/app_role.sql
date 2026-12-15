-- Fase 1B / DEC-021 — role de aplicação sujeito ao RLS.
--
-- Execute este script UMA VEZ por ambiente (staging/produção) com um usuário
-- administrador do banco. Ele NÃO roda nas migrations porque depende de senha
-- e de privilégios administrativos.
--
-- Depois, aponte o `DATABASE_URL` da API para `bramen_app`. A partir daí toda
-- query passa pelas políticas de `20261215130000_rls_tenant_isolation`.
--
-- Pré-requisitos da aplicação (obrigatórios antes de trocar o role):
--   1. Rotas autenticadas devem definir `app.organization_id` / `app.contract_id`
--      na conexão (ver `src/lib/db/rls.ts`).
--   2. Workers/jobs devem usar `withRlsContext`.
--   3. O login (antes de existir organização ativa) precisa de um caminho
--      privilegiado para ler `User`/`OrganizationMembership` — hoje isso é
--      feito pelo role dono. Mantenha um pool administrativo separado para o
--      bootstrap de sessão até a Fase 3.
--
-- Substitua a senha por um segredo do AWS Secrets Manager.

-- 1) Role de login, sem BYPASSRLS e sem ownership das tabelas.
CREATE ROLE bramen_app LOGIN PASSWORD 'SUBSTITUA_PELA_SENHA_DO_SECRETS_MANAGER' NOBYPASSRLS;

-- 2) Privilégios mínimos de DML (sem DDL).
GRANT USAGE ON SCHEMA public TO bramen_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO bramen_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO bramen_app;

-- 3) Objetos criados por migrations futuras também ficam acessíveis.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO bramen_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO bramen_app;

-- 4) Verificação: precisa retornar rolsuper = false e rolbypassrls = false.
-- SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'bramen_app';
