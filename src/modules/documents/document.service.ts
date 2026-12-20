import { Prisma, ApprovalStage, RevisionStatus } from '@prisma/client';
import { prisma } from '../../prisma';
import * as XLSX from 'xlsx';
import type { ContractRole, ClientRole } from '@prisma/client';
import type { DocumentListQueryInput } from './document.schemas';
import {
  buildSequencedDocumentCode,
  extractSequenceFromCode,
} from './document.numbering';

const REVISION_CHECKOUT_ROLES: ContractRole[] = [
  'GESTOR',
  'COORDENADOR',
  'ENGENHEIRO',
  'DOC_CONTROL',
];

function domainError(code: string, message: string): Error {
  const error = new Error(message);
  (error as any).code = code;
  return error;
}

/**
 * PATCH 10.4: Opções de visibilidade por papel (RBAC do Portal do Cliente).
 * PREMISSA MÁXIMA: O Cliente deve ser "cego" para os processos internos.
 */
export interface DocumentVisibilityOptions {
  isClient?: boolean;
}

/**
 * Service responsável pela lógica de consulta de documentos.
 *
 * Segue o princípio do DDD: isola as queries complexas e a verificação de RBAC
 * do controller, mantendo-o fino e testável.
 *
 * ISOLAMENTO MULTI-TENANT (CRÍTICO):
 * Toda consulta é filtrada obrigatoriamente pelo `contractId` (tenant), que é
 * previamente validado contra a `ContractMembership` do usuário autenticado.
 * Clientes diferentes nunca enxergam dados uns dos outros.
 */

export class DocumentService {
  /**
   * Lista os documentos de um contrato (tenant) com Busca Avançada.
   *
   * @param contractId - ID do contrato (tenant) proveniente da rota
   * @param userId     - ID do usuário autenticado (extraído do JWT)
   * @param filters    - Filtros de busca avançada: busca, disciplinaId, pacoteId
   * @param options    - PATCH 10.4: visibilidade do Portal do Cliente (isClient)
   * @returns Documentos com revisões, disciplina do contrato e pacote de trabalho
   * @throws Error com código 'ACCESS_DENIED' se o usuário não for membro do contrato
   */
  static async listDocuments(
    contractId: number,
    userId: number,
    filters: DocumentListQueryInput,
    options?: DocumentVisibilityOptions
  ) {
    // ── 1. VERIFICAÇÃO DE RBAC / ISOLAMENTO MULTI-TENANT ──────────────
    const isClient = options?.isClient === true;

    if (isClient) {
      // Portal do cliente: valida ClientMembership no cliente dono do contrato
      const contract = await prisma.contract.findUnique({
        where: { id: contractId },
        select: { clientId: true },
      });
      if (!contract) {
        const error = new Error('Contrato não encontrado.');
        (error as any).code = 'ACCESS_DENIED';
        throw error;
      }

      const clientMembership = await prisma.clientMembership.findFirst({
        where: { clientId: contract.clientId, userId },
        select: { role: true },
      });
      if (!clientMembership) {
        const error = new Error('Acesso negado: usuário não é membro deste cliente.');
        (error as any).code = 'ACCESS_DENIED';
        throw error;
      }
    } else {
      // Usuário interno: valida ContractMembership
      const membership = await prisma.contractMembership.findUnique({
        where: {
          userId_contractId: { userId, contractId },
        },
        select: { role: true },
      });

      if (!membership) {
        const error = new Error('Acesso negado: usuário não é membro deste contrato.');
        (error as any).code = 'ACCESS_DENIED';
        throw error;
      }
    }

    // ── 2. MONTA O `where` DO PRISMA COM OS FILTROS DE BUSCA AVANÇADA ─
    const where: Record<string, unknown> = { contractId };

    if (isClient) {
      where.revisions = {
        some: {
          approvalWorkflows: {
            some: { stage: ApprovalStage.CLIENTE },
          },
        },
      };
    }

    if (filters.disciplinaId) {
      where.contractDisciplineId = filters.disciplinaId;
    }

    if (filters.pacoteId) {
      where.workPackageId = filters.pacoteId;
    }

    if (filters.busca) {
      where.OR = [
        { codigoDocumento: { contains: filters.busca, mode: 'insensitive' } },
        { titulo: { contains: filters.busca, mode: 'insensitive' } },
        // ÉPICO 13: Full-Text Search — encontra documentos onde a palavra está
        // "dentro do PDF" (texto extraído localmente pelo worker PyMuPDF).
        { revisions: { some: { extractedText: { contains: filters.busca, mode: 'insensitive' } } } },
      ];
    }

    const documents = await prisma.document.findMany({
      where: where as Prisma.DocumentWhereInput,
      orderBy: { createdAt: 'desc' },
      include: {
        revisions: {
          orderBy: { createdAt: 'asc' }, // Garante que a R0, R1 venham na ordem certa
        },
        contractDiscipline: true,
        workPackage: true,
        documentType: {
          select: { id: true, codigo: true, nome: true, format: true },
        },
      },
    });

    return documents;
  }

  /**
   * Busca um documento pelo ID com todos os dados aninhados necessários para a
   * tela de detalhamento (Épico 8).
   *
   * @param documentId - ID do documento no banco
   * @param userId     - ID do usuário autenticado (extraído do JWT)
   * @param options    - PATCH 10.4: visibilidade do Portal do Cliente (isClient)
   * @returns Documento completo com revisões, workflows de aprovação, transmittals
   *          e a role do usuário no contrato, ou null se não existir ou o usuário
   *          não tiver acesso.
   */
  static async findDocumentById(
    documentId: number,
    userId: number,
    options?: DocumentVisibilityOptions
  ) {
    // ── PATCH 10.4: ISOLAMENTO DO PORTAL DO CLIENTE ─────────────────────
    const isClient = options?.isClient === true;

    // ── VALIDAÇÃO DE ACESSO (Fase 1B: Portal do Cliente via ClientMembership) ──
    // O documento pertence a um Contract, que pertence a um Client.
    // Usuários internos validam via ContractMembership; usuários do portal
    // (isClient) validam via ClientMembership no cliente dono do contrato.
    const contractRef = await prisma.document.findUnique({
      where: { id: documentId },
      select: { contractId: true, contract: { select: { clientId: true } } },
    });

    if (!contractRef) {
      return null;
    }

    if (isClient) {
      const clientMembership = await prisma.clientMembership.findFirst({
        where: { clientId: contractRef.contract.clientId, userId },
        select: { role: true },
      });
      if (!clientMembership) {
        return null;
      }
    } else {
      const contractMembership = await prisma.contractMembership.findUnique({
        where: { userId_contractId: { userId, contractId: contractRef.contractId } },
        select: { role: true },
      });
      if (!contractMembership) {
        return null;
      }
    }

    const document = await prisma.document.findUnique({
      where: {
        id: documentId,
        // PREMISSA MÁXIMA (PATCH 10.4): o Cliente só acessa documentos que
        // chegaram ao estágio CLIENTE. Documentos ainda em ciclo interno
        // (elaboração/verificação/aprovação) retornam null → 403 no controller.
        ...(isClient
          ? {
              revisions: {
                some: {
                  approvalWorkflows: {
                    some: { stage: ApprovalStage.CLIENTE },
                  },
                },
              },
            }
          : {}),
      },
      include: {
        contract: {
          include: {
            client: true,
          },
        },
        createdBy: {
          select: { nome: true, email: true },
        },
        contractDiscipline: true,
        workPackage: true,
        documentType: {
          include: {
            fields: { orderBy: [{ ordem: 'asc' }, { id: 'asc' }] },
          },
        },
        revisions: {
          orderBy: { createdAt: 'asc' },
          include: {
            // PATCH 10.2: Histórico completo de carimbos (Verificação → Aprovação → Cliente)
            approvalWorkflows: {
              orderBy: { requestedAt: 'asc' },
              include: {
                requester: { select: { nome: true } },
                reviewer: { select: { nome: true } },
              },
            },
            transmittalItems: {
              include: {
                transmittal: {
                  include: {
                    createdBy: { select: { nome: true } },
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!document) {
      return null;
    }

    // ── PATCH 10.4: SANITIZAÇÃO DOS CARIMBOS PARA O CLIENTE ─────────────
    // "Não expor a roupa suja do time": se isClient, remove dos arrays de
    // approvalWorkflows todos os carimbos internos (VERIFICACAO/APROVACAO).
    // Nota: a Máquina de Estados (PATCH 10.2) define apenas VERIFICACAO,
    // APROVACAO e CLIENTE — não existe estágio EMISSAO no schema; o carimbo
    // visível ao cliente é, portanto, somente o do estágio CLIENTE.
    if (isClient) {
      document.revisions = document.revisions.map((revision) => ({
        ...revision,
        approvalWorkflows: revision.approvalWorkflows.filter(
          (workflow) => workflow.stage === ApprovalStage.CLIENTE
        ),
      }));
    }

    // Busca a role específica do usuário (contrato para internos, cliente para portal)
    // para RBAC no frontend. `userRole` permanece ContractRole|null (internos);
    // portal do cliente recebe `clientRole` separado.
    const membership = isClient
      ? await prisma.clientMembership.findFirst({
          where: { clientId: document.contract.clientId, userId },
          select: { role: true },
        })
      : await prisma.contractMembership.findUnique({
          where: {
            userId_contractId: {
              userId: userId,
              contractId: document.contractId,
            },
          },
          select: { role: true },
        });

    return {
      ...document,
      userRole: isClient ? null : ((membership?.role ?? null) as ContractRole | null),
      clientRole: isClient ? ((membership?.role ?? null) as ClientRole | null) : null,
    };
  }

  /**
   * ÉPICO 11: Exportação de MDR (Master Document Register).
   * Gera uma planilha Excel (.xlsx) com todos os documentos do contrato,
   * incluindo disciplina, pacote, revisão atual, status do workflow e data
   * da última revisão.
   *
   * @param contractId - ID do contrato (tenant)
   * @param userId     - ID do usuário autenticado (extraído do JWT)
   * @returns Buffer do arquivo .xlsx pronto para download
   * @throws Error com código 'ACCESS_DENIED' se o usuário não for membro do contrato
   */
  static async exportMDR(contractId: number, userId: number): Promise<Buffer> {
    // ── 1. VERIFICAÇÃO DE RBAC / ISOLAMENTO MULTI-TENANT ──────────────
    const membership = await prisma.contractMembership.findUnique({
      where: {
        userId_contractId: { userId, contractId },
      },
      select: { role: true },
    });

    if (!membership) {
      const error = new Error('Acesso negado: usuário não é membro deste contrato.');
      (error as any).code = 'ACCESS_DENIED';
      throw error;
    }

    // ── 2. BUSCA TODOS OS DOCUMENTOS DO CONTRATO COM RELACIONAMENTOS ─
    const documents = await prisma.document.findMany({
      where: { contractId },
      orderBy: { codigoDocumento: 'asc' },
      include: {
        contractDiscipline: true,
        workPackage: true,
        revisions: {
          orderBy: { createdAt: 'asc' },
          include: {
            approvalWorkflows: {
              orderBy: { requestedAt: 'asc' },
            },
          },
        },
      },
    });

    // ── 3. MONTA AS LINHAS DA PLANILHA ────────────────────────────────
    const rows = documents.map((doc) => {
      const revisions = doc.revisions ?? [];
      const currentRevision = revisions.length > 0 ? revisions[revisions.length - 1] : null;

      // Determina o status do workflow a partir do último carimbo
      let workflowStatus = 'SEM FLUXO';
      if (currentRevision) {
        const approvals = currentRevision.approvalWorkflows ?? [];
        if (approvals.length > 0) {
          const lastApproval = approvals[approvals.length - 1];
          workflowStatus = lastApproval?.status ?? 'SEM FLUXO';
        } else {
          workflowStatus = currentRevision.status;
        }
      }

      // Data da última revisão
      const lastRevisionDate = currentRevision
        ? currentRevision.createdAt
        : null;

      return {
        'Código do Documento': doc.codigoDocumento,
        'Título': doc.titulo,
        'Disciplina': doc.contractDiscipline?.nome ?? '—',
        'Pacote': doc.workPackage?.nome ?? '—',
        'Revisão Atual': currentRevision?.versionLabel ?? '—',
        'Status do Workflow': workflowStatus,
        'Data da Última Revisão': lastRevisionDate
          ? new Date(lastRevisionDate).toLocaleDateString('pt-BR')
          : '—',
      };
    });

    // ── 4. GERA O ARQUIVO XLSX ────────────────────────────────────────
    const worksheet = XLSX.utils.json_to_sheet(rows);

    // Largura das colunas para melhor leitura
    worksheet['!cols'] = [
      { wch: 25 }, // Código do Documento
      { wch: 50 }, // Título
      { wch: 20 }, // Disciplina
      { wch: 20 }, // Pacote
      { wch: 14 }, // Revisão Atual
      { wch: 22 }, // Status do Workflow
      { wch: 22 }, // Data da Última Revisão
    ];

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'MDR');

    const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
    return buffer as Buffer;
  }

  /**
   * FASE 3.3: gera o próximo código de documento para um DocumentType,
   * respeitando o `numberingPattern` e evitando colisões no contrato.
   */
  static async generateNextDocumentCode(
    contractId: number,
    documentType: { id: number; codigo: string; numberingPattern: string },
    context: { disciplina?: string | null; projeto?: string | null }
  ): Promise<string> {
    const tokens = {
      disciplina: context.disciplina ?? null,
      projeto: context.projeto ?? null,
      tipo: documentType.codigo,
    };

    const existing = await prisma.document.findMany({
      where: { contractId, documentTypeId: documentType.id },
      select: { codigoDocumento: true },
    });

    let maxSequence = 0;
    for (const doc of existing) {
      const sequence = extractSequenceFromCode(
        documentType.numberingPattern,
        tokens,
        doc.codigoDocumento
      );
      if (sequence !== null && sequence > maxSequence) {
        maxSequence = sequence;
      }
    }

    let nextSequence = maxSequence + 1;
    for (let attempt = 0; attempt < 10000; attempt += 1, nextSequence += 1) {
      const candidate = buildSequencedDocumentCode(
        documentType.numberingPattern,
        tokens,
        nextSequence
      );
      const collision = await prisma.document.findFirst({
        where: { contractId, codigoDocumento: candidate },
        select: { id: true },
      });
      if (!collision) return candidate;
    }

    throw domainError(
      'DOCUMENT_NUMBERING_EXHAUSTED',
      'Não foi possível gerar um código único para o documento.'
    );
  }

  private static async requireRevisionEditor(
    contractId: number,
    userId: number
  ): Promise<void> {
    const actor = await prisma.user.findUnique({
      where: { id: userId },
      select: { isClient: true },
    });
    const membership = await prisma.contractMembership.findUnique({
      where: { userId_contractId: { userId, contractId } },
      select: { role: true },
    });

    if (
      actor?.isClient ||
      !membership ||
      !REVISION_CHECKOUT_ROLES.includes(membership.role)
    ) {
      throw domainError(
        'REVISION_ACCESS_DENIED',
        'Acesso negado: apenas o Time interno autorizado pode gerenciar check-out de revisões.'
      );
    }
  }

  /** FASE 3.3: bloqueia a revisão mais recente para edição (check-out). */
  static async checkoutRevision(
    documentId: number,
    revisionId: number,
    userId: number
  ) {
    const revision = await prisma.revision.findFirst({
      where: { id: revisionId, documentId },
      include: { document: { select: { contractId: true } } },
    });
    if (!revision) {
      throw domainError('REVISION_NOT_FOUND', 'Revisão não encontrada para este documento.');
    }

    await this.requireRevisionEditor(revision.document.contractId, userId);

    if (
      revision.status !== RevisionStatus.EM_ELABORACAO &&
      revision.status !== RevisionStatus.EM_REVISAO
    ) {
      throw domainError(
        'REVISION_NOT_EDITABLE',
        'Apenas revisões em elaboração ou em revisão podem entrar em check-out.'
      );
    }

    const latest = await prisma.revision.findFirst({
      where: { documentId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true },
    });
    if (!latest || latest.id !== revisionId) {
      throw domainError(
        'REVISION_NOT_EDITABLE',
        'Apenas a revisão mais recente pode entrar em check-out.'
      );
    }

    if (revision.checkedOutById !== null) {
      if (revision.checkedOutById === userId) return revision;
      throw domainError(
        'REVISION_ALREADY_CHECKED_OUT',
        'Esta revisão já está em check-out por outro usuário.'
      );
    }

    return prisma.revision.update({
      where: { id: revisionId },
      data: { checkedOutById: userId, checkedOutAt: new Date() },
    });
  }

  /** FASE 3.3: libera o check-out da revisão (apenas o dono do bloqueio). */
  static async checkinRevision(
    documentId: number,
    revisionId: number,
    userId: number
  ) {
    const revision = await prisma.revision.findFirst({
      where: { id: revisionId, documentId },
      include: { document: { select: { contractId: true } } },
    });
    if (!revision) {
      throw domainError('REVISION_NOT_FOUND', 'Revisão não encontrada para este documento.');
    }

    await this.requireRevisionEditor(revision.document.contractId, userId);

    if (revision.checkedOutById === null) {
      throw domainError('REVISION_NOT_CHECKED_OUT', 'Esta revisão não está em check-out.');
    }
    if (revision.checkedOutById !== userId) {
      throw domainError(
        'REVISION_ACCESS_DENIED',
        'Apenas o usuário que realizou o check-out pode finalizá-lo.'
      );
    }

    return prisma.revision.update({
      where: { id: revisionId },
      data: { checkedOutById: null, checkedOutAt: null },
    });
  }
}
