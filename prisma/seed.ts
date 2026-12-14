import { prisma } from '../src/prisma';
import bcrypt from 'bcrypt';

async function main() {
  const seedPassword = process.env.SEED_DEFAULT_PASSWORD;
  if (!seedPassword || seedPassword.length < 12) {
    throw new Error('Defina SEED_DEFAULT_PASSWORD com pelo menos 12 caracteres antes de executar o seed.');
  }
  const seedPasswordHash = await bcrypt.hash(seedPassword, 12);

  console.log('Iniciando o seed da base de dados Multi-Tenant...');

  // 1. Limpar banco para evitar duplicidades em testes (ordem das FKs)
  await prisma.auditLog.deleteMany();
  await prisma.documentLink.deleteMany();
  await prisma.timeLog.deleteMany();
  await prisma.approvalWorkflow.deleteMany();
  await prisma.transmittalItem.deleteMany();
  await prisma.transmittal.deleteMany();
  await prisma.revision.deleteMany();
  await prisma.document.deleteMany();
  await prisma.workPackage.deleteMany();
  await prisma.contractDiscipline.deleteMany();
  await prisma.contractMembership.deleteMany();
  await prisma.contract.deleteMany();
  await prisma.project.deleteMany();
  await prisma.clientMembership.deleteMany();
  await prisma.client.deleteMany();
  await prisma.subscription.deleteMany();
  await prisma.organizationInvitation.deleteMany();
  await prisma.organizationMembership.deleteMany();
  await prisma.organization.deleteMany();
  await prisma.user.deleteMany();

  // 2. Criar Organização (tenant raiz), Plano e Cliente
  const organization = await prisma.organization.create({
    data: { nome: 'Bramen Demo', slug: 'bramen-demo' },
  });

  const plan = await prisma.plan.upsert({
    where: { tier: 'STARTER' },
    update: {},
    create: {
      nome: 'Starter',
      tier: 'STARTER',
      precoMensal: 0,
      maxActiveClients: 3,
      maxInternalUsers: 10,
      maxStorageGB: 50,
    },
  });

  await prisma.subscription.create({
    data: {
      organizationId: organization.id,
      planId: plan.id,
      status: 'TRIALING',
      trialEndsAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
    },
  });

  const client = await prisma.client.create({
    data: { nome: 'Vale S.A.', cnpj: '33.592.510/0001-54', organizationId: organization.id }
  });

  const contract = await prisma.contract.create({
    data: {
      clientId: client.id,
      codigo: 'VALE-2026-ENG',
      nome: 'Expansão Mina Norte',
      descricao: 'Projeto de engenharia civil e estrutural para ampliação da planta.'
    }
  });

  // 3. Criar Usuários (Etapa 2.6: RBAC real de engenharia)
  const gestor = await prisma.user.create({
    data: { nome: 'Carla Gestora', email: 'carla@ged.com', senhaHash: seedPasswordHash, globalRole: 'USER' }
  });

  const coordenador = await prisma.user.create({
    data: { nome: 'Carlos Coordenador', email: 'carlos@ged.com', senhaHash: seedPasswordHash, globalRole: 'USER' }
  });

  const engenheiro = await prisma.user.create({
    data: { nome: 'Davy Silva', email: 'davy@ged.com', senhaHash: seedPasswordHash, globalRole: 'USER' }
  });

  const planejador = await prisma.user.create({
    data: { nome: 'Paula Planejadora', email: 'paula@ged.com', senhaHash: seedPasswordHash, globalRole: 'USER' }
  });

  // ÉPICO 10: Usuário externo (Cliente) — isClient: true para identificar ator na timeline
  const cliente = await prisma.user.create({
    data: { nome: 'Ana Cliente', email: 'ana@vale.com', senhaHash: seedPasswordHash, globalRole: 'USER', isClient: true }
  });

  // 4. Distribuir as Permissões no Contrato (RBAC — Etapa 2.6)
  // 3.1 Vínculos de organização e portal do cliente (ADR-010)
  await prisma.organizationMembership.createMany({
    data: [
      { organizationId: organization.id, userId: gestor.id, role: 'ORG_ADMIN' },
      { organizationId: organization.id, userId: coordenador.id, role: 'ORG_MEMBER' },
      { organizationId: organization.id, userId: engenheiro.id, role: 'ORG_MEMBER' },
      { organizationId: organization.id, userId: planejador.id, role: 'ORG_MEMBER' },
    ],
  });

  await prisma.clientMembership.create({
    data: { clientId: client.id, userId: cliente.id, role: 'CLIENT_REVIEWER' },
  });

  await prisma.contractMembership.createMany({
    data: [
      { userId: gestor.id, contractId: contract.id, role: 'GESTOR' },
      { userId: coordenador.id, contractId: contract.id, role: 'COORDENADOR' },
      { userId: engenheiro.id, contractId: contract.id, role: 'ENGENHEIRO' },
      { userId: planejador.id, contractId: contract.id, role: 'PLANEJADOR' },
      { userId: cliente.id, contractId: contract.id, role: 'LEITOR' },
    ]
  });

  // 5. Criar Disciplina e Pacote de Trabalho (Épico 6/7) e Documento com Revisão 0 (R0)
  const disciplina = await prisma.contractDiscipline.create({
    data: {
      contractId: contract.id,
      nome: 'Civil',
      codigo: 'CIV',
      descricao: 'Disciplina de engenharia civil e estrutural.'
    }
  });

  const pacote = await prisma.workPackage.create({
    data: {
      contractId: contract.id,
      nome: 'Galpão Principal',
      descricao: 'Pacote de obras do galpão principal.',
      dataInicio: new Date(),
      dataFim: new Date(new Date().setMonth(new Date().getMonth() + 6)),
      status: 'EM_ANDAMENTO'
    }
  });

  const doc = await prisma.document.create({
    data: {
      contractId: contract.id,
      codigoDocumento: 'VALE-CIV-PLA-001',
      titulo: 'Planta Baixa - Galpão Principal',
      contractDisciplineId: disciplina.id,
      workPackageId: pacote.id,
      createdById: engenheiro.id,
      revisions: {
        create: {
          versionLabel: 'R0',
          filePath: 'uploads/GED-mock-file.pdf',
          fileHash: 'mock-hash-1234',
          status: 'APROVADO'
        }
      }
    }
  });

  console.log('✅ Seed concluído!');
  console.log(`Cliente: ${client.nome} | Contrato: ${contract.codigo}`);
  console.log(`Documento criado: ${doc.codigoDocumento} (R0)`);
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(async () => { await prisma.$disconnect(); });
