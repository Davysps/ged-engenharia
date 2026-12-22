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
import {
  analyzeAiMdr,
  consolidateAiComments,
  preflightAiGrd,
  queryAiCopilot,
  summarizeAiDiff,
} from './aiInsights.controller';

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

// FASE 5.4: MDR inteligente, resumo de diferenças, pré-flight de GRD,
// consolidação de comentários e copilot do portfólio com consultas seguras
router.post('/mdr/analysis', analyzeAiMdr);
router.post('/revisions/diff-summary', summarizeAiDiff);
router.post('/grds/preflight', preflightAiGrd);
router.post('/revisions/comments/consolidate', consolidateAiComments);
router.post('/copilot/query', queryAiCopilot);

export default router;
