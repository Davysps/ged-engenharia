import 'dotenv/config';
import { prisma } from '../../src/prisma';

/**
 * Backfill da Fase 1 (ADR-010) — idempotente.
 *
 * Objetivo:
 *  - garantir uma Organization raiz para os dados legados (pré-Bramen Docs);
 *  - vincular os Clients existentes (organizationId NULL) a essa organização;
 *  - criar OrganizationMembership para os usuários internos (ORG_ADMIN para SYSADMIN,
 *    ORG_MEMBER para os demais);
 *  - garantir os Planos base (STARTER/PROFESSIONAL/ENTERPRISE) com os limites por
 *    cliente ativo / usuário interno (ADR-002).
 *
 * Pode ser executado antes e depois de `prisma db push`: enquanto a tabela
 * ClientMembership não existir, essa etapa é ignorada com aviso e o script pode
 * ser rodado novamente depois.
 */

const ORG_SLUG = process.env.BACKFILL_ORG_SLUG ?? 'organizacao-principal';
const ORG_NAME = process.env.BACKFILL_ORG_NAME ?? 'Organização Principal';

async function tableExists(name: string): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ exists: boolean }>>`
    SELECT to_regclass(${`"${name}"`}) IS NOT NULL AS "exists"
  `;
  return rows[0]?.exists === true;
}

async function columnExists(table: string, column: string): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ exists: boolean }>>`
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = ${table} AND column_name = ${column}
    ) AS "exists"
  `;
  return rows[0]?.exists === true;
}

async function main() {
  const existing = await prisma.$queryRaw<Array<{ id: number }>>`
    SELECT id FROM "Organization" WHERE slug = ${ORG_SLUG} LIMIT 1
  `;
  let organizationId = existing[0]?.id;
  if (!organizationId) {
    const inserted = await prisma.$queryRaw<Array<{ id: number }>>`
      INSERT INTO "Organization" ("nome", "slug", "updatedAt")
      VALUES (${ORG_NAME}, ${ORG_SLUG}, now())
      RETURNING id
    `;
    organizationId = inserted[0]!.id;
  }

  const attached = await prisma.$executeRaw`
    UPDATE "Client"
       SET "organizationId" = ${organizationId}
     WHERE "organizationId" IS NULL
  `;

  const plans = [
    { tier: 'STARTER' as const, nome: 'Starter', maxActiveClients: 3, maxInternalUsers: 10, maxStorageGB: 50 },
    { tier: 'PROFESSIONAL' as const, nome: 'Professional', maxActiveClients: 10, maxInternalUsers: 30, maxStorageGB: 250 },
    { tier: 'ENTERPRISE' as const, nome: 'Enterprise', maxActiveClients: 100, maxInternalUsers: 200, maxStorageGB: 1000 },
  ];

  for (const plan of plans) {
    const hasPlanLimits = await columnExists('Plan', 'maxActiveClients');
    if (!hasPlanLimits) {
      console.warn('[backfill] colunas de limites do Plan ainda não existem. Rode novamente após `prisma db push`.');
      break;
    }
    await prisma.plan.upsert({
      where: { tier: plan.tier },
      update: {
        maxActiveClients: plan.maxActiveClients,
        maxInternalUsers: plan.maxInternalUsers,
        maxStorageGB: plan.maxStorageGB,
      },
      create: {
        ...plan,
        precoMensal: 0,
        // Preços serão definidos após os pilotos (DEC-002/01-VISAO).
      },
    });
  }

  let memberships = 0;
  const hasClientMembership = await tableExists('ClientMembership');

  if (hasClientMembership) {
    const users = await prisma.user.findMany({
      where: { isClient: false },
      select: { id: true, globalRole: true },
    });

    for (const user of users) {
      await prisma.organizationMembership.upsert({
        where: {
          organizationId_userId: { organizationId, userId: user.id },
        },
        update: {},
        create: {
          organizationId,
          userId: user.id,
          role: user.globalRole === 'SYSADMIN' ? 'ORG_ADMIN' : 'ORG_MEMBER',
        },
      });
      memberships += 1;
    }
  } else {
    console.warn(
      '[backfill] ClientMembership ainda não existe. Rode novamente após `prisma db push`.'
    );
  }

  const pendingClients = await prisma.$queryRaw<Array<{ n: bigint }>>`
    SELECT count(*)::bigint AS n FROM "Client" WHERE "organizationId" IS NULL
  `;
  const externalUsers = await prisma.user.count({ where: { isClient: true } });

  console.log('[backfill] organização:', ORG_SLUG, `(id=${organizationId})`);
  console.log('[backfill] clientes vinculados agora:', attached);
  console.log('[backfill] clientes ainda sem organização:', Number(pendingClients[0]?.n ?? 0n));
  console.log('[backfill] memberships criadas/atualizadas:', memberships);
  console.log('[backfill] planos garantidos:', plans.map((p) => p.tier).join(', '));  if (externalUsers > 0) {
    console.warn(
      `[backfill] ${externalUsers} usuário(s) com isClient=true sem ClientMembership — ` +
        'vincule manualmente ao cliente correto (não há como inferir com segurança).'
    );
  }
}

main()
  .catch((err) => {
    console.error('[backfill] erro:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
