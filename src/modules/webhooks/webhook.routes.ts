import { Router } from 'express';
import { requireContractMembership, verifyToken } from '../../middlewares/auth.middleware';
import {
  createWebhook,
  deleteWebhook,
  listWebhookDeliveries,
  listWebhooks,
  retryWebhookDelivery,
  rotateWebhookSecret,
  updateWebhook,
} from './webhook.controller';

const router = Router({ mergeParams: true });

// Todas as rotas exigem JWT + membership no contrato; o papel
// (GESTOR/COORDENADOR) é validado no controller.
router.use(verifyToken, requireContractMembership);

router.get('/', listWebhooks);
router.post('/', createWebhook);
router.patch('/:webhookId', updateWebhook);
router.delete('/:webhookId', deleteWebhook);
router.post('/:webhookId/rotate-secret', rotateWebhookSecret);
router.get('/:webhookId/deliveries', listWebhookDeliveries);
router.post('/deliveries/:deliveryId/retry', retryWebhookDelivery);

export default router;
