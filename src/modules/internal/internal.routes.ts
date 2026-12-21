import { Router } from 'express';
import type { Request, Response } from 'express';
import { requireInternalWebhookSecret } from '../../middlewares/internalWebhook.middleware';
import { EmailOutboxService } from '../../services/emailOutbox.service';
import { WebhookService } from '../webhooks/webhook.service';

const router = Router();

router.use(requireInternalWebhookSecret);

/** Extrai `limit` do body apenas quando é um número finito (ausente/inválido usa o padrão do job). */
function parseLimit(body: unknown): { limit?: number } {
  const raw = (body as { limit?: unknown } | null | undefined)?.limit;
  if (raw === undefined || raw === null || raw === '') return {};
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? { limit: parsed } : {};
}

/**
 * POST /internal/email-outbox/process
 * Job interno (scheduler/worker) que processa a fila de e-mails com retry.
 */
router.post('/email-outbox/process', async (req: Request, res: Response) => {
  try {
    const result = await EmailOutboxService.processPending(parseLimit(req.body));
    res.status(200).json(result);
  } catch (error) {
    console.error('[Internal] Erro ao processar fila de e-mails:', error);
    res.status(500).json({ error: 'Erro ao processar fila de e-mails.' });
  }
});

/**
 * POST /internal/webhooks/process
 * Job interno que processa entregas de webhooks pendentes/retry com backoff e DLQ.
 */
router.post('/webhooks/process', async (req: Request, res: Response) => {
  try {
    const result = await WebhookService.processPendingDeliveries(parseLimit(req.body));
    res.status(200).json(result);
  } catch (error) {
    console.error('[Internal] Erro ao processar entregas de webhooks:', error);
    res.status(500).json({ error: 'Erro ao processar entregas de webhooks.' });
  }
});

export default router;
