import type { Request, Response } from 'express';
import { Prisma, RevisionStatus, ApprovalStatus, ApprovalStage, DocumentOcrStatus } from '@prisma/client';
import { prisma } from '../../prisma';
import { runWithTenant } from '../../lib/tenantContext';
import {
  resolveContractScope,
  resolveDocumentScope,
} from '../../lib/db/adminBootstrap';
import { generatePresignedUploadUrl, resolveFileReferences, uploadFileToS3 } from '../../services/s3.service';
import type { AuthRequest } from '../../middlewares/auth.middleware';
import { sendToOcrQueue } from '../../services/sqs.service';
import { DocumentService } from './document.service';
import {
  uploadDocumentSchema,
  uploadRevisionSchema,
  presignedUrlSchema,
  documentListQuerySchema,
} from './document.schemas';
import { validateDocumentMetadata } from '../documentTypes/documentType.metadata';
import { WorkflowTemplateService } from '../workflowTemplates/workflowTemplate.service';
import { AuditService } from '../audit/audit.service';

export const uploadDocument = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const parsed = uploadDocumentSchema.parse(req.body);
    const { contractId, titulo, fileKey } = parsed;
    const userId = req.userId;

    // ÉPICO 7.5: Vínculos opcionais de Planejamento e Disciplina do Contrato
    // Prisma (exactOptionalPropertyTypes) exige null — e não undefined — para FKs opcionais não preenchidas
    const workPackageId = parsed.workPackageId ?? null;
    const contractDisciplineId = parsed.contractDisciplineId ?? null;
    const documentTypeId = parsed.documentTypeId ?? null;

    if (!userId) {
      res.status(401).json({ error: 'Usuário não autenticado.' });
      return;
    }

    // Etapa 2.6 — RBAC: apenas GESTOR/COORDENADOR criam novos documentos.
    // O ENGENHEIRO não cria documento (apenas visualiza, aponta horas e decide
    // tecnicamente); o PLANEJADOR foca em Planejamento e não cria acervo técnico.
    const membership = await prisma.contractMembership.findUnique({
      where: { userId_contractId: { userId, contractId } },
      select: { role: true },
    });
    if (!membership || !['GESTOR', 'COORDENADOR'].includes(membership.role)) {
      res.status(403).json({
        error: 'Acesso negado: apenas Gestores ou Coordenadores podem criar novos documentos.',
      });
      return;
    }

    const [workPackage, discipline, documentType, contract] = await Promise.all([
      workPackageId === null
        ? null
        : prisma.workPackage.findFirst({
            where: { id: workPackageId, contractId },
            select: { id: true },
          }),
      contractDisciplineId === null
        ? null
        : prisma.contractDiscipline.findFirst({
            where: { id: contractDisciplineId, contractId },
            select: { id: true, codigo: true },
          }),
      documentTypeId === null
        ? null
        : prisma.documentType.findFirst({
            where: { id: documentTypeId, contractId },
            include: { fields: { orderBy: [{ ordem: 'asc' }, { id: 'asc' }] } },
          }),
      prisma.contract.findUnique({
        where: { id: contractId },
        select: { codigo: true },
      }),
    ]);

    if ((workPackageId !== null && !workPackage) || (contractDisciplineId !== null && !discipline)) {
      res.status(400).json({ error: 'Pacote ou disciplina não pertence a este contrato.' });
      return;
    }

    // FASE 3.3: tipo de documento precisa pertencer ao contrato e estar ativo.
    if (documentTypeId !== null && (!documentType || !documentType.isActive)) {
      res.status(400).json({
        error: 'Tipo de documento inválido, inativo ou não pertence a este contrato.',
        code: 'DOCUMENT_TYPE_INVALID',
      });
      return;
    }

    // Validação dinâmica dos metadados contra o schema de campos do tipo.
    if (documentType) {
      const metadataIssues = validateDocumentMetadata(documentType.fields, parsed.metadata);
      if (metadataIssues.length > 0) {
        res.status(400).json({
          error: 'Metadados inválidos para o tipo de documento.',
          code: 'DOCUMENT_METADATA_INVALID',
          issues: metadataIssues,
        });
        return;
      }
    }

    // Numeração automática quando o cliente informa o tipo mas não o código.
    let codigoDocumento = parsed.codigoDocumento?.trim() ?? '';
    if (!codigoDocumento && documentType) {
      try {
        codigoDocumento = await DocumentService.generateNextDocumentCode(
          contractId,
          documentType,
          {
            disciplina: discipline?.codigo ?? null,
            projeto: contract?.codigo ?? null,
          }
        );
      } catch (numberingError: any) {
        if (numberingError?.code === 'DOCUMENT_NUMBERING_EXHAUSTED') {
          res.status(409).json({ error: numberingError.message, code: numberingError.code });
          return;
        }
        throw numberingError;
      }
    }

    const existingCode = await prisma.document.findFirst({
      where: { contractId, codigoDocumento },
      select: { id: true },
    });
    if (existingCode) {
      res.status(409).json({
        error: 'Já existe um documento com este código neste contrato.',
        code: 'DOCUMENT_CODE_ALREADY_EXISTS',
      });
      return;
    }

    const metadataJson =
      parsed.metadata !== undefined
        ? (parsed.metadata as Prisma.InputJsonValue)
        : undefined;
    const baseDocumentData = {
      contractId,
      codigoDocumento,
      titulo,
      workPackageId,
      contractDisciplineId,
      documentTypeId,
      createdById: userId,
      ...(metadataJson !== undefined ? { metadata: metadataJson } : {}),
    };
    const revisionDefaults = {
      informationState: parsed.informationState ?? 'WIP',
      suitabilityCode: parsed.suitabilityCode ?? 'S1',
      classification: parsed.classification ?? null,
      format: parsed.format ?? documentType?.format ?? 'A4',
      pageCount: parsed.pageCount ?? null,
      thumbnailUrl: parsed.thumbnailUrl ?? null,
      originalFileName: parsed.originalFileName ?? null,
      convertedFrom: parsed.convertedFrom ?? null,
    };

    // ── DOCUMENTO "CASCA" (SEM ARQUIVO FÍSICO) ─────────────────────────
    // REGRA DE NEGÓCIO (CRÍTICA): na engenharia real, o Planejador cadastra o
    // Esqueleto/Placeholder do documento no sistema (MDR) ANTES do PDF existir.
    // Sem fileKey → criamos apenas os metadados do Documento e PULAMOS o fluxo
    // S3 + criação da revisão R0. O físico chega depois, na subida da revisão
    // (uploadRevision, que cria R0 quando não há revisão inicial).
    if (!fileKey) {
      const shellDocument = await prisma.document.create({
        data: baseDocumentData,
      });

      // ÉPICO 12: Trilha de Auditoria — Cadastro de Esqueleto (sem físico)
      AuditService.log({
        userId,
        contractId,
        action: 'CREATE_DOCUMENT_SHELL',
        entity: 'Document',
        entityId: shellDocument.id,
        details: {
          codigoDocumento,
          titulo,
          hasFile: false,
          documentTypeId,
          ...(documentType ? { documentTypeCodigo: documentType.codigo } : {}),
        },
        ipAddress: req.ip ?? null,
      });

      // Mantém o shape de resposta compatível com o fluxo com arquivo:
      // revisions sempre presente (array vazio) para o frontend não quebrar.
      res.status(201).json({ ...shellDocument, revisions: [] });
      return;
    }

    // ── DOCUMENTO COM ARQUIVO FÍSICO (fluxo normal) ────────────────────
    // FASE 2 (Nível Enterprise): o arquivo já está no S3 (PUT direto via
    // pre-signed URL). O Backend apenas regista a fileKey como referência.
    const { filePath, fileHash } = resolveFileReferences(fileKey);

    // FASE 4.1: primeiro carimbo guiado pelo template de workflow do tipo
    // de documento (fallback embutido: VERIFICACAO sem SLA/papel fixo).
    const initialStamp = await WorkflowTemplateService.buildInitialStamp(contractId, documentTypeId);

    const newDocument = await prisma.document.create({
      data: {
        ...baseDocumentData,
        revisions: {
          create: {
            versionLabel: 'R0',
            filePath: filePath,
            fileHash: fileHash,
            status: RevisionStatus.EM_REVISAO,
            ...revisionDefaults,
            approvalWorkflows: {
              create: {
                requesterId: userId,
                status: ApprovalStatus.PENDENTE,
                ...initialStamp,
              },
            },
          },
        },
      },
      include: {
        revisions: {
          include: { approvalWorkflows: true },
        },
      },
    });

    // INJEÇÃO ÉPICO 5: Disparo de evento assíncrono SQS para OCR
    try {
      const firstRevision = newDocument.revisions[0];
      if (firstRevision) {
        await sendToOcrQueue(newDocument.id, firstRevision.id, firstRevision.filePath);
      }
    } catch (sqsError) {
      console.error('[GED-OCR] Erro ao enviar documento R0 para a fila SQS:', sqsError);
    }

    // ÉPICO 12: Trilha de Auditoria — Upload de novo documento
    AuditService.log({
      userId,
      contractId,
      action: 'UPLOAD_DOCUMENT',
      entity: 'Document',
      entityId: newDocument.id,
      details: {
        codigoDocumento,
        titulo,
        revisionLabel: 'R0',
        fileHash: newDocument.revisions[0]?.fileHash,
      },
      ipAddress: req.ip ?? null,
    });

    res.status(201).json(newDocument);
  } catch (error: any) {
    if (error?.name === 'ZodError') {
      res.status(400).json({ error: error.issues?.map((i: any) => i.message).join('; ') || 'Payload inválido.' });
      return;
    }
    console.error('[GED Engenharia] Erro a processar o upload do documento:', error);
    res.status(500).json({ error: 'Erro interno ao arquivar o ficheiro técnico.' });
  }
};

// ── FASE 2 (Nível Enterprise): S3 PRE-SIGNED URL ─────────────────────
// POST /documents/presigned-url
// O Frontend informa nome e MIME type do arquivo; o Backend gera uma URL
// PUT autenticada no bucket S3 (expiração de 15 min) e a fileKey que o
// Frontend deverá enviar de volta na etapa de confirmação do upload.
export const createPresignedUrl = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.userId;

    if (!userId) {
      res.status(401).json({ error: 'Usuário não autenticado.' });
      return;
    }

    const parsed = presignedUrlSchema.parse(req.body);
    const result = await generatePresignedUploadUrl(parsed.fileName, parsed.fileType);

    res.status(200).json(result);
  } catch (error: any) {
    if (error?.name === 'ZodError') {
      res.status(400).json({ error: error.issues?.map((i: any) => i.message).join('; ') || 'Payload inválido.' });
      return;
    }
    console.error('[GED Engenharia] Erro ao gerar pre-signed URL do upload:', error);
    res.status(500).json({ error: 'Erro interno ao gerar a URL de upload.' });
  }
};

export const uploadRevision = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const documentId = Number(req.params.id);
    const userId = req.userId;

    if (!userId) {
      res.status(401).json({ error: 'Usuário não autenticado.' });
      return;
    }

    if (isNaN(documentId)) {
      res.status(400).json({ error: 'ID do documento inválido.' });
      return;
    }

    // FASE 3.3: valida o payload da revisão (fileKey + campos ISO 19650).
    const parsedRevision = uploadRevisionSchema.parse(req.body);
    const { fileKey } = parsedRevision;

    const document = await prisma.document.findUnique({
      where: { id: documentId },
      include: {
        documentType: { select: { format: true, codigo: true } },
        revisions: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          include: {
            approvalWorkflows: {
              orderBy: { requestedAt: 'asc' },
            },
          },
        }
      }
    });

    if (!document) {
      res.status(404).json({ error: 'Documento não encontrado.' });
      return;
    }

    // Etapa 2.6 — RBAC: apenas GESTOR/COORDENADOR sobem novas revisões oficiais.
    const membership = await prisma.contractMembership.findUnique({
      where: { userId_contractId: { userId, contractId: document.contractId } },
      select: { role: true },
    });
    if (!membership || !['GESTOR', 'COORDENADOR'].includes(membership.role)) {
      res.status(403).json({
        error: 'Acesso negado: apenas Gestores ou Coordenadores podem submeter novas revisões.',
      });
      return;
    }

    // ── PATCH 10.3: GATEKEEPER DE NOVA REVISÃO OFICIAL ───────────────────
    // PREMISSA MÁXIMA: "Retrabalho Interno" ≠ "Revisão Oficial (Cliente)".
    // Uma nova revisão (R1, R2...) SÓ nasce quando o ciclo de Análise do
    // Cliente foi concluído (APROVADO, APROVADO_C/ COMENTARIOS ou REPROVADO),
    // ou em dados legados sem carimbos (retrocompatibilidade).
    // Reprovações internas (Verificação/Coordenação) NÃO desbloqueiam R+1:
    // o retrabalho usa a rota /internal-update mantendo a mesma revisão.
    const lastRevision = document.revisions[0];

    // FASE 3.3: revisão em check-out por outro usuário bloqueia nova submissão.
    if (lastRevision && lastRevision.checkedOutById !== null) {
      res.status(409).json({
        error:
          'Existe uma revisão em check-out. Finalize o check-in antes de enviar uma nova revisão.',
        code: 'REVISION_CHECKED_OUT',
      });
      return;
    }

    if (lastRevision) {
      const approvals = lastRevision.approvalWorkflows ?? [];
      const hasOpenPending = approvals.some(
        (approval) => approval.status === ApprovalStatus.PENDENTE
      );

      const clientApprovals = approvals.filter((a) => a.stage === ApprovalStage.CLIENTE);
      const clientCycleDone =
        clientApprovals.length > 0 &&
        clientApprovals.every((a) => a.status !== ApprovalStatus.PENDENTE);

      const legacyWithoutApprovals =
        approvals.length === 0 && lastRevision.status === RevisionStatus.APROVADO;

      const canCreateNewRevision = !hasOpenPending && (clientCycleDone || legacyWithoutApprovals);

      if (!canCreateNewRevision) {
        res.status(403).json({
          error:
            `GATEKEEPER: A revisão ${lastRevision.versionLabel} não concluiu a Análise do Cliente. ` +
            'Uma nova revisão oficial (R+1) só pode nascer após a resposta do Cliente. ' +
            'Se o retorno foi interno (Verificação/Coordenação), use a Correção Interna para manter a revisão atual.',
        });
        return;
      }
    }

    let nextVersionNumber = 0;

    if (lastRevision) {
      const match = lastRevision.versionLabel.match(/R(\d+)/i);
      
      if (match && match[1]) {
        nextVersionNumber = parseInt(match[1], 10) + 1;
      } else {
        nextVersionNumber = document.revisions.length;
      }
    }
    
    const nextVersionLabel = `R${nextVersionNumber}`;

    const { filePath, fileHash } = resolveFileReferences(fileKey);

    // FASE 4.1: primeira carimbo da nova revisão guiado pelo template do tipo.
    const initialStamp = await WorkflowTemplateService.buildInitialStamp(
      document.contractId,
      document.documentTypeId
    );

    const newRevision = await prisma.$transaction(async (tx) => {
      
      await tx.revision.updateMany({
        where: { documentId, status: { not: RevisionStatus.OBSOLETO } }, 
        data: { status: RevisionStatus.OBSOLETO }
      });

      // Atualiza o documento pai indicando que o OCR para a nova revisão está pendente
      await tx.document.update({
        where: { id: documentId },
        data: { ocrStatus: DocumentOcrStatus.PENDING }
      });

      return await tx.revision.create({
        data: {
          documentId,
          versionLabel: nextVersionLabel,
          filePath: filePath,
          fileHash: fileHash,
          status: RevisionStatus.EM_REVISAO,
          // FASE 3.3: campos ISO 19650 / formato físico da nova revisão
          informationState: parsedRevision.informationState ?? 'WIP',
          suitabilityCode: parsedRevision.suitabilityCode ?? 'S1',
          classification: parsedRevision.classification ?? null,
          format: parsedRevision.format ?? document.documentType?.format ?? 'A4',
          pageCount: parsedRevision.pageCount ?? null,
          thumbnailUrl: parsedRevision.thumbnailUrl ?? null,
          originalFileName: parsedRevision.originalFileName ?? null,
          convertedFrom: parsedRevision.convertedFrom ?? null,
          approvalWorkflows: {
            create: {
              requesterId: userId,
              status: ApprovalStatus.PENDENTE,
              ...initialStamp,
            }
          }
        },
        include: {
          approvalWorkflows: true
        }
      });
    });

    // INJEÇÃO ÉPICO 5: Disparo de evento assíncrono SQS para OCR na nova revisão
    try {
      await sendToOcrQueue(documentId, newRevision.id, newRevision.filePath);
    } catch (sqsError) {
      console.error('[GED-OCR] Erro ao enviar nova revisão para a fila SQS:', sqsError);
    }

    // ÉPICO 12: Trilha de Auditoria — Nova revisão oficial
    AuditService.log({
      userId,
      contractId: document.contractId,
      action: 'UPLOAD_REVISION',
      entity: 'Revision',
      entityId: newRevision.id,
      details: {
        documentId,
        versionLabel: nextVersionLabel,
        fileHash: newRevision.fileHash,
      },
      ipAddress: req.ip ?? null,
    });

    res.status(201).json(newRevision);
  } catch (error: any) {
    if (error?.name === 'ZodError') {
      res.status(400).json({
        error:
          error.issues?.map((issue: any) => issue.message).join('; ') || 'Payload inválido.',
      });
      return;
    }
    console.error('[GED Engenharia] Erro ao processar a nova revisão:', error);
    res.status(500).json({ error: 'Erro interno ao registrar a revisão técnica.' });
  }
};

// ── PATCH 10.3: RETRABALHO INTERNO (Correção sem gerar Revisão Oficial) ─────
// POST /documents/:id/revisions/:revId/internal-update (multipart/form-data)
//
// PREMISSA MÁXIMA: "Retrabalho Interno" ≠ "Revisão Oficial".
// Quando o Verificador Interno ou a Coordenação devolvem a revisão
// (REPROVADO / APROVADO_COM_COMENTARIOS), o autor corrige o PDF DENTRO da
// mesma revisão (R0 permanece R0): o filePath/fileHash são substituídos e um
// NOVO carimbo ApprovalWorkflow (stage VERIFICACAO, status PENDENTE) reinicia
// o ciclo interno. Nenhuma nova revisão é criada no banco.
export const internalUpdateRevision = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.userId;
    const documentId = Number(req.params.id);
    const revisionId = Number(req.params.revId);
    const file = req.file;

    if (!userId) {
      res.status(401).json({ error: 'Usuário não autenticado.' });
      return;
    }

    if (isNaN(documentId) || isNaN(revisionId)) {
      res.status(400).json({ error: 'ID do documento ou da revisão inválido.' });
      return;
    }

    if (!file) {
      res.status(400).json({ error: 'Nenhum arquivo corrigido foi submetido.' });
      return;
    }

    const revision = await prisma.revision.findUnique({
      where: { id: revisionId },
      include: {
        document: { select: { id: true, contractId: true, documentTypeId: true } },
        approvalWorkflows: { orderBy: { requestedAt: 'asc' } },
      },
    });

    if (!revision || revision.documentId !== documentId) {
      res.status(404).json({ error: 'Revisão não encontrada para este documento.' });
      return;
    }

    // FASE 3.3: bloqueia correção interna quando outro usuário detém o check-out.
    if (revision.checkedOutById !== null && revision.checkedOutById !== userId) {
      res.status(409).json({
        error: 'Esta revisão está em check-out por outro usuário.',
        code: 'REVISION_CHECKED_OUT',
      });
      return;
    }

    // ── RBAC multi-tenant (Etapa 2.6): apenas o Time interno
    // (GESTOR/COORDENADOR/ENGENHEIRO) do contrato corrige; usuários Cliente
    // (isClient) jamais reenviam internamente.
    const actor = await prisma.user.findUnique({
      where: { id: userId },
      select: { isClient: true },
    });

    const membership = await prisma.contractMembership.findUnique({
      where: { userId_contractId: { userId, contractId: revision.document.contractId } },
    });

    if (
      actor?.isClient ||
      !membership ||
      !['GESTOR', 'COORDENADOR', 'ENGENHEIRO'].includes(membership.role)
    ) {
      res.status(403).json({
        error: 'Acesso negado: apenas o Time interno (Engenharia/Coordenação) pode enviar correções internas.',
      });
      return;
    }

    // ── GATEKEEPER DE RETRABALHO INTERNO (PATCH 10.3) ────────────────────
    // A correção interna só é válida quando o último carimbo é um retorno do
    // fluxo interno (Verificação ou Coordenação com REPROVADO/COM COMENTÁRIOS).
    // Isso impede burlar a Análise do Cliente via esta rota.
    const approvals = revision.approvalWorkflows ?? [];

    const hasOpenPending = approvals.some(
      (approval) => approval.status === ApprovalStatus.PENDENTE
    );
    if (hasOpenPending) {
      res.status(409).json({
        error:
          'Existe uma análise pendente para esta revisão. Aguarde a conclusão do carimbo antes de enviar nova correção.',
      });
      return;
    }

    const latestStamp =
      approvals.length > 0 ? approvals[approvals.length - 1] : undefined;

    const isInternalRework =
      !!latestStamp &&
      (latestStamp.stage === ApprovalStage.VERIFICACAO ||
        latestStamp.stage === ApprovalStage.APROVACAO) &&
      (latestStamp.status === ApprovalStatus.REPROVADO ||
        latestStamp.status === ApprovalStatus.APROVADO_COM_COMENTARIOS);

    if (!isInternalRework) {
      res.status(403).json({
        error:
          'GATEKEEPER: A Correção Interna só é permitida quando o fluxo interno (Verificação/Coordenação) ' +
          'devolveu a revisão. Retornos da Análise do Cliente exigem uma Nova Revisão Oficial.',
      });
      return;
    }

    // Substitui o físico da MESMA revisão (sem criar R+1)
    const { filePath, fileHash } = await uploadFileToS3(
      file.buffer,
      file.originalname,
      file.mimetype
    );

    const initialStamp = await WorkflowTemplateService.buildInitialStamp(
      revision.document.contractId,
      revision.document.documentTypeId
    );

    const updatedRevision = await prisma.$transaction(async (tx) => {
      // 1. Atualiza o arquivo e devolve a revisão ao ciclo (EM_REVISAO)
      const updated = await tx.revision.update({
        where: { id: revisionId },
        data: {
          filePath,
          fileHash,
          status: RevisionStatus.EM_REVISAO,
        },
        include: {
          approvalWorkflows: { orderBy: { requestedAt: 'asc' } },
        },
      });

      // 2. NOVO carimbo — reinicia o ciclo interno na mesma revisão.
      //    O histórico anterior é preservado (nunca sobrescrito).
      await tx.approvalWorkflow.create({
        data: {
          revisionId,
          requesterId: userId,
          status: ApprovalStatus.PENDENTE,
          ...initialStamp,
        },
      });

      // 3. Novo físico → OCR precisa reprocessar esta revisão
      await tx.document.update({
        where: { id: documentId },
        data: { ocrStatus: DocumentOcrStatus.PENDING },
      });

      return updated;
    });

    // INJEÇÃO ÉPICO 5: Disparo assíncrono SQS para OCR do arquivo corrigido
    try {
      await sendToOcrQueue(documentId, revisionId, filePath);
    } catch (sqsError) {
      console.error('[GED-OCR] Erro ao enviar correção interna para a fila SQS:', sqsError);
    }

    // ÉPICO 12: Trilha de Auditoria — Correção interna de revisão
    AuditService.log({
      userId,
      contractId: revision.document.contractId,
      action: 'INTERNAL_UPDATE_REVISION',
      entity: 'Revision',
      entityId: revisionId,
      details: {
        documentId,
        versionLabel: updatedRevision.versionLabel,
        fileHash,
      },
      ipAddress: req.ip ?? null,
    });

    res.status(200).json({
      message: `Correção interna registrada em ${updatedRevision.versionLabel}. O ciclo de Verificação foi reiniciado.`,
      revision: updatedRevision,
    });
  } catch (error) {
    console.error('[GED Engenharia] Erro ao processar a correção interna:', error);
    res.status(500).json({ error: 'Erro interno ao registrar a correção interna.' });
  }
};

// ── FASE 3.3: CHECK-OUT / CHECK-IN DE REVISÃO ────────────────────────
// POST /documents/:id/revisions/:revId/checkout → bloqueia a revisão mais
// recente para edição (apenas Time interno autorizado do contrato).
// POST /documents/:id/revisions/:revId/checkin  → libera o bloqueio (dono).
const REVISION_LOCK_ERROR_STATUS: Record<string, number> = {
  REVISION_NOT_FOUND: 404,
  REVISION_ACCESS_DENIED: 403,
  REVISION_NOT_EDITABLE: 409,
  REVISION_ALREADY_CHECKED_OUT: 409,
  REVISION_NOT_CHECKED_OUT: 409,
};

const parseRevisionLockParams = (
  req: AuthRequest
): { userId: number; documentId: number; revisionId: number } | null => {
  const userId = req.userId;
  const documentId = Number(req.params.id);
  const revisionId = Number(req.params.revId);
  if (
    !userId ||
    !Number.isInteger(documentId) ||
    documentId <= 0 ||
    !Number.isInteger(revisionId) ||
    revisionId <= 0
  ) {
    return null;
  }
  return { userId, documentId, revisionId };
};

export const checkoutRevision = async (req: AuthRequest, res: Response): Promise<void> => {
  const params = parseRevisionLockParams(req);
  if (!params) {
    res.status(400).json({ error: 'IDs de documento ou revisão inválidos.' });
    return;
  }
  const { userId, documentId, revisionId } = params;
  const contractId = req.contractId;

  try {
    const revision = await DocumentService.checkoutRevision(documentId, revisionId, userId);
    if (contractId) {
      await AuditService.log({
        userId,
        contractId,
        action: 'REVISION_CHECKOUT',
        entity: 'Revision',
        entityId: revision.id,
        details: { documentId, versionLabel: revision.versionLabel },
        ipAddress: req.ip ?? null,
      });
    }
    res.status(200).json(revision);
  } catch (error: any) {
    const status = error?.code ? REVISION_LOCK_ERROR_STATUS[error.code] : undefined;
    if (status) {
      res.status(status).json({ error: error.message, code: error.code });
      return;
    }
    console.error('[GED Engenharia] Erro ao realizar check-out da revisão:', error);
    res.status(500).json({ error: 'Erro interno ao realizar check-out da revisão.' });
  }
};

export const checkinRevision = async (req: AuthRequest, res: Response): Promise<void> => {
  const params = parseRevisionLockParams(req);
  if (!params) {
    res.status(400).json({ error: 'IDs de documento ou revisão inválidos.' });
    return;
  }
  const { userId, documentId, revisionId } = params;
  const contractId = req.contractId;

  try {
    const revision = await DocumentService.checkinRevision(documentId, revisionId, userId);
    if (contractId) {
      await AuditService.log({
        userId,
        contractId,
        action: 'REVISION_CHECKIN',
        entity: 'Revision',
        entityId: revision.id,
        details: { documentId, versionLabel: revision.versionLabel },
        ipAddress: req.ip ?? null,
      });
    }
    res.status(200).json(revision);
  } catch (error: any) {
    const status = error?.code ? REVISION_LOCK_ERROR_STATUS[error.code] : undefined;
    if (status) {
      res.status(status).json({ error: error.message, code: error.code });
      return;
    }
    console.error('[GED Engenharia] Erro ao realizar check-in da revisão:', error);
    res.status(500).json({ error: 'Erro interno ao realizar check-in da revisão.' });
  }
};

// ÉPICO 13: Webhook Recebedor do Worker Python (OCR Local / PyMuPDF).
// Recebe o texto extraído do PDF e grava na Revision, além de atualizar o
// status de OCR do documento. Retroativo ao ÉPICO 5 (AWS Textract) quando o
// payload antigo `{ ocrStatus, metadata }` continua sendo aceito.
export const updateMetadataWebhook = async (req: Request, res: Response): Promise<void> => {
  const { id } = req.params;
  const body = req.body ?? {};

  // ── NOVO FORMATO (ÉPICO 13): { documentId, revisionId, status, extractedText } ──
  const hasRevisionPayload = typeof body.revisionId === 'number' && !!body.status;

  if (hasRevisionPayload) {
    try {
      const revisionId = Number(body.revisionId);
      const documentId = Number(body.documentId ?? id);
      const status = body.status === 'FAILED' ? DocumentOcrStatus.FAILED : DocumentOcrStatus.COMPLETED;

      const scope = await resolveDocumentScope(documentId);
      if (!scope) {
        res.status(404).json({ error: 'Revisão não encontrada para este documento.' });
        return;
      }

      const updated = await runWithTenant(
        { contractId: scope.contractId, organizationId: scope.organizationId },
        () =>
          prisma.$transaction(async (tx) => {
            // 1. Grava o texto extraído na revisão correspondente
            const existingRevision = await tx.revision.findFirst({
              where: { id: revisionId, documentId },
              select: { id: true },
            });
            if (!existingRevision) {
              throw new Error('REVISION_DOCUMENT_MISMATCH');
            }

            const revision = await tx.revision.update({
              where: { id: revisionId },
              data: { extractedText: body.extractedText ?? null },
              select: { id: true, documentId: true },
            });

            // 2. Atualiza o status de OCR do documento (mantém o Document como fonte
            //    para a exibição do badge de OCR no detalhamento)
            const updatedDocument = await tx.document.update({
              where: { id: Number(documentId) },
              data: { ocrStatus: status as DocumentOcrStatus },
            });

            return { revision, updatedDocument };
          })
      );

      res.status(200).json(updated);
    } catch (error) {
      if (error instanceof Error && error.message === 'REVISION_DOCUMENT_MISMATCH') {
        res.status(404).json({ error: 'Revisão não encontrada para este documento.' });
        return;
      }
      console.error(`[GED-API] Falha ao gravar texto extraído via Webhook (Doc ID: ${id}):`, error);
      res.status(500).json({ error: 'Erro interno ao gravar o texto extraído do OCR.' });
    }
    return;
  }

  // ── FORMATO LEGADO (ÉPICO 5): { ocrStatus, metadata } ──
  const { ocrStatus, metadata } = body;
  try {
    const documentId = Number(id);
    const scope = await resolveDocumentScope(documentId);
    if (!scope) {
      throw new Error('DOCUMENT_NOT_FOUND');
    }

    const updatedDocument = await runWithTenant(
      { contractId: scope.contractId, organizationId: scope.organizationId },
      () =>
        prisma.document.update({
          where: { id: documentId },
          data: {
            ocrStatus: ocrStatus as DocumentOcrStatus,
            projectNumber: metadata?.projectNumber,
            extractedRevision: metadata?.revision,
            extractedMetadata: metadata?.rawTextractPayload,
          },
        })
    );

    res.status(200).json(updatedDocument);
  } catch (error) {
    console.error(`[GED-API] Falha ao atualizar metadados via Webhook (Doc ID: ${id}):`, error);
    res.status(500).json({ error: 'Erro interno ao atualizar os metadados do OCR.' });
  }
};

// ── PATCH 10.4: ISOLAMENTO DO PORTAL DO CLIENTE ─────────────────────────
// Helper central: identifica se o requisitante é um ator externo (Cliente).
// O JWT carrega apenas o userId; o flag isClient é lido da fonte de verdade
// (tabela User) a cada requisição para evitar privilégios em tokens antigos.
const getActorIsClient = async (userId: number): Promise<boolean> => {
  const actor = await prisma.user.findUnique({
    where: { id: userId },
    select: { isClient: true },
  });
  return actor?.isClient ?? false;
};

// ÉPICO 8: Listagem de documentos do contrato com Busca Avançada (filtros combináveis)
export const listDocuments = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.userId;
    const contractId = Number(req.params.id);

    if (!userId) {
      res.status(401).json({ error: 'Usuário não autenticado.' });
      return;
    }

    if (isNaN(contractId)) {
      res.status(400).json({ error: 'ID do contrato inválido.' });
      return;
    }

    // Validação Zod dos query params de busca avançada (busca, disciplinaId, pacoteId)
    const filters = documentListQuerySchema.parse(req.query);

    const scope = await resolveContractScope(contractId);
    if (!scope) {
      res.status(403).json({ error: 'Acesso negado a este contrato.' });
      return;
    }

    // PATCH 10.4: Cliente só lista documentos que chegaram ao estágio CLIENTE.
    const documents = await runWithTenant(
      { userId, contractId, organizationId: scope.organizationId },
      async () => {
        const isClient = await getActorIsClient(userId);
        // Delega a query + verificação de RBAC (multi-tenant) para o service
        return DocumentService.listDocuments(contractId, userId, filters, { isClient });
      }
    );

    res.status(200).json(documents);
  } catch (error: any) {
    if (error?.name === 'ZodError') {
      res.status(400).json({ error: error.issues?.map((i: any) => i.message).join('; ') || 'Query params inválidos.' });
      return;
    }
    if (error?.code === 'ACCESS_DENIED') {
      res.status(403).json({ error: 'Acesso negado a este contrato.' });
      return;
    }
    console.error('[GED Engenharia] Erro ao listar documentos:', error);
    res.status(500).json({ error: 'Erro interno ao listar os documentos.' });
  }
};

// ── ÉPICO 11: EXPORTAÇÃO DE MDR (Master Document Register) ─────────────
// GET /documents/export/mdr?contractId=X
// Retorna um arquivo .xlsx com todos os metadados consolidados do contrato.
export const exportMDR = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.userId;
    const contractId = Number(req.query.contractId);

    if (!userId) {
      res.status(401).json({ error: 'Usuário não autenticado.' });
      return;
    }

    if (isNaN(contractId)) {
      res.status(400).json({ error: 'O parâmetro contractId é obrigatório e deve ser um número válido.' });
      return;
    }

    const buffer = await DocumentService.exportMDR(contractId, userId);

    const contract = await prisma.contract.findUnique({
      where: { id: contractId },
      select: { codigo: true },
    });

    const dateStr = new Date().toISOString().slice(0, 10);
    const filename = `MDR_${contract?.codigo ?? contractId}_${dateStr}.xlsx`;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.status(200).send(buffer);
  } catch (error: any) {
    if (error?.code === 'ACCESS_DENIED') {
      res.status(403).json({ error: 'Acesso negado a este contrato.' });
      return;
    }
    console.error('[GED Engenharia] Erro ao exportar MDR:', error);
    res.status(500).json({ error: 'Erro interno ao gerar a exportação do MDR.' });
  }
};

// ÉPICO 8: Detalhamento de Documento (Single Source of Truth)
export const getDocumentById = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.userId;
    const documentId = Number(req.params.id);

    if (!userId) {
      res.status(401).json({ error: 'Usuário não autenticado.' });
      return;
    }

    if (isNaN(documentId)) {
      res.status(400).json({ error: 'ID do documento inválido.' });
      return;
    }

    // PATCH 10.4: Cliente não acessa documentos que não chegaram ao estágio
    // CLIENTE (o service devolve null → 403 abaixo, sem vazamento de existência)
    // e recebe apenas os carimbos visíveis (estágio CLIENTE, sem "roupa suja").
    const isClient = await getActorIsClient(userId);

    // Delega a query complexa + verificação de RBAC (multi-tenant) para o service
    const document = await DocumentService.findDocumentById(documentId, userId, { isClient });

    if (!document) {
      // Retorna 403 para não vazar a existência do documento a usuários não autorizados
      // (inclui o caso PATCH 10.4: documento ainda preso no ciclo interno)
      res.status(403).json({ error: 'Acesso negado ou documento não encontrado.' });
      return;
    }

    res.status(200).json(document);
  } catch (error) {
    console.error('[GED Engenharia] Erro ao buscar detalhes do documento:', error);
    res.status(500).json({ error: 'Erro interno ao buscar os detalhes do documento.' });
  }
};
