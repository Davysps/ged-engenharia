import { Response } from 'express';
import { prisma } from '../../prisma';
import { runWithTenant } from '../../lib/tenantContext';
import { resolveApprovalScope } from '../../lib/db/adminBootstrap';
import { AuthRequest } from '../../middlewares/auth.middleware';
import {
  ApprovalStatus,
  ApprovalStage,
  Prisma,
  RevisionStatus,
  type ContractRole,
} from '@prisma/client';
import { approvalActionSchema } from './approval.schemas';
import { uploadFileToS3 } from '../../services/s3.service';
import { AuditService } from '../audit/audit.service';
import { WorkflowTemplateService } from '../workflowTemplates/workflowTemplate.service';
import {
  findUnknownChecklistLabels,
  mergeChecklist,
  parseStoredChecklist,
  pendingChecklistLabels,
} from '../../lib/approvalChecklist';
import { computeApprovalSignature } from '../../lib/approvalSignature';
import { EmailOutboxService } from '../../services/emailOutbox.service';
import { buildClientDecisionEmail } from '../../lib/mail/emailTemplates';
import { WebhookService } from '../webhooks/webhook.service';
import { sseHub } from '../portal/sseHub';

const STAGE_LABEL: Record<ApprovalStage, string> = {
  VERIFICACAO: 'Verificação (Time Interno)',
  APROVACAO: 'Aprovação (Coordenação)',
  CLIENTE: 'Análise do Cliente',
};

export const getPendingApprovals = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.userId!;

    const contractId = parseInt(req.query.contractId as string, 10);
    if (isNaN(contractId)) {
      res.status(400).json({ error: 'O contractId fornecido na requisição é inválido.' });
      return;
    }

    const membership = await prisma.contractMembership.findUnique({
      where: {
        userId_contractId: { userId, contractId }
      }
    });

    if (!membership) {
      res.status(403).json({ error: 'Acesso negado a este contrato.' });
      return;
    }

    // ── PATCH 10.4: ISOLAMENTO DO PORTAL DO CLIENTE ─────────────────────
    // PREMISSA MÁXIMA: o Cliente é "cego" para os processos internos.
    // Se o requisitante for isClient, a fila exposta contém APENAS carimbos
    // do estágio CLIENTE (a "Minha Análise"). A fila interna de Verificação/
    // Coordenação (retrabalho do time) nunca é exposta ao ator externo.
    const actor = await prisma.user.findUnique({
      where: { id: userId },
      select: { isClient: true }
    });
    const isClient = actor?.isClient ?? false;

    const pending = await prisma.approvalWorkflow.findMany({
      where: {
        status: ApprovalStatus.PENDENTE,
        ...(isClient ? { stage: ApprovalStage.CLIENTE } : {}),
        revision: {
          document: {
            contractId: contractId
          }
        }
      },
      include: {
        revision: {
          include: {
            document: {
              include: { contractDiscipline: true }
            }
          }
        },
        requester: {
          select: { nome: true }
        }
      },
      orderBy: { requestedAt: 'desc' }
    });

    // PATCH 10.2: Expõe o estágio do carimbo (Verificação/Aprovação/Cliente)
    const formattedPending = pending.map(p => ({
      id: p.id,
      codigoDocumento: p.revision.document.codigoDocumento,
      revisao: p.revision.versionLabel,
      disciplina: p.revision.document.contractDiscipline?.nome ?? 'Não definida',
      solicitante: p.requester?.nome || 'Sistema',
      dataSolicitacao: p.requestedAt.toISOString(),
      stage: p.stage,
      stageLabel: STAGE_LABEL[p.stage],
      isClient: p.isClient,
      // FASE 4.2: checklist do carimbo e dados de SLA/papel exigido
      checklist: parseStoredChecklist(p.checklist),
      dueAt: p.dueAt ? p.dueAt.toISOString() : null,
      requiredRole: p.requiredRole,
    }));

    res.status(200).json(formattedPending);
  } catch (error: any) {
    console.error('[ApprovalController GET] Erro FATAL:', error?.message || error);
    res.status(500).json({ error: `Erro no Servidor: ${error?.message}` });
  }
};

/**
 * PATCH 10.2 — MÁQUINA DE ESTADOS DE ENGENHARIA
 *
 * Cada carimbo do fluxo é um registro ApprovalWorkflow independente (histórico
 * preservado, nunca sobrescrito). A transição depende do estágio (stage) do
 * carimbo que está sendo decidido:
 *
 * ┌───────────────┬───────────────────────────────┬──────────────────────────────┐
 * │ Estágio       │ APROVADO (limpo)              │ APROVADO_C/ COMENT. / REPROV │
 * ├───────────────┼───────────────────────────────┼──────────────────────────────┤
 * │ VERIFICACAO   │ Avança p/ Aprovação (Coord.)  │ Revisão Verificação (retorno)│
 * │ APROVACAO     │ APROVADO — documento trava    │ Revisão Aprovação (retorno)  │
 * │ CLIENTE       │ APROVADO final                │ Nova versão oficial exigida  │
 * └───────────────┴───────────────────────────────┴──────────────────────────────┘
 */
export const handleApprovalAction = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.userId!;

    const approvalId = parseInt(req.params.id as string, 10);
    if (isNaN(approvalId)) {
      res.status(400).json({ error: 'ID de aprovação inválido.' });
      return;
    }

    // PATCH 10.2: Payload via multipart/form-data (multer preenche req.body)
    const parsed = approvalActionSchema.parse({
      status: req.body.status,
      comments: req.body.comments,
      checklist: req.body.checklist,
    });
    const { status, comments, checklist: submittedChecklist } = parsed;

    // ── Upload opcional do PDF comentado ──────────────────────────────────
    // Só é permitido anexar arquivo nos carimbos que exigem retorno ao autor:
    // APROVADO_COM_COMENTARIOS ou REPROVADO.
    let commentedFileUrl: string | null = null;
    if (req.file) {
      if (status !== ApprovalStatus.APROVADO_COM_COMENTARIOS && status !== ApprovalStatus.REPROVADO) {
        res.status(400).json({
          error: 'O anexo de arquivo comentado só é permitido ao aprovar com comentários ou reprovar.',
        });
        return;
      }
      const { filePath } = await uploadFileToS3(req.file.buffer, req.file.originalname, req.file.mimetype);
      commentedFileUrl = filePath;
    }

    // Regras do motor estrito: comentário é obrigatório ao aprovar com comentários ou reprovar
    let actionComments: string | null = null;
    if (status === ApprovalStatus.APROVADO_COM_COMENTARIOS || status === ApprovalStatus.REPROVADO) {
      if (!comments || !comments.trim()) {
        res.status(400).json({
          error:
            status === ApprovalStatus.REPROVADO
              ? 'Justificativa técnica é obrigatória ao reprovar.'
              : 'O comentário é obrigatório ao aprovar com comentários.',
        });
        return;
      }
      actionComments = comments.trim();
    }

    const actionWorkflow = status as ApprovalStatus;

    const scope = await resolveApprovalScope(approvalId);
    if (!scope) {
      res.status(404).json({ error: 'Fluxo de aprovação não encontrado.' });
      return;
    }

    await runWithTenant(
      { userId, contractId: scope.contractId, organizationId: scope.organizationId },
      async () => {
        const workflow = await prisma.approvalWorkflow.findUnique({
          where: { id: approvalId },
          include: {
            // FASE 4.1: template do carimbo (quando criado a partir de template)
            templateStage: {
              include: {
                template: {
                  include: { stages: { orderBy: { ordem: 'asc' } } },
                },
              },
            },
            revision: {
              include: {
                document: {
                  include: {
                    contract: { select: { nome: true } },
                  },
                },
                approvalWorkflows: { orderBy: { requestedAt: 'asc' } }
              }
            }
          }
        });

        if (!workflow) {
          res.status(404).json({ error: 'Fluxo de aprovação não encontrado.' });
          return;
        }

        if (workflow.status !== ApprovalStatus.PENDENTE) {
          res.status(400).json({ error: 'Este carimbo já foi processado anteriormente.' });
          return;
        }

        const contractId = workflow.revision.document.contractId;

        // ÉPICO 10: Identificação de ator — membros externos (Cliente) marcados com isClient
        const actor = await prisma.user.findUnique({
          where: { id: userId },
          select: { isClient: true }
        });
        const isClient = actor?.isClient ?? false;

        const membership = await prisma.contractMembership.findUnique({
          where: { userId_contractId: { userId, contractId } }
        });

        // ── GATEKEEPER POR ESTÁGIO (PATCH 10.2 / Etapa 2.6) ──────────────────
        // Análise do Cliente: SOMENTE o ator externo (isClient: true) responde.
        // Carimbos internos:
        //   VERIFICACAO → Time interno (ENGENHEIRO/GESTOR/COORDENADOR)
        //   APROVACAO   → Coordenação (GESTOR/COORDENADOR apenas)
        const stage = workflow.stage;

        if (stage === ApprovalStage.CLIENTE) {
          // Isolamento multi-tenant: o Cliente precisa ser membro do contrato do documento
          if (!isClient) {
            res.status(403).json({
              error: 'Acesso negado: apenas o Cliente pode responder à Análise pós-emissão.',
            });
            return;
          }
          // Portal do cliente: vínculo via ClientMembership no cliente dono do
          // contrato (usuários externos não possuem ContractMembership).
          const clientMembership = await prisma.clientMembership.findFirst({
            where: {
              userId,
              client: { contracts: { some: { id: contractId } } },
            },
            select: { id: true, role: true },
          });
          if (!clientMembership) {
            res.status(403).json({ error: 'Acesso negado: você não é membro deste cliente.' });
            return;
          }
          if (!['CLIENT_ADMIN', 'CLIENT_REVIEWER'].includes(clientMembership.role)) {
            res.status(403).json({
              error: 'Acesso negado: perfil do portal somente leitura não pode registrar decisões.',
              code: 'CLIENT_VIEWER_READ_ONLY',
            });
            return;
          }
        } else {
          // FASE 4.1: papel exigido pelo template prevalece sobre o padrão.
          const internalRoles = workflow.requiredRole
            ? [workflow.requiredRole]
            : stage === ApprovalStage.APROVACAO
              ? ['GESTOR', 'COORDENADOR']
              : ['GESTOR', 'COORDENADOR', 'ENGENHEIRO'];
          if (!membership || !internalRoles.includes(membership.role) || isClient) {
            res.status(403).json({
              error: 'Acesso negado: Perfil insuficiente para realizar esta aprovação interna.',
            });
            return;
          }
        }

        // ── FASE 4.2: CHECKLIST DE REVISÃO ───────────────────────────────
        // O checklist canônico vive no carimbo (copiado do template do estágio
        // na criação). Itens desconhecidos são rejeitados; aprovar sem ressalvas
        // exige todos os itens concluídos.
        const storedChecklist = parseStoredChecklist(workflow.checklist);
        if (storedChecklist.length > 0 && submittedChecklist) {
          const unknownLabels = findUnknownChecklistLabels(storedChecklist, submittedChecklist);
          if (unknownLabels.length > 0) {
            res.status(400).json({
              error: `Itens de checklist não pertencem a este carimbo: ${unknownLabels.join(', ')}.`,
            });
            return;
          }
        }
        const mergedChecklist =
          storedChecklist.length > 0
            ? mergeChecklist(storedChecklist, submittedChecklist)
            : submittedChecklist && submittedChecklist.length > 0
              ? mergeChecklist([], submittedChecklist)
              : null;
        if (status === ApprovalStatus.APROVADO && mergedChecklist) {
          const pendingLabels = pendingChecklistLabels(mergedChecklist);
          if (pendingLabels.length > 0) {
            res.status(400).json({
              error: `Conclua todos os itens do checklist antes de aprovar sem ressalvas. Pendentes: ${pendingLabels.join(', ')}.`,
            });
            return;
          }
        }

        // ── TRANSIÇÃO DE ESTADO DA MÁQUINA ────────────────────────────────
        // Define o novo status da revisão e se um próximo carimbo deve ser criado
        // (nunca sobrescreve o carimbo atual: cada transição cria um registro novo).
        let nextRevisionStatus: RevisionStatus = workflow.revision.status;
        let nextStamp: {
          stage: ApprovalStage;
          templateStageId: number | null;
          requiredRole: ContractRole | null;
          dueAt: Date | null;
        } | null = null;

        if (stage === ApprovalStage.VERIFICACAO) {
          if (status === ApprovalStatus.APROVADO) {
            // Verificação limpa → avança para o próximo estágio interno
            if (workflow.templateStage) {
              // FASE 4.1: template decide se há Coordenação (APROVACAO) e SLA/papel.
              nextStamp = WorkflowTemplateService.buildNextInternalStamp(
                workflow.templateStage.template.stages,
                stage
              );
              nextRevisionStatus = nextStamp ? RevisionStatus.EM_REVISAO : RevisionStatus.APROVADO;
            } else {
              // Verificação limpa → avança para o Carimbo 2 (Coordenação)
              nextRevisionStatus = RevisionStatus.EM_REVISAO;
              nextStamp = {
                stage: ApprovalStage.APROVACAO,
                templateStageId: null,
                requiredRole: null,
                dueAt: null,
              };
            }
          } else {
            // Retorno ao autor → Revisão Verificação
            nextRevisionStatus = RevisionStatus.REJEITADO;
          }
        } else if (stage === ApprovalStage.APROVACAO) {
          if (status === ApprovalStatus.APROVADO) {
            // Coordenação aprovou limpo → documento trava, aguardando GRD
            nextRevisionStatus = RevisionStatus.APROVADO;
          } else {
            // Retorno ao autor → Revisão Aprovação
            nextRevisionStatus = RevisionStatus.REJEITADO;
          }
        } else {
          // CLIENTE — avaliação final pós-emissão
          if (status === ApprovalStatus.APROVADO) {
            nextRevisionStatus = RevisionStatus.APROVADO;
          } else {
            // Aprovado com comentários ou reprovado → exige nova versão oficial
            nextRevisionStatus = RevisionStatus.REJEITADO;
          }
        }

        // ── FASE 4.2: ASSINATURA ELETRÔNICA DO PARECER ─────────────────────
        // SHA-256 canônico de contrato, carimbo, revisão, hash do arquivo,
        // estágio, decisão, revisor, timestamp, IP, comentário e checklist.
        const reviewedAt = new Date();
        const signerIp = req.ip ?? null;
        const signatureHash = computeApprovalSignature({
          contractId,
          approvalId,
          revisionId: workflow.revisionId,
          fileHash: workflow.revision.fileHash ?? '',
          stage,
          status: actionWorkflow,
          reviewerId: userId,
          reviewedAt,
          ip: signerIp,
          comments: actionComments,
          checklist: mergedChecklist,
        });

        await prisma.$transaction(async (tx) => {
          await tx.approvalWorkflow.update({
            where: { id: approvalId },
            data: {
              status: actionWorkflow,
              reviewer: { connect: { id: userId } },
              reviewedAt,
              comments: actionComments,
              commentedFileUrl: commentedFileUrl,
              isClient: isClient,
              signatureHash,
              signerIp,
              ...(mergedChecklist
                ? { checklist: mergedChecklist as unknown as Prisma.InputJsonValue }
                : {}),
            }
          });

          await tx.revision.update({
            where: { id: workflow.revisionId },
            data: { status: nextRevisionStatus }
          });

          // Gera o próximo carimbo PENDENTE (novo registro — histórico preservado)
          if (nextStamp) {
            await tx.approvalWorkflow.create({
              data: {
                revisionId: workflow.revisionId,
                requesterId: workflow.requesterId,
                status: ApprovalStatus.PENDENTE,
                ...nextStamp,
              }
            });
          }
        });

        // ÉPICO 12: Trilha de Auditoria — Aprovação/Rejeição de revisão
        AuditService.log({
          userId,
          contractId,
          action: `APPROVAL_${status}`,
          entity: 'ApprovalWorkflow',
          entityId: approvalId,
          details: {
            revisionId: workflow.revisionId,
            documentId: workflow.revision.document.id,
            codigoDocumento: workflow.revision.document.codigoDocumento,
            versionLabel: workflow.revision.versionLabel,
            stage,
            previousStatus: workflow.status,
            newRevisionStatus: nextRevisionStatus,
            hasComments: !!actionComments,
            hasCommentedFile: !!commentedFileUrl,
            isClient,
            checklist: mergedChecklist,
            signatureHash,
          },
          ipAddress: req.ip ?? null,
        });

        // ── FASE 4.4: SSE + webhook de saída + e-mail transacional ──────
        const documentId = workflow.revision.document.id;
        const documentCode = workflow.revision.document.codigoDocumento;
        const versionLabel = workflow.revision.versionLabel;

        sseHub.publishToContract(contractId, 'inbox.updated', {
          type: 'APPROVAL_DECIDED',
          approvalId,
          documentId,
          revisionId: workflow.revisionId,
          stage,
          status,
          isClient,
        });

        await WebhookService.emitEventSafe(contractId, 'approval.decided', {
          approvalId,
          documentId,
          revisionId: workflow.revisionId,
          codigoDocumento: documentCode,
          versionLabel,
          stage,
          status,
          isClient,
          signatureHash,
        });

        if (isClient && stage === ApprovalStage.CLIENTE && workflow.requesterId) {
          const requester = await prisma.user.findUnique({
            where: { id: workflow.requesterId },
            select: { email: true, nome: true, isClient: true },
          });
          if (requester?.email && !requester.isClient) {
            const appUrl = process.env.APP_URL ?? 'http://localhost:5173';
            const content = buildClientDecisionEmail({
              recipientName: requester.nome,
              contractName: workflow.revision.document.contract.nome,
              documentCode,
              revisionLabel: versionLabel,
              status,
              portalUrl: `${appUrl}/documentos/${documentId}`,
            });
            await EmailOutboxService.enqueueSafe({
              to: requester.email,
              ...content,
              template: 'client_decision',
              contractId,
              metadata: {
                approvalId,
                documentId,
                revisionId: workflow.revisionId,
                status,
              },
            });
          }
        }

        res.status(200).json({
          message: `Documento processado como ${status} com sucesso.`,
          stage: stage,
          signatureHash,
        });
      }
    );
  } catch (error: any) {
    if (error?.name === 'ZodError') {
      res.status(400).json({ error: error.issues?.map((i: any) => i.message).join('; ') || 'Payload inválido.' });
      return;
    }
    console.error(`[ApprovalController POST] Erro FATAL:`, error);
    const errorMessage = error?.message || 'Falha catastrófica desconhecida no servidor.';
    res.status(500).json({ error: `Erro no Servidor: ${errorMessage}` });
  }
};