import { Router, Response, NextFunction } from 'express';
import { verifyToken, requireOrganizationMembership } from '../../middlewares/auth.middleware';
import type { AuthRequest } from '../../middlewares/auth.middleware';
import { listClients, getClient, createClient, updateClient } from './client.controller';

const router = Router();

router.use(verifyToken, requireOrganizationMembership);

/** Escritas na carteira de clientes exigem administração da organização. */
function requireOrgAdmin(req: AuthRequest, res: Response, next: NextFunction): void {
  if (req.organizationRole !== 'ORG_ADMIN') {
    res.status(403).json({ error: 'Acesso negado: apenas administradores da organização podem alterar clientes.' });
    return;
  }
  next();
}

router.get('/', listClients);
router.post('/', requireOrgAdmin, createClient);
router.get('/:id', getClient);
router.patch('/:id', requireOrgAdmin, updateClient);

export default router;
