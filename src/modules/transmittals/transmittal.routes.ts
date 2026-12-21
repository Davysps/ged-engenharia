import { Router } from 'express';
import { TransmittalController } from './transmittal.controller';
import { requireContractMembership, verifyToken } from '../../middlewares/auth.middleware';
import { requireInternalWebhookSecret } from '../../middlewares/internalWebhook.middleware';

const router = Router();
const transmittalController = new TransmittalController();

router.post('/contracts/:contractId/transmittals', verifyToken, requireContractMembership, transmittalController.create);
router.get('/contracts/:contractId/transmittals', verifyToken, requireContractMembership, transmittalController.list);

// Rota dedicada a alimentar a tabela de GRDs no Frontend
router.get('/contracts/:contractId/transmittals/approved-revisions', verifyToken, requireContractMembership, transmittalController.getApprovedRevisions);

// FASE 4.3: detalhe da GRD (snapshot, destinatários, acknowledgment e log de distribuição)
router.get('/contracts/:contractId/transmittals/:transmittalId', verifyToken, requireContractMembership, transmittalController.detail);

// FASE 4.3: acknowledgment público por link sem login (token de uso único com expiração)
router.get('/public/transmittals/ack/:token', transmittalController.acknowledgmentPreview);
router.post('/public/transmittals/ack/:token', transmittalController.acknowledge);

router.patch('/webhooks/transmittals/:transmittalId/complete', requireInternalWebhookSecret, transmittalController.webhookComplete);

export { router as transmittalRoutes };
