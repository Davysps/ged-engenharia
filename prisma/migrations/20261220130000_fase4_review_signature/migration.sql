-- Fase 4.2 — Checklist de revisão e assinatura eletrônica do parecer.
--
-- ApprovalWorkflow ganha:
--   checklist      -> itens {label, checked} preenchidos pelo revisor (cópia do template)
--   signatureHash  -> SHA-256 canônico do parecer (revisão, revisor, status, IP, timestamp)
--   signerIp       -> IP de origem do parecer
-- WorkflowTemplateStage ganha `checklist` (lista de itens padrão do estágio).

-- AlterTable
ALTER TABLE "ApprovalWorkflow" ADD COLUMN     "checklist" JSONB,
ADD COLUMN     "signatureHash" TEXT,
ADD COLUMN     "signerIp" TEXT;

-- AlterTable
ALTER TABLE "WorkflowTemplateStage" ADD COLUMN     "checklist" JSONB;
