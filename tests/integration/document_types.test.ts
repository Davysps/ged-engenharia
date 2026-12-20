import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { createApp } from '../../src/app';
import { prisma } from '../../src/prisma';
import { purgeOrganizationsBySlugPrefix, purgeUsersByEmailPrefix } from '../helpers/testData';

describe('Document Types API — Document Control 2.0 (Fase 3.2)', () => {
  const app = createApp();
  const secret = process.env.JWT_SECRET || 'test_jwt_secret_12345';
  const ORG_PREFIX = 'org-doctype-';
  const USER_PREFIX = 'doctype-';

  let contractAId: number;
  let contractBId: number;

  let gestorAToken: string;
  let docControlAToken: string;
  let leitorAToken: string;
  let gestorBToken: string;

  let typeAId: number;
  let typeBId: number;

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    await purgeOrganizationsBySlugPrefix(ORG_PREFIX);
    await purgeUsersByEmailPrefix(USER_PREFIX);

    const senhaHash = await bcrypt.hash('Senha123!', 10);
    const suffix = Date.now();

    const createUser = async (label: string, role: 'USER' = 'USER') => {
      const user = await prisma.user.create({
        data: {
          nome: `DocType ${label}`,
          email: `${USER_PREFIX}${label}-${suffix}@exemplo.com`,
          senhaHash,
          globalRole: role,
        },
      });
      return {
        user,
        token: jwt.sign({ userId: user.id, globalRole: 'USER' }, secret),
      };
    };

    const gestorA = await createUser('gestor-a');
    const docControlA = await createUser('doccontrol-a');
    const leitorA = await createUser('leitor-a');
    const gestorB = await createUser('gestor-b');

    gestorAToken = gestorA.token;
    docControlAToken = docControlA.token;
    leitorAToken = leitorA.token;
    gestorBToken = gestorB.token;

    const orgA = await prisma.organization.create({
      data: { nome: 'Organizacao DocType A', slug: `${ORG_PREFIX}a-${suffix}` },
    });
    const orgB = await prisma.organization.create({
      data: { nome: 'Organizacao DocType B', slug: `${ORG_PREFIX}b-${suffix}` },
    });

    const clientA = await prisma.client.create({
      data: { nome: 'Cliente DocType A', organizationId: orgA.id },
    });
    const clientB = await prisma.client.create({
      data: { nome: 'Cliente DocType B', organizationId: orgB.id },
    });

    const contractA = await prisma.contract.create({
      data: {
        nome: 'Contrato DocType A',
        codigo: `DT-A-${suffix}`,
        clientId: clientA.id,
        memberships: {
          create: [
            { userId: gestorA.user.id, role: 'GESTOR' },
            { userId: docControlA.user.id, role: 'DOC_CONTROL' },
            { userId: leitorA.user.id, role: 'LEITOR' },
          ],
        },
      },
    });
    contractAId = contractA.id;

    const contractB = await prisma.contract.create({
      data: {
        nome: 'Contrato DocType B',
        codigo: `DT-B-${suffix}`,
        clientId: clientB.id,
        memberships: { create: [{ userId: gestorB.user.id, role: 'GESTOR' }] },
      },
    });
    contractBId = contractB.id;
  });

  afterAll(async () => {
    await purgeOrganizationsBySlugPrefix(ORG_PREFIX);
    await purgeUsersByEmailPrefix(USER_PREFIX);
  });

  it('exige autenticação, contractId e membership no contrato', async () => {
    const noAuth = await request(app).get(`/document-types?contractId=${contractAId}`);
    expect(noAuth.status).toBe(401);

    const noContract = await request(app)
      .get('/document-types')
      .set(auth(gestorAToken));
    expect(noContract.status).toBe(400);

    const invalidContract = await request(app)
      .get('/document-types?contractId=abc')
      .set(auth(gestorAToken));
    expect(invalidContract.status).toBe(400);

    const outsider = await request(app)
      .get(`/document-types?contractId=${contractAId}`)
      .set(auth(gestorBToken));
    expect(outsider.status).toBe(403);

    const outsiderCreate = await request(app)
      .post(`/document-types?contractId=${contractAId}`)
      .set(auth(gestorBToken))
      .send({ nome: 'Indevido', codigo: 'HACK', numberingPattern: '{SEQ}' });
    expect(outsiderCreate.status).toBe(403);
  });

  it('cria tipo de documento com campos dinâmicos e lista ordenado', async () => {
    const res = await request(app)
      .post(`/document-types?contractId=${contractAId}`)
      .set(auth(gestorAToken))
      .send({
        nome: 'Planta',
        codigo: 'plt',
        descricao: 'Plantas gerais do contrato',
        numberingPattern: '{DISC}-{PROJ}-{SEQ:04d}',
        format: 'A1',
        metadataSchema: { revisao: 'ISO19650' },
        fields: [
          {
            nome: 'Sistema',
            key: 'sistema',
            tipo: 'enum',
            obrigatorio: true,
            opcoes: ['Água', 'Esgoto'],
            ordem: 2,
          },
          { nome: 'Área', key: 'area', tipo: 'number', obrigatorio: false, ordem: 1 },
        ],
      });

    expect(res.status).toBe(201);
    expect(res.body.codigo).toBe('PLT');
    expect(res.body.nome).toBe('Planta');
    expect(res.body.format).toBe('A1');
    expect(res.body.isActive).toBe(true);
    expect(res.body.numberingPattern).toBe('{DISC}-{PROJ}-{SEQ:04d}');
    expect(res.body.metadataSchema).toEqual({ revisao: 'ISO19650' });
    expect(res.body.fields.map((field: { key: string }) => field.key)).toEqual([
      'area',
      'sistema',
    ]);
    expect(res.body.fields[0].opcoes).toEqual([]);
    expect(res.body.fields[1].opcoes).toEqual(['Água', 'Esgoto']);
    typeAId = res.body.id;

    const list = await request(app)
      .get(`/document-types?contractId=${contractAId}`)
      .set(auth(gestorAToken));
    expect(list.status).toBe(200);
    expect(list.body.documentTypes).toHaveLength(1);
    expect(list.body.documentTypes[0].id).toBe(typeAId);
    expect(list.body.documentTypes[0].fields).toHaveLength(2);

    const detail = await request(app)
      .get(`/document-types/${typeAId}?contractId=${contractAId}`)
      .set(auth(gestorAToken));
    expect(detail.status).toBe(200);
    expect(detail.body.id).toBe(typeAId);
  });

  it('rejeita payloads inválidos (numeração, formato, código e campos)', async () => {
    const base = {
      nome: 'Documento Inválido',
      codigo: 'INV',
      numberingPattern: '{DISC}-{SEQ:04d}',
    };

    const invalidPayloads: Record<string, unknown>[] = [
      { ...base, numberingPattern: '{DISC}-{PROJ}' },
      { ...base, numberingPattern: '{FOO}-{SEQ}' },
      { ...base, numberingPattern: '{SEQ}-{SEQ:04d}' },
      { ...base, numberingPattern: '{SEQ:12d}' },
      { ...base, numberingPattern: '{DISC} {SEQ}' },
      { ...base, codigo: 'PL T!' },
      { ...base, format: 'A9' },
      { ...base, nome: '' },
      {
        ...base,
        fields: [{ nome: 'Tipo', key: 'tipo', tipo: 'enum' }],
      },
      {
        ...base,
        fields: [{ nome: 'Campo', key: 'campo', tipo: 'string', opcoes: ['x'] }],
      },
      {
        ...base,
        fields: [
          { nome: 'A', key: 'area', tipo: 'string' },
          { nome: 'B', key: 'area', tipo: 'number' },
        ],
      },
      {
        ...base,
        fields: [{ nome: 'Campo', key: '1invalido', tipo: 'string' }],
      },
    ];

    for (const payload of invalidPayloads) {
      const res = await request(app)
        .post(`/document-types?contractId=${contractAId}`)
        .set(auth(gestorAToken))
        .send(payload);
      expect(res.status, JSON.stringify(payload)).toBe(400);
      expect(res.body.error).toBe('Dados inválidos.');
    }

    const badParam = await request(app)
      .get(`/document-types/abc?contractId=${contractAId}`)
      .set(auth(gestorAToken));
    expect(badParam.status).toBe(400);

    const missing = await request(app)
      .get(`/document-types/99999999?contractId=${contractAId}`)
      .set(auth(gestorAToken));
    expect(missing.status).toBe(404);
  });

  it('impede código duplicado no mesmo contrato e aceita o mesmo código em outro contrato', async () => {
    const duplicated = await request(app)
      .post(`/document-types?contractId=${contractAId}`)
      .set(auth(gestorAToken))
      .send({ nome: 'Outra Planta', codigo: 'plt', numberingPattern: '{SEQ:04d}' });
    expect(duplicated.status).toBe(409);
    expect(duplicated.body.code).toBe('DOCUMENT_TYPE_CODE_ALREADY_EXISTS');

    const otherContract = await request(app)
      .post(`/document-types?contractId=${contractBId}`)
      .set(auth(gestorBToken))
      .send({
        nome: 'Planta Contrato B',
        codigo: 'PLT',
        numberingPattern: '{DISC}-{SEQ:04d}',
      });
    expect(otherContract.status).toBe(201);
    expect(otherContract.body.contractId).toBe(contractBId);
    typeBId = otherContract.body.id;

    const listA = await request(app)
      .get(`/document-types?contractId=${contractAId}`)
      .set(auth(gestorAToken));
    expect(listA.body.documentTypes.map((item: { id: number }) => item.id)).not.toContain(
      typeBId
    );

    const listB = await request(app)
      .get(`/document-types?contractId=${contractBId}`)
      .set(auth(gestorBToken));
    expect(listB.body.documentTypes.map((item: { id: number }) => item.id)).toEqual([
      typeBId,
    ]);
  });

  it('isola detalhe, atualização e remoção entre contratos (teste negativo de tenant)', async () => {
    const foreignDetail = await request(app)
      .get(`/document-types/${typeBId}?contractId=${contractAId}`)
      .set(auth(gestorAToken));
    expect(foreignDetail.status).toBe(404);

    const foreignUpdate = await request(app)
      .patch(`/document-types/${typeBId}?contractId=${contractAId}`)
      .set(auth(gestorAToken))
      .send({ nome: 'Tentativa Cross-Tenant' });
    expect(foreignUpdate.status).toBe(404);

    const foreignDelete = await request(app)
      .delete(`/document-types/${typeBId}?contractId=${contractAId}`)
      .set(auth(gestorAToken));
    expect(foreignDelete.status).toBe(404);

    const stillExists = await prisma.documentType.findUnique({
      where: { id: typeBId },
      select: { nome: true, contractId: true },
    });
    expect(stillExists).toEqual({ nome: 'Planta Contrato B', contractId: contractBId });

    // Membro do contrato B tentando operar como contrato A é bloqueado pelo middleware.
    const wrongMembership = await request(app)
      .patch(`/document-types/${typeAId}?contractId=${contractAId}`)
      .set(auth(gestorBToken))
      .send({ nome: 'Tentativa Indevida' });
    expect(wrongMembership.status).toBe(403);
  });

  it('leitor apenas consulta; DOC_CONTROL pode gerenciar tipos', async () => {
    const leitorList = await request(app)
      .get(`/document-types?contractId=${contractAId}`)
      .set(auth(leitorAToken));
    expect(leitorList.status).toBe(200);

    const leitorDetail = await request(app)
      .get(`/document-types/${typeAId}?contractId=${contractAId}`)
      .set(auth(leitorAToken));
    expect(leitorDetail.status).toBe(200);

    const leitorCreate = await request(app)
      .post(`/document-types?contractId=${contractAId}`)
      .set(auth(leitorAToken))
      .send({ nome: 'Sem Permissão', codigo: 'NOP', numberingPattern: '{SEQ}' });
    expect(leitorCreate.status).toBe(403);

    const leitorUpdate = await request(app)
      .patch(`/document-types/${typeAId}?contractId=${contractAId}`)
      .set(auth(leitorAToken))
      .send({ nome: 'Alterado Indevidamente' });
    expect(leitorUpdate.status).toBe(403);

    const leitorDelete = await request(app)
      .delete(`/document-types/${typeAId}?contractId=${contractAId}`)
      .set(auth(leitorAToken));
    expect(leitorDelete.status).toBe(403);

    const created = await request(app)
      .post(`/document-types?contractId=${contractAId}`)
      .set(auth(docControlAToken))
      .send({
        nome: 'Especificação',
        codigo: 'esp',
        numberingPattern: '{TIPO}-{SEQ:03d}',
        format: 'A4',
      });
    expect(created.status).toBe(201);
    expect(created.body.codigo).toBe('ESP');

    const updated = await request(app)
      .patch(`/document-types/${created.body.id}?contractId=${contractAId}`)
      .set(auth(docControlAToken))
      .send({ isActive: false, descricao: 'Desativado temporariamente' });
    expect(updated.status).toBe(200);
    expect(updated.body.isActive).toBe(false);
    expect(updated.body.descricao).toBe('Desativado temporariamente');

    const removed = await request(app)
      .delete(`/document-types/${created.body.id}?contractId=${contractAId}`)
      .set(auth(docControlAToken));
    expect(removed.status).toBe(200);
    expect(removed.body.id).toBe(created.body.id);
  });

  it('atualiza tipo substituindo campos e detecta conflito de código', async () => {
    const updated = await request(app)
      .patch(`/document-types/${typeAId}?contractId=${contractAId}`)
      .set(auth(gestorAToken))
      .send({
        nome: 'Planta Revisada',
        format: 'A0',
        numberingPattern: '{DISC}-{SEQ:06d}',
        metadataSchema: null,
        fields: [
          {
            nome: 'Disciplina',
            key: 'disciplina',
            tipo: 'string',
            obrigatorio: true,
            ordem: 1,
          },
        ],
      });

    expect(updated.status).toBe(200);
    expect(updated.body.nome).toBe('Planta Revisada');
    expect(updated.body.format).toBe('A0');
    expect(updated.body.numberingPattern).toBe('{DISC}-{SEQ:06d}');
    expect(updated.body.metadataSchema).toBeNull();
    expect(updated.body.fields).toHaveLength(1);
    expect(updated.body.fields[0].key).toBe('disciplina');

    const persistedFields = await prisma.documentTypeField.findMany({
      where: { documentTypeId: typeAId },
      select: { key: true },
    });
    expect(persistedFields.map((field) => field.key)).toEqual(['disciplina']);

    const other = await request(app)
      .post(`/document-types?contractId=${contractAId}`)
      .set(auth(gestorAToken))
      .send({ nome: 'Isométrico', codigo: 'ISO', numberingPattern: '{SEQ:04d}' });
    expect(other.status).toBe(201);

    const conflict = await request(app)
      .patch(`/document-types/${typeAId}?contractId=${contractAId}`)
      .set(auth(gestorAToken))
      .send({ codigo: 'iso' });
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe('DOCUMENT_TYPE_CODE_ALREADY_EXISTS');
  });

  it('remove tipo de documento e campos em cascata', async () => {
    const removed = await request(app)
      .delete(`/document-types/${typeAId}?contractId=${contractAId}`)
      .set(auth(gestorAToken));
    expect(removed.status).toBe(200);
    expect(removed.body.id).toBe(typeAId);

    const persisted = await prisma.documentType.findUnique({ where: { id: typeAId } });
    expect(persisted).toBeNull();

    const fieldsCount = await prisma.documentTypeField.count({
      where: { documentTypeId: typeAId },
    });
    expect(fieldsCount).toBe(0);

    const afterDelete = await request(app)
      .get(`/document-types/${typeAId}?contractId=${contractAId}`)
      .set(auth(gestorAToken));
    expect(afterDelete.status).toBe(404);
  });
});
