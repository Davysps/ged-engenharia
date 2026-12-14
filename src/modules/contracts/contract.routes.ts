import { Router, Response, NextFunction } from 'express';
import { verifyToken, requireOrganizationMembership } from '../../middlewares/auth.middleware';
import type { AuthRequest } from '../../middlewares/auth.middleware';
import {
  listContracts,
  getContract,
  createContract,
  updateContract,
  listContractMembers,
  addContractMember,
  removeContractMember,
} from './contract.controller';

const router = Router();

router.use(verifyToken, requireOrganizationMembership);

/** Criação de contrato é ato administrativo da organização. */
function requireOrgAdmin(req: AuthRequest, res: Response, next: NextFunction): void {
  if (req.organizationRole !== 'ORG_ADMIN') {
    res.status(403).json({ error: 'Acesso negado: apenas administradores da organização podem criar contratos.' });
    return;
  }
  next();
}

router.get('/', listContracts);
router.post('/', requireOrgAdmin, createContract);
router.get('/:id', getContract);
router.patch('/:id', updateContract);
router.get('/:id/members', listContractMembers);
router.post('/:id/members', addContractMember);
router.delete('/:id/members/:userId', removeContractMember);

export default router;
