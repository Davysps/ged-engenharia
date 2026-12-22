import { Router } from 'express';
import { requireContractMembership, verifyToken } from '../../middlewares/auth.middleware';
import { getAiStatus, listAiUsage, updateAiSettings } from './ai.controller';

const router = Router({ mergeParams: true });

// Todas as rotas exigem JWT + membership no contrato; o papel
// (GESTOR/COORDENADOR) é validado no controller para escrita/uso detalhado.
router.use(verifyToken, requireContractMembership);

router.get('/status', getAiStatus);
router.patch('/settings', updateAiSettings);
router.get('/usage', listAiUsage);

export default router;
