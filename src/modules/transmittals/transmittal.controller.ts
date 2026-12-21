import { Request, Response, RequestHandler } from 'express';
import { prisma } from '../../prisma';
import {
  ApprovalStatus,
  ApprovalStage,
  Prisma,
  DocumentFormat,
  InformationState,
  SuitabilityCode,
  TransmittalRecipientType,
} from '@prisma/client';
import { runWithTenant } from '../../lib/tenantContext';
import {
  resolveTransmittalRecipientScope,
  resolveTransmittalScope,
} from '../../lib/db/adminBootstrap';
import {
  acknowledgeTransmittalSchema,
  createTransmittalSchema,
} from './transmittal.schemas';
import { AuditService } from '../audit/audit.service';
import { WorkflowTemplateService } from '../workflowTemplates/workflowTemplate.service';
import {
  buildAcknowledgmentExpiry,
  buildAcknowledgmentUrl,
  computeTransmittalSnapshotHash,
  generateAcknowledgmentToken,
  hashAcknowledgmentToken,
  type TransmittalSnapshotItemInput,
} from '../../lib/transmittalSnapshot';
import { sendToTransmittalQueue, type TransmittalQueueItem } from '../../services/sqs.service';
import { EmailOutboxService } from '../../services/emailOutbox.service';
import {
  buildGrdAcknowledgmentEmail,
  buildPendingClientApprovalEmail,
} from '../../lib/mail/emailTemplates';
import { WebhookService } from '../webhooks/webhook.service';
import { sseHub } from '../portal/sseHub';

const RECIPIENT_PUBLIC_SELECT = {
  id: true,
  nome: true,
  email: true,
  organizacao: true,
  tipo: true,
  status: true,
  tokenExpiresAt: true,
  viewedAt: true,
  acknowledgedAt: true,
  acknowledgmentName: true,
  acknowledgmentIp: true,
  acknowledgmentNote: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.TransmittalRecipientSelect;

const ITEM_SNAPSHOT_SELECT = {
  id: true,
  revisionId: true,
  supersededRevisionId: true,
  codigoDocumento: true,
  titulo: true,
  disciplina: true,
  versionLabel: true,
  filePath: true,
  fileHash: true,
  format: true,
  informationState: true,
  suitabilityCode: true,
  originalFileName: true,
  pageCount: true,
  snapshotAt: true,
} satisfies Prisma.TransmittalItemSelect;

const ITEM_DETAIL_SELECT = {
  ...ITEM_SNAPSHOT_SELECT,
  supersededRevision: { select: { id: true, versionLabel: true } },
} satisfies Prisma.TransmittalItemSelect;

export class TransmittalController {
  public create: RequestHandler = async (req: Request, res: Response): Promise<void> => {
    try {
      const contractId = Number(req.params.contractId);
      const extractedId = (req as any).userId || (req as any).user?.id;
      const userId = Number(extractedId);

      if (!userId) {
        res.status(401).json({ error: 'Utilizador não autenticado no contexto da requisição.' });
        return;
      }

      // ÉPICO 10.1: Validação rigorosa do payload via Zod (substitui a sanitização manual)
      const parsed = createTransmittalSchema.parse(req.body);
      const {
        assunto,
        mensagem,
        destinatario,
        destinatarios,
        proposito,
        revisionIds: validRevisionIds,
        supersededRevisions,
        supersedesTransmittalId,
        acknowledgmentDueAt,
      } = parsed;

      const membership = await prisma.contractMembership.findFirst({
        where: { userId: userId, contractId: contractId },
      });

      if (!membership || !['GESTOR', 'COORDENADOR', 'ENGENHEIRO'].includes(membership.role)) {
        res.status(403).json({
          error:
            'Permissão negada. Apenas Gestores, Coordenadores ou Engenheiros podem emitir Transmittals.',
        });
        return;
      }

      if (new Set(validRevisionIds).size !== validRevisionIds.length) {
        res.status(400).json({ error: 'A GRD não pode conter revisões duplicadas no lote.' });
        return;
      }

      let parsedDueAt: Date | null = null;
      if (acknowledgmentDueAt) {
        parsedDueAt = new Date(acknowledgmentDueAt);
        if (Number.isNaN(parsedDueAt.getTime()) || parsedDueAt.getTime() <= Date.now()) {
          res.status(400).json({
            error: 'O prazo de acknowledgment deve ser uma data/hora futura válida.',
          });
          return;
        }
      }

      // ── GATEKEEPER DE GRD (ÉPICO 10.1) ──────────────────────────────────
      // Trava de segurança crítica: toda revisão do lote DEVE estar com o
      // status de aprovação final "APROVADO". Documento PENDENTE ou REPROVADO
      // bloqueia a emissão da Guia de Remessa com erro 400 (Bad Request).
      const batchRevisions = await prisma.revision.findMany({
        where: {
          id: { in: validRevisionIds },
          document: { contractId: contractId },
        },
        select: {
          id: true,
          status: true,
          versionLabel: true,
          filePath: true,
          fileHash: true,
          format: true,
          informationState: true,
          suitabilityCode: true,
          originalFileName: true,
          pageCount: true,
          documentId: true,
          document: {
            select: {
              codigoDocumento: true,
              titulo: true,
              documentTypeId: true,
              contractDiscipline: { select: { nome: true } },
            },
          },
        },
      });

      const foundIds = new Set(batchRevisions.map((r) => r.id));
      const unknownIds = validRevisionIds.filter((id) => !foundIds.has(id));
      if (unknownIds.length > 0) {
        res.status(400).json({
          error:
            'GATEKEEPER GRD: Um ou mais documentos do lote não pertencem a este contrato ou não existem.',
        });
        return;
      }

      const blocked = batchRevisions.filter((r) => r.status !== 'APROVADO');
      if (blocked.length > 0) {
        const blockedDesc = blocked
          .map((r) => `${r.document.codigoDocumento} (${r.versionLabel}) — ${r.status}`)
          .join('; ');
        res.status(400).json({
          error:
            'GATEKEEPER GRD: Todos os documentos do lote devem estar com o status final "APROVADO" ' +
            'para emissão da Guia de Remessa. Bloqueado(s): ' +
            blockedDesc +
            '.',
        });
        return;
      }

      // ── FASE 4.3: GRD substituída ───────────────────────────────────────
      let supersededTransmittal: {
        id: number;
        codigo: string;
        assunto: string;
      } | null = null;

      if (supersedesTransmittalId) {
        const candidate = await prisma.transmittal.findFirst({
          where: { id: supersedesTransmittalId, contractId },
          select: {
            id: true,
            codigo: true,
            assunto: true,
            _count: { select: { supersededByTransmittals: true } },
          },
        });
        if (!candidate) {
          res.status(400).json({
            error: 'A GRD a substituir não pertence a este contrato ou não existe.',
          });
          return;
        }
        if (candidate._count.supersededByTransmittals > 0) {
          res.status(409).json({
            error: 'Esta GRD já foi substituída por outra GRD.',
            code: 'TRANSMITTAL_ALREADY_SUPERSEDED',
          });
          return;
        }
        supersededTransmittal = {
          id: candidate.id,
          codigo: candidate.codigo,
          assunto: candidate.assunto,
        };
      }

      // ── FASE 4.3: revisões substituídas (item-level) ────────────────────
      const batchByRevisionId = new Map(batchRevisions.map((r) => [r.id, r]));
      const supersededByRevisionId = new Map<number, number>();
      const supersededVersionById = new Map<number, string>();

      if (supersededRevisions && supersededRevisions.length > 0) {
        const supersededIds = Array.from(
          new Set(supersededRevisions.map((pair) => pair.supersededRevisionId))
        );
        const supersededRows = await prisma.revision.findMany({
          where: {
            id: { in: supersededIds },
            document: { contractId },
          },
          select: { id: true, documentId: true, versionLabel: true },
        });
        const supersededRowById = new Map(supersededRows.map((row) => [row.id, row]));
        for (const row of supersededRows) {
          supersededVersionById.set(row.id, row.versionLabel);
        }

        for (const pair of supersededRevisions) {
          const batchRevision = batchByRevisionId.get(pair.revisionId);
          if (!batchRevision) {
            res.status(400).json({
              error: 'Uma revisão substituída referencia um item que não está no lote da GRD.',
            });
            return;
          }
          if (supersededByRevisionId.has(pair.revisionId)) {
            res.status(400).json({
              error: 'Uma revisão do lote não pode substituir mais de uma revisão.',
            });
            return;
          }
          if (pair.supersededRevisionId === pair.revisionId) {
            res.status(400).json({ error: 'Uma revisão não pode substituir a si mesma.' });
            return;
          }
          const supersededRow = supersededRowById.get(pair.supersededRevisionId);
          if (!supersededRow) {
            res.status(400).json({
              error:
                'A revisão substituída não pertence a este contrato ou não existe.',
            });
            return;
          }
          if (supersededRow.documentId !== batchRevision.documentId) {
            res.status(400).json({
              error: 'A revisão substituída deve pertencer ao mesmo documento da revisão do lote.',
            });
            return;
          }
          supersededByRevisionId.set(pair.revisionId, pair.supersededRevisionId);
        }
      }

      // ── FASE 4.3: destinatários múltiplos (com fallback legado) ─────────
      const recipientInputs =
        destinatarios && destinatarios.length > 0
          ? destinatarios.map((recipient) => ({
              nome: recipient.nome,
              email: recipient.email ?? null,
              organizacao: recipient.organizacao ?? null,
              tipo: recipient.tipo ?? 'EXTERNO',
            }))
          : destinatario && destinatario.trim().length > 0
            ? [
                {
                  nome: destinatario.trim(),
                  email: null as string | null,
                  organizacao: null as string | null,
                  tipo: 'EXTERNO' as const,
                },
              ]
            : [];

      const now = new Date();
      const tokenExpiresAt = buildAcknowledgmentExpiry(now, parsedDueAt);
      const generatedRecipients = recipientInputs.map((recipient) => {
        const { token, tokenHash } = generateAcknowledgmentToken();
        return { ...recipient, token, tokenHash, tokenExpiresAt };
      });

      // ── FASE 4.3: snapshot imutável do lote ─────────────────────────────
      const snapshotItems: TransmittalSnapshotItemInput[] = batchRevisions.map((rev) => ({
        revisionId: rev.id,
        codigoDocumento: rev.document.codigoDocumento,
        titulo: rev.document.titulo,
        disciplina: rev.document.contractDiscipline?.nome ?? null,
        versionLabel: rev.versionLabel,
        filePath: rev.filePath,
        fileHash: rev.fileHash,
        format: rev.format ?? null,
        informationState: rev.informationState ?? null,
        suitabilityCode: rev.suitabilityCode ?? null,
        originalFileName: rev.originalFileName ?? null,
        pageCount: rev.pageCount ?? null,
      }));
      const snapshotHash = computeTransmittalSnapshotHash(snapshotItems);

      const creator = await prisma.user.findUnique({
        where: { id: userId },
        select: { nome: true },
      });

      const created = await prisma.$transaction(async (tx) => {
        const transmittalCount = await tx.transmittal.count({ where: { contractId } });
        const codigo = `TR-${String(transmittalCount + 1).padStart(4, '0')}`;
        const legacyDestinatario =
          destinatario ??
          (recipientInputs[0]?.nome ? recipientInputs[0].nome.slice(0, 100) : null);

        const transmittal = await tx.transmittal.create({
          data: {
            contractId,
            codigo,
            assunto,
            mensagem: mensagem ?? null,
            destinatario: legacyDestinatario,
            proposito,
            createdById: userId,
            status: 'EM_PROCESSAMENTO',
            snapshotHash,
            acknowledgmentDueAt: parsedDueAt,
            supersedesTransmittalId: supersededTransmittal?.id ?? null,
            items: {
              create: snapshotItems.map((item) => ({
                revisionId: item.revisionId,
                supersededRevisionId: supersededByRevisionId.get(item.revisionId) ?? null,
                codigoDocumento: item.codigoDocumento,
                titulo: item.titulo,
                disciplina: item.disciplina,
                versionLabel: item.versionLabel,
                filePath: item.filePath,
                fileHash: item.fileHash,
                format: item.format as DocumentFormat | null,
                informationState: item.informationState as InformationState | null,
                suitabilityCode: item.suitabilityCode as SuitabilityCode | null,
                originalFileName: item.originalFileName,
                pageCount: item.pageCount,
                snapshotAt: now,
              })),
            },
          },
          include: { items: { select: ITEM_SNAPSHOT_SELECT } },
        });

        const recipientsCreated = [];
        for (const recipient of generatedRecipients) {
          const createdRecipient = await tx.transmittalRecipient.create({
            data: {
              transmittalId: transmittal.id,
              nome: recipient.nome,
              email: recipient.email,
              organizacao: recipient.organizacao,
              tipo: recipient.tipo as TransmittalRecipientType,
              tokenHash: recipient.tokenHash,
              tokenExpiresAt: recipient.tokenExpiresAt,
              status: 'PENDENTE',
            },
            select: RECIPIENT_PUBLIC_SELECT,
          });
          recipientsCreated.push({ ...createdRecipient, token: recipient.token });
        }

        await tx.transmittalDistributionLog.create({
          data: {
            transmittalId: transmittal.id,
            action: 'CREATED',
            userId,
            ipAddress: req.ip ?? null,
            details: {
              codigo,
              snapshotHash,
              recipientCount: recipientsCreated.length,
              revisionIds: validRevisionIds,
              supersedesTransmittalId: supersededTransmittal?.id ?? null,
              supersededRevisions: supersededRevisions ?? [],
              acknowledgmentDueAt: parsedDueAt ? parsedDueAt.toISOString() : null,
            },
          },
        });

        if (supersededTransmittal) {
          await tx.transmittalDistributionLog.create({
            data: {
              transmittalId: supersededTransmittal.id,
              action: 'SUPERSEDED',
              userId,
              ipAddress: req.ip ?? null,
              details: {
                byTransmittalId: transmittal.id,
                byCodigo: codigo,
              },
            },
          });
        }

        // ── PATCH 10.2: ANÁLISE DO CLIENTE PÓS-EMISSÃO ──────────────────
        // A emissão via GRD destrava o carimbo final do Cliente (isClient: true).
        // Cada revisão do lote recebe um novo registro ApprovalWorkflow (estágio
        // CLIENTE) — sem sobrescrever o histórico já existente.
        const docTypeByRevision = new Map(
          batchRevisions.map((rev) => [rev.id, rev.document.documentTypeId])
        );
        const clientStageAllowedByDocType = new Map<number | null, boolean>();

        for (const revisionId of validRevisionIds) {
          const documentTypeId = docTypeByRevision.get(revisionId) ?? null;
          let clientStageAllowed = clientStageAllowedByDocType.get(documentTypeId);
          if (clientStageAllowed === undefined) {
            clientStageAllowed = await WorkflowTemplateService.shouldRunClientStageForDocument(
              contractId,
              documentTypeId
            );
            clientStageAllowedByDocType.set(documentTypeId, clientStageAllowed);
          }
          if (!clientStageAllowed) continue;

          const hasPendingClientAnalysis = await tx.approvalWorkflow.findFirst({
            where: {
              revisionId,
              stage: ApprovalStage.CLIENTE,
              status: ApprovalStatus.PENDENTE,
            },
          });

          if (!hasPendingClientAnalysis) {
            await tx.approvalWorkflow.create({
              data: {
                revisionId,
                requesterId: userId,
                stage: ApprovalStage.CLIENTE,
                status: ApprovalStatus.PENDENTE,
              },
            });
          }
        }

        const sanitizedRecipients = recipientsCreated.map(({ token: _token, ...recipient }) => recipient);
        return {
          transmittal: { ...transmittal, destinatarios: sanitizedRecipients },
          acknowledgmentLinks: recipientsCreated.map((recipient) => ({
            recipientId: recipient.id,
            nome: recipient.nome,
            email: recipient.email,
            url: buildAcknowledgmentUrl(recipient.token),
          })),
        };
      });

      // ÉPICO 12: Trilha de Auditoria — Emissão de GRD
      AuditService.log({
        userId,
        contractId,
        action: 'EMIT_GRD',
        entity: 'Transmittal',
        entityId: created.transmittal.id,
        details: {
          codigo: created.transmittal.codigo,
          assunto,
          proposito,
          destinatario: created.transmittal.destinatario,
          destinatarios: created.transmittal.destinatarios.map((recipient) => ({
            id: recipient.id,
            nome: recipient.nome,
            email: recipient.email,
            organizacao: recipient.organizacao,
            tipo: recipient.tipo,
          })),
          revisionCount: validRevisionIds.length,
          revisionIds: validRevisionIds,
          snapshotHash,
          supersedesTransmittalId: supersededTransmittal?.id ?? null,
          supersededRevisions: supersededRevisions ?? [],
          acknowledgmentDueAt: parsedDueAt ? parsedDueAt.toISOString() : null,
        },
        ipAddress: req.ip ?? null,
      });

      // Fila do worker Python (capa PDF + ZIP com snapshot). Falha de fila não
      // bloqueia a emissão; a GRD permanece EM_PROCESSAMENTO para reprocessar.
      try {
        const queueItems: TransmittalQueueItem[] = snapshotItems.map((item) => {
          const supersededRevisionId = supersededByRevisionId.get(item.revisionId) ?? null;
          return {
            ...item,
            supersededRevisionId,
            supersededVersionLabel: supersededRevisionId
              ? supersededVersionById.get(supersededRevisionId) ?? null
              : null,
          };
        });
        await sendToTransmittalQueue({
          transmittalId: created.transmittal.id,
          contractId,
          codigo: created.transmittal.codigo,
          assunto,
          mensagem: mensagem ?? null,
          proposito,
          snapshotHash,
          acknowledgmentDueAt: parsedDueAt ? parsedDueAt.toISOString() : null,
          createdAt: created.transmittal.createdAt.toISOString(),
          createdBy: creator?.nome ?? '',
          supersedes: supersededTransmittal
            ? { codigo: supersededTransmittal.codigo, assunto: supersededTransmittal.assunto }
            : null,
          destinatarios: created.transmittal.destinatarios.map((recipient) => ({
            id: recipient.id,
            nome: recipient.nome,
            email: recipient.email,
            organizacao: recipient.organizacao,
            tipo: recipient.tipo,
          })),
          items: queueItems,
        });
      } catch (queueError) {
        console.error('[TransmittalController] Falha ao enfileirar GRD para o worker:', queueError);
      }

      // FASE 4.4: notificações transacionais (outbox), SSE e webhook de saída.
      // Best-effort: falha de notificação nunca desfaz a emissão da GRD.
      try {
        const contractInfo = await prisma.contract.findUnique({
          where: { id: contractId },
          select: { nome: true, clientId: true },
        });
        const contractName = contractInfo?.nome ?? `Contrato ${contractId}`;
        const appUrl = process.env.APP_URL ?? 'http://localhost:5173';

        for (const link of created.acknowledgmentLinks) {
          if (!link.email) continue;
          const content = buildGrdAcknowledgmentEmail({
            recipientName: link.nome,
            transmittalCode: created.transmittal.codigo,
            transmittalSubject: assunto,
            contractName,
            acknowledgmentUrl: link.url,
            dueAt: parsedDueAt,
          });
          await EmailOutboxService.enqueueSafe({
            to: link.email,
            ...content,
            template: 'grd_acknowledgment',
            contractId,
            metadata: {
              transmittalId: created.transmittal.id,
              recipientId: link.recipientId,
              codigo: created.transmittal.codigo,
            },
          });
        }

        if (contractInfo?.clientId) {
          const clientReviewers = await prisma.clientMembership.findMany({
            where: {
              clientId: contractInfo.clientId,
              role: { in: ['CLIENT_ADMIN', 'CLIENT_REVIEWER'] },
            },
            select: { user: { select: { email: true, nome: true, isClient: true } } },
          });
          const documentCodes = snapshotItems.map((item) => item.codigoDocumento);
          for (const membership of clientReviewers) {
            const reviewer = membership.user;
            if (!reviewer?.email || !reviewer.isClient) continue;
            const content = buildPendingClientApprovalEmail({
              recipientName: reviewer.nome,
              contractName,
              transmittalCode: created.transmittal.codigo,
              documentCodes,
              portalUrl: `${appUrl}/portal`,
            });
            await EmailOutboxService.enqueueSafe({
              to: reviewer.email,
              ...content,
              template: 'client_pending_approval',
              contractId,
              metadata: {
                transmittalId: created.transmittal.id,
                codigo: created.transmittal.codigo,
              },
            });
          }
        }

        sseHub.publishToContract(contractId, 'inbox.updated', {
          type: 'GRD_EMITTED',
          transmittalId: created.transmittal.id,
          codigo: created.transmittal.codigo,
          recipientCount: created.acknowledgmentLinks.length,
        });

        await WebhookService.emitEventSafe(contractId, 'grd.emitted', {
          transmittalId: created.transmittal.id,
          codigo: created.transmittal.codigo,
          assunto,
          proposito,
          snapshotHash,
          acknowledgmentDueAt: parsedDueAt ? parsedDueAt.toISOString() : null,
          recipients: created.transmittal.destinatarios.map((recipient) => ({
            id: recipient.id,
            nome: recipient.nome,
            email: recipient.email,
            tipo: recipient.tipo,
          })),
          items: snapshotItems.map((item) => ({
            revisionId: item.revisionId,
            codigoDocumento: item.codigoDocumento,
            titulo: item.titulo,
            versionLabel: item.versionLabel,
          })),
        });
      } catch (notificationError) {
        console.error('[TransmittalController] Falha ao notificar emissão da GRD:', notificationError);
      }

      res.status(202).json({
        message: 'GRD registada com sucesso e enviada para processamento.',
        transmittal: created.transmittal,
        acknowledgmentLinks: created.acknowledgmentLinks,
      });
    } catch (error: any) {
      if (error?.name === 'ZodError') {
        res.status(400).json({
          error: error.issues?.map((i: any) => i.message).join('; ') || 'Payload inválido.',
        });
        return;
      }
      console.error('[TransmittalController] Erro na criação:', error);
      res.status(500).json({ error: 'Erro interno ao gerar a Guia de Remessa.' });
    }
  };

  public list: RequestHandler = async (req: Request, res: Response): Promise<void> => {
    try {
      const contractId = Number(req.params.contractId);

      const transmittals = await prisma.transmittal.findMany({
        where: { contractId },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          codigo: true,
          assunto: true,
          mensagem: true,
          destinatario: true,
          proposito: true,
          status: true,
          zipUrl: true,
          pdfCapaUrl: true,
          snapshotHash: true,
          acknowledgmentDueAt: true,
          supersedesTransmittalId: true,
          createdAt: true,
          updatedAt: true,
          createdBy: { select: { id: true, nome: true } },
          _count: { select: { items: true, destinatarios: true, distributionLogs: true } },
          destinatarios: { select: RECIPIENT_PUBLIC_SELECT },
          items: { select: ITEM_DETAIL_SELECT },
          supersedesTransmittal: { select: { id: true, codigo: true, assunto: true } },
          supersededByTransmittals: { select: { id: true, codigo: true, assunto: true } },
        },
      });

      res.status(200).json(transmittals);
    } catch (error) {
      console.error('[TransmittalController] Erro na listagem:', error);
      res.status(500).json({ error: 'Erro interno.' });
    }
  };

  public detail: RequestHandler = async (req: Request, res: Response): Promise<void> => {
    try {
      const contractId = Number(req.params.contractId);
      const transmittalId = Number(req.params.transmittalId);

      if (!Number.isInteger(transmittalId) || transmittalId <= 0) {
        res.status(400).json({ error: 'Identificador de GRD inválido.' });
        return;
      }

      const transmittal = await prisma.transmittal.findFirst({
        where: { id: transmittalId, contractId },
        select: {
          id: true,
          codigo: true,
          assunto: true,
          mensagem: true,
          destinatario: true,
          proposito: true,
          status: true,
          zipUrl: true,
          pdfCapaUrl: true,
          snapshotHash: true,
          acknowledgmentDueAt: true,
          supersedesTransmittalId: true,
          createdAt: true,
          updatedAt: true,
          createdBy: { select: { id: true, nome: true } },
          destinatarios: { select: RECIPIENT_PUBLIC_SELECT, orderBy: { id: 'asc' } },
          items: { select: ITEM_DETAIL_SELECT, orderBy: { id: 'asc' } },
          supersedesTransmittal: { select: { id: true, codigo: true, assunto: true } },
          supersededByTransmittals: { select: { id: true, codigo: true, assunto: true } },
          distributionLogs: {
            orderBy: { createdAt: 'asc' },
            select: {
              id: true,
              action: true,
              details: true,
              ipAddress: true,
              recipientId: true,
              userId: true,
              createdAt: true,
              user: { select: { id: true, nome: true } },
              recipient: { select: { id: true, nome: true, email: true, status: true } },
            },
          },
        },
      });

      if (!transmittal) {
        res.status(404).json({ error: 'GRD não encontrada neste contrato.' });
        return;
      }

      res.status(200).json(transmittal);
    } catch (error) {
      console.error('[TransmittalController] Erro ao consultar GRD:', error);
      res.status(500).json({ error: 'Erro interno.' });
    }
  };

  public getApprovedRevisions: RequestHandler = async (req: Request, res: Response): Promise<void> => {
    try {
      const contractId = Number(req.params.contractId);

      const approvedRevisions = await prisma.revision.findMany({
        where: {
          document: { contractId: contractId },
          status: 'APROVADO',
        },
        include: {
          document: {
            include: {
              contractDiscipline: true,
              revisions: {
                select: { id: true, versionLabel: true, status: true },
                orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
              },
            },
          },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });

      const formatted = approvedRevisions.map((rev) => ({
        id: rev.id,
        codigoDocumento: rev.document.codigoDocumento,
        titulo: rev.document.titulo,
        versionLabel: rev.versionLabel,
        disciplina: rev.document.contractDiscipline?.nome ?? 'Não definida',
        // ÉPICO 10.1: expõe o status para o frontend filtrar apenas APROVADO
        status: rev.status,
        // FASE 4.3: revisões anteriores do mesmo documento para o campo "substituídos".
        previousRevisions: rev.document.revisions
          .filter((candidate) => candidate.id !== rev.id)
          .map((candidate) => ({
            id: candidate.id,
            versionLabel: candidate.versionLabel,
            status: candidate.status,
          })),
      }));

      const uniqueDocs = new Map();
      for (const item of formatted) {
        if (!uniqueDocs.has(item.codigoDocumento)) {
          uniqueDocs.set(item.codigoDocumento, item);
        }
      }

      res.status(200).json(Array.from(uniqueDocs.values()));
    } catch (error) {
      console.error('[TransmittalController] Erro ao buscar aprovações:', error);
      res.status(500).json({ error: 'Erro ao buscar revisões.' });
    }
  };

  // ── FASE 4.3: acknowledgment público por link (sem login) ──────────────
  public acknowledgmentPreview: RequestHandler = async (
    req: Request,
    res: Response
  ): Promise<void> => {
    try {
      const tokenParam = Array.isArray(req.params.token) ? req.params.token[0] : req.params.token;
      const token = typeof tokenParam === 'string' ? tokenParam.trim() : '';
      if (!token || token.length < 16 || token.length > 256) {
        res.status(404).json({
          error: 'Link de acknowledgment inválido ou expirado.',
          code: 'ACK_LINK_NOT_FOUND',
        });
        return;
      }

      const tokenHash = hashAcknowledgmentToken(token);
      const scope = await resolveTransmittalRecipientScope(tokenHash);
      if (!scope) {
        res.status(404).json({
          error: 'Link de acknowledgment inválido ou expirado.',
          code: 'ACK_LINK_NOT_FOUND',
        });
        return;
      }

      await runWithTenant(
        { contractId: scope.contractId, organizationId: scope.organizationId },
        async () => {
          const recipient = await prisma.transmittalRecipient.findUnique({
            where: { tokenHash },
            select: {
              id: true,
              nome: true,
              email: true,
              organizacao: true,
              tipo: true,
              status: true,
              tokenExpiresAt: true,
              viewedAt: true,
              acknowledgedAt: true,
              acknowledgmentName: true,
              acknowledgmentNote: true,
              createdAt: true,
              transmittal: {
                select: {
                  id: true,
                  codigo: true,
                  assunto: true,
                  mensagem: true,
                  proposito: true,
                  status: true,
                  snapshotHash: true,
                  acknowledgmentDueAt: true,
                  createdAt: true,
                  contract: { select: { nome: true, codigo: true } },
                  supersedesTransmittal: { select: { codigo: true, assunto: true } },
                  items: {
                    orderBy: { id: 'asc' },
                    select: {
                      id: true,
                      revisionId: true,
                      supersededRevisionId: true,
                      codigoDocumento: true,
                      titulo: true,
                      disciplina: true,
                      versionLabel: true,
                      fileHash: true,
                      format: true,
                      informationState: true,
                      suitabilityCode: true,
                      originalFileName: true,
                      pageCount: true,
                      snapshotAt: true,
                    },
                  },
                },
              },
            },
          });

          if (!recipient) {
            res.status(404).json({
              error: 'Link de acknowledgment inválido ou expirado.',
              code: 'ACK_LINK_NOT_FOUND',
            });
            return;
          }

          const now = new Date();
          if (recipient.status === 'PENDENTE' && recipient.tokenExpiresAt && recipient.tokenExpiresAt < now) {
            const expired = await prisma.transmittalRecipient.updateMany({
              where: { id: recipient.id, status: 'PENDENTE' },
              data: { status: 'EXPIRADO' },
            });
            if (expired.count > 0) {
              await prisma.transmittalDistributionLog.create({
                data: {
                  transmittalId: recipient.transmittal.id,
                  recipientId: recipient.id,
                  action: 'EXPIRED',
                  ipAddress: req.ip ?? null,
                  details: { tokenExpiresAt: recipient.tokenExpiresAt.toISOString() },
                },
              });
            }
            res.status(410).json({
              error: 'Link de acknowledgment expirado.',
              code: 'ACK_LINK_EXPIRED',
            });
            return;
          }

          if (recipient.status === 'REVOGADO') {
            res.status(410).json({
              error: 'Link de acknowledgment revogado.',
              code: 'ACK_LINK_REVOKED',
            });
            return;
          }
          if (recipient.status === 'EXPIRADO') {
            res.status(410).json({
              error: 'Link de acknowledgment expirado.',
              code: 'ACK_LINK_EXPIRED',
            });
            return;
          }

          let viewedAt = recipient.viewedAt;
          if (recipient.status === 'PENDENTE') {
            if (!viewedAt) {
              viewedAt = now;
              await prisma.transmittalRecipient.update({
                where: { id: recipient.id },
                data: { viewedAt },
              });
            }
            const existingView = await prisma.transmittalDistributionLog.findFirst({
              where: { recipientId: recipient.id, action: 'VIEWED' },
              select: { id: true },
            });
            if (!existingView) {
              await prisma.transmittalDistributionLog.create({
                data: {
                  transmittalId: recipient.transmittal.id,
                  recipientId: recipient.id,
                  action: 'VIEWED',
                  ipAddress: req.ip ?? null,
                  details: { tokenExpiresAt: recipient.tokenExpiresAt?.toISOString() ?? null },
                },
              });
            }
          }

          res.status(200).json({
            recipient: {
              nome: recipient.nome,
              email: recipient.email,
              organizacao: recipient.organizacao,
              tipo: recipient.tipo,
              status: recipient.status,
              tokenExpiresAt: recipient.tokenExpiresAt,
              viewedAt,
              acknowledgedAt: recipient.acknowledgedAt,
              acknowledgmentName: recipient.acknowledgmentName,
              acknowledgmentNote: recipient.acknowledgmentNote,
            },
            transmittal: {
              codigo: recipient.transmittal.codigo,
              assunto: recipient.transmittal.assunto,
              mensagem: recipient.transmittal.mensagem,
              proposito: recipient.transmittal.proposito,
              status: recipient.transmittal.status,
              snapshotHash: recipient.transmittal.snapshotHash,
              acknowledgmentDueAt: recipient.transmittal.acknowledgmentDueAt,
              createdAt: recipient.transmittal.createdAt,
              contract: recipient.transmittal.contract,
              supersedes: recipient.transmittal.supersedesTransmittal,
              items: recipient.transmittal.items,
            },
          });
        }
      );
    } catch (error) {
      console.error('[TransmittalController] Erro ao consultar acknowledgment:', error);
      res.status(500).json({ error: 'Erro ao consultar link de acknowledgment.' });
    }
  };

  public acknowledge: RequestHandler = async (req: Request, res: Response): Promise<void> => {
    try {
      const tokenParam = Array.isArray(req.params.token) ? req.params.token[0] : req.params.token;
      const token = typeof tokenParam === 'string' ? tokenParam.trim() : '';
      if (!token || token.length < 16 || token.length > 256) {
        res.status(404).json({
          error: 'Link de acknowledgment inválido ou expirado.',
          code: 'ACK_LINK_NOT_FOUND',
        });
        return;
      }

      const parsed = acknowledgeTransmittalSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues.map((issue) => issue.message).join('; ') || 'Payload inválido.',
        });
        return;
      }

      const tokenHash = hashAcknowledgmentToken(token);
      const scope = await resolveTransmittalRecipientScope(tokenHash);
      if (!scope) {
        res.status(404).json({
          error: 'Link de acknowledgment inválido ou expirado.',
          code: 'ACK_LINK_NOT_FOUND',
        });
        return;
      }

      await runWithTenant(
        { contractId: scope.contractId, organizationId: scope.organizationId },
        async () => {
          const recipient = await prisma.transmittalRecipient.findUnique({
            where: { tokenHash },
            select: {
              id: true,
              nome: true,
              email: true,
              status: true,
              tokenExpiresAt: true,
              viewedAt: true,
              transmittalId: true,
              transmittal: { select: { codigo: true, assunto: true } },
            },
          });

          if (!recipient) {
            res.status(404).json({
              error: 'Link de acknowledgment inválido ou expirado.',
              code: 'ACK_LINK_NOT_FOUND',
            });
            return;
          }

          if (recipient.status === 'CONFIRMADO') {
            res.status(409).json({
              error: 'Este link de acknowledgment já foi confirmado.',
              code: 'ACK_ALREADY_CONFIRMED',
            });
            return;
          }
          if (recipient.status === 'REVOGADO') {
            res.status(410).json({
              error: 'Link de acknowledgment revogado.',
              code: 'ACK_LINK_REVOKED',
            });
            return;
          }

          const now = new Date();
          if (
            recipient.status === 'EXPIRADO' ||
            (recipient.tokenExpiresAt && recipient.tokenExpiresAt < now)
          ) {
            if (recipient.status === 'PENDENTE') {
              const expired = await prisma.transmittalRecipient.updateMany({
                where: { id: recipient.id, status: 'PENDENTE' },
                data: { status: 'EXPIRADO' },
              });
              if (expired.count > 0) {
                await prisma.transmittalDistributionLog.create({
                  data: {
                    transmittalId: recipient.transmittalId,
                    recipientId: recipient.id,
                    action: 'EXPIRED',
                    ipAddress: req.ip ?? null,
                    details: {
                      tokenExpiresAt: recipient.tokenExpiresAt?.toISOString() ?? null,
                    },
                  },
                });
              }
            }
            res.status(410).json({
              error: 'Link de acknowledgment expirado.',
              code: 'ACK_LINK_EXPIRED',
            });
            return;
          }

          const acknowledgmentName = parsed.data.nome ?? recipient.nome;
          const acknowledgmentNote = parsed.data.note ?? null;

          const confirmed = await prisma.$transaction(async (tx) => {
            const updated = await tx.transmittalRecipient.updateMany({
              where: { id: recipient.id, status: 'PENDENTE' },
              data: {
                status: 'CONFIRMADO',
                acknowledgedAt: now,
                acknowledgmentName,
                acknowledgmentIp: req.ip ?? null,
                acknowledgmentNote,
                viewedAt: recipient.viewedAt ?? now,
              },
            });
            if (updated.count === 0) return null;

            await tx.transmittalDistributionLog.create({
              data: {
                transmittalId: recipient.transmittalId,
                recipientId: recipient.id,
                action: 'ACKNOWLEDGED',
                ipAddress: req.ip ?? null,
                details: {
                  acknowledgmentName,
                  note: acknowledgmentNote,
                },
              },
            });

            return tx.transmittalRecipient.findUnique({
              where: { id: recipient.id },
              select: RECIPIENT_PUBLIC_SELECT,
            });
          });

          if (!confirmed) {
            res.status(409).json({
              error: 'Este link de acknowledgment já foi confirmado.',
              code: 'ACK_ALREADY_CONFIRMED',
            });
            return;
          }

          // FASE 4.4: SSE + webhook de saída para acknowledgment público.
          sseHub.publishToContract(scope.contractId, 'inbox.updated', {
            type: 'GRD_ACKNOWLEDGED',
            transmittalId: recipient.transmittalId,
            codigo: recipient.transmittal.codigo,
            recipientId: recipient.id,
          });
          await WebhookService.emitEventSafe(scope.contractId, 'grd.acknowledged', {
            transmittalId: recipient.transmittalId,
            codigo: recipient.transmittal.codigo,
            recipientId: recipient.id,
            recipientEmail: recipient.email,
            acknowledgmentName,
            acknowledgedAt: now.toISOString(),
            via: 'PUBLIC_LINK',
          });

          res.status(200).json({
            message: 'Recebimento confirmado com sucesso.',
            recipient: confirmed,
            transmittal: {
              codigo: recipient.transmittal.codigo,
              assunto: recipient.transmittal.assunto,
            },
          });
        }
      );
    } catch (error) {
      console.error('[TransmittalController] Erro ao confirmar acknowledgment:', error);
      res.status(500).json({ error: 'Erro ao confirmar recebimento da GRD.' });
    }
  };

  public webhookComplete: RequestHandler = async (req: Request, res: Response): Promise<void> => {
    try {
      const transmittalId = Number(req.params.transmittalId);
      const { zipUrl, pdfCapaUrl, errorMsg } = req.body ?? {};

      const scope = await resolveTransmittalScope(transmittalId);
      if (!scope) {
        res.status(500).json({ error: 'Erro no Webhook.' });
        return;
      }

      await runWithTenant(
        { contractId: scope.contractId, organizationId: scope.organizationId },
        async () => {
          if (errorMsg) {
            await prisma.transmittal.update({
              where: { id: transmittalId },
              data: { status: 'ERRO' },
            });
            await prisma.transmittalDistributionLog.create({
              data: {
                transmittalId,
                action: 'WORKER_FAILED',
                details: { errorMsg: String(errorMsg).slice(0, 2000) },
              },
            });
            res.status(200).json({ message: 'Erro registado.' });
            return;
          }

          await prisma.transmittal.update({
            where: { id: transmittalId },
            data: { status: 'CONCLUIDO', zipUrl, pdfCapaUrl },
          });
          await prisma.transmittalDistributionLog.create({
            data: {
              transmittalId,
              action: 'WORKER_COMPLETED',
              details: { zipUrl, pdfCapaUrl },
            },
          });

          res.status(200).json({ message: 'Sucesso.' });
        }
      );
    } catch (error) {
      res.status(500).json({ error: 'Erro no Webhook.' });
    }
  };
}
