import { Router } from 'express';
import {
  requireContractMembership,
  verifyToken,
} from '../../middlewares/auth.middleware';
import {
  listWorkflowTemplates,
  getWorkflowTemplate,
  createWorkflowTemplate,
  updateWorkflowTemplate,
  deleteWorkflowTemplate,
} from './workflowTemplate.controller';

const router = Router();

// Todas as rotas exigem JWT e vínculo com o contrato informado em ?contractId=.
// O papel (leitura livre para membros; escrita GESTOR/COORDENADOR/DOC_CONTROL)
// é validado no service, que também isola toda query pelo contractId.
router.use(verifyToken, requireContractMembership);

router.get('/', listWorkflowTemplates);
router.post('/', createWorkflowTemplate);
router.get('/:templateId', getWorkflowTemplate);
router.patch('/:templateId', updateWorkflowTemplate);
router.delete('/:templateId', deleteWorkflowTemplate);

export default router;
