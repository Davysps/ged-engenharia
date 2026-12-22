import { Router } from 'express';
import { requireContractMembership, verifyToken } from '../../middlewares/auth.middleware';
import { getAiStatus, listAiUsage, updateAiSettings } from './ai.controller';
import {
  acceptAiExtraction,
  createAiExtraction,
  getAiExtraction,
  listAiExtractions,
  rejectAiExtraction,
} from './aiExtraction.controller';
import {
  askAiSemantic,
  indexAiRevision,
  searchAiSemantic,
} from './aiSemantic.controller';

const router = Router({ mergeParams: true });

// Todas as rotas exigem JWT + membership no contrato; o papel
// (GESTOR/COORDENADOR/ENGENHEIRO/DOC_CONTROL) é validado no controller.
router.use(verifyToken, requireContractMembership);

router.get('/status', getAiStatus);
router.patch('/settings', updateAiSettings);
router.get('/usage', listAiUsage);

// FASE 5.2: extração de carimbo/legenda com revisão humana
router.post('/extractions', createAiExtraction);
router.get('/extractions', listAiExtractions);
router.get('/extractions/:extractionId', getAiExtraction);
router.post('/extractions/:extractionId/accept', acceptAiExtraction);
router.post('/extractions/:extractionId/reject', rejectAiExtraction);

// FASE 5.3: busca semântica com pgvector e assistente RAG com citações
router.post('/indexing', indexAiRevision);
router.post('/search', searchAiSemantic);
router.post('/ask', askAiSemantic);

export default router;
