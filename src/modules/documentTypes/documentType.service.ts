import { Prisma } from '@prisma/client';
import type { ContractRole } from '@prisma/client';
import { prisma } from '../../prisma';
import type {
  CreateDocumentTypeInput,
  DocumentTypeFieldInput,
  UpdateDocumentTypeInput,
} from './documentType.schemas';

/** Papéis do contrato autorizados a gerenciar tipos de documento. */
export const DOCUMENT_TYPE_WRITER_ROLES: ContractRole[] = [
  'GESTOR',
  'COORDENADOR',
  'DOC_CONTROL',
];

export class DocumentTypeAccessDeniedError extends Error {
  constructor(message = 'Acesso negado: você não é membro deste contrato.') {
    super(message);
    this.name = 'DocumentTypeAccessDeniedError';
  }
}

export class DocumentTypeNotFoundError extends Error {
  constructor() {
    super('Tipo de documento não encontrado neste contrato.');
    this.name = 'DocumentTypeNotFoundError';
  }
}

export class DocumentTypeCodigoConflictError extends Error {
  constructor() {
    super('Já existe um tipo de documento com este código neste contrato.');
    this.name = 'DocumentTypeCodigoConflictError';
  }
}

export class DocumentTypeInUseError extends Error {
  constructor() {
    super('Este tipo de documento está vinculado a documentos existentes e não pode ser removido.');
    this.name = 'DocumentTypeInUseError';
  }
}

const documentTypeInclude = {
  fields: { orderBy: [{ ordem: 'asc' }, { id: 'asc' }] },
} satisfies Prisma.DocumentTypeInclude;

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'
  );
}

function toFieldCreate(
  field: DocumentTypeFieldInput
): Prisma.DocumentTypeFieldCreateWithoutDocumentTypeInput {
  return {
    nome: field.nome,
    key: field.key,
    tipo: field.tipo,
    obrigatorio: field.obrigatorio,
    opcoes: field.opcoes ?? [],
    ordem: field.ordem,
  };
}

function toJsonInput(
  value: Record<string, unknown> | null
): Prisma.InputJsonValue | typeof Prisma.JsonNull {
  return value === null ? Prisma.JsonNull : (value as Prisma.InputJsonValue);
}

export class DocumentTypeService {
  private static async requireMembership(
    contractId: number,
    userId: number,
    requireWriter: boolean
  ): Promise<ContractRole> {
    const membership = await prisma.contractMembership.findUnique({
      where: { userId_contractId: { userId, contractId } },
      select: { role: true },
    });

    if (!membership) {
      throw new DocumentTypeAccessDeniedError();
    }

    if (requireWriter && !DOCUMENT_TYPE_WRITER_ROLES.includes(membership.role)) {
      throw new DocumentTypeAccessDeniedError(
        'Permissão insuficiente: apenas Gestores, Coordenadores ou DOC_CONTROL podem gerenciar tipos de documento.'
      );
    }

    return membership.role;
  }

  static async list(contractId: number, userId: number) {
    await this.requireMembership(contractId, userId, false);

    return prisma.documentType.findMany({
      where: { contractId },
      include: documentTypeInclude,
      orderBy: [{ nome: 'asc' }, { id: 'asc' }],
    });
  }

  static async getById(contractId: number, userId: number, documentTypeId: number) {
    await this.requireMembership(contractId, userId, false);

    const documentType = await prisma.documentType.findFirst({
      where: { id: documentTypeId, contractId },
      include: documentTypeInclude,
    });

    if (!documentType) {
      throw new DocumentTypeNotFoundError();
    }

    return documentType;
  }

  static async create(
    contractId: number,
    userId: number,
    input: CreateDocumentTypeInput
  ) {
    await this.requireMembership(contractId, userId, true);

    const duplicated = await prisma.documentType.findFirst({
      where: { contractId, codigo: input.codigo },
      select: { id: true },
    });
    if (duplicated) {
      throw new DocumentTypeCodigoConflictError();
    }

    try {
      return await prisma.documentType.create({
        data: {
          contractId,
          nome: input.nome,
          codigo: input.codigo,
          descricao: input.descricao ?? null,
          numberingPattern: input.numberingPattern,
          format: input.format ?? 'A4',
          isActive: input.isActive ?? true,
          ...(input.metadataSchema !== undefined
            ? { metadataSchema: toJsonInput(input.metadataSchema) }
            : {}),
          fields: { create: (input.fields ?? []).map(toFieldCreate) },
        },
        include: documentTypeInclude,
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new DocumentTypeCodigoConflictError();
      }
      throw error;
    }
  }

  static async update(
    contractId: number,
    userId: number,
    documentTypeId: number,
    input: UpdateDocumentTypeInput
  ) {
    await this.requireMembership(contractId, userId, true);

    const existing = await prisma.documentType.findFirst({
      where: { id: documentTypeId, contractId },
      select: { id: true, codigo: true },
    });
    if (!existing) {
      throw new DocumentTypeNotFoundError();
    }

    if (input.codigo !== undefined && input.codigo !== existing.codigo) {
      const duplicated = await prisma.documentType.findFirst({
        where: {
          contractId,
          codigo: input.codigo,
          id: { not: documentTypeId },
        },
        select: { id: true },
      });
      if (duplicated) {
        throw new DocumentTypeCodigoConflictError();
      }
    }

    const data: Prisma.DocumentTypeUpdateInput = {};
    if (input.nome !== undefined) data.nome = input.nome;
    if (input.codigo !== undefined) data.codigo = input.codigo;
    if (input.descricao !== undefined) data.descricao = input.descricao;
    if (input.numberingPattern !== undefined) {
      data.numberingPattern = input.numberingPattern;
    }
    if (input.format !== undefined) data.format = input.format;
    if (input.isActive !== undefined) data.isActive = input.isActive;
    if (input.metadataSchema !== undefined) {
      data.metadataSchema = toJsonInput(input.metadataSchema);
    }
    if (input.fields !== undefined) {
      // Atualização substitui integralmente o conjunto de campos dinâmicos.
      data.fields = { deleteMany: {}, create: input.fields.map(toFieldCreate) };
    }

    try {
      return await prisma.documentType.update({
        where: { id: documentTypeId, contractId },
        data,
        include: documentTypeInclude,
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new DocumentTypeCodigoConflictError();
      }
      throw error;
    }
  }

  static async remove(contractId: number, userId: number, documentTypeId: number) {
    await this.requireMembership(contractId, userId, true);

    const existing = await prisma.documentType.findFirst({
      where: { id: documentTypeId, contractId },
      include: documentTypeInclude,
    });
    if (!existing) {
      throw new DocumentTypeNotFoundError();
    }

    try {
      await prisma.documentType.deleteMany({
        where: { id: documentTypeId, contractId },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === 'P2003' || error.code === 'P2039')
      ) {
        throw new DocumentTypeInUseError();
      }
      throw error;
    }

    return existing;
  }
}
