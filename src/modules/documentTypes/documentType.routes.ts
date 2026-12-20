import { Router } from 'express';
import {
  requireContractMembership,
  verifyToken,
} from '../../middlewares/auth.middleware';
import {
  listDocumentTypes,
  getDocumentType,
  createDocumentType,
  updateDocumentType,
  deleteDocumentType,
} from './documentType.controller';

const router = Router();

// Todas as rotas exigem JWT e vínculo com o contrato informado em ?contractId=.
// O papel (leitura livre para membros; escrita GESTOR/COORDENADOR/DOC_CONTROL)
// é validado no service, que também isola toda query pelo contractId.
router.use(verifyToken, requireContractMembership);

router.get('/', listDocumentTypes);
router.post('/', createDocumentType);
router.get('/:documentTypeId', getDocumentType);
router.patch('/:documentTypeId', updateDocumentType);
router.delete('/:documentTypeId', deleteDocumentType);

export default router;
