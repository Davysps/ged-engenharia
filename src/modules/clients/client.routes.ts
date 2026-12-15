import { Router, Response, NextFunction } from 'express';
import { verifyToken, requireOrganizationMembership } from '../../middlewares/auth.middleware';
import type { AuthRequest } from '../../middlewares/auth.middleware';
import {
  listClients,
  getClient,
  createClient,
  updateClient,
  listClientMembers,
  addClientMember,
  updateClientMember,
  removeClientMember,
} from './client.controller';
import { createClientInvitation } from './invitation.controller';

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

// Portal do cliente: vínculo de usuários externos (1A.4)
router.get('/:id/members', listClientMembers);
router.post('/:id/members', requireOrgAdmin, addClientMember);
router.patch('/:id/members/:userId', requireOrgAdmin, updateClientMember);
router.delete('/:id/members/:userId', requireOrgAdmin, removeClientMember);

// Portal do cliente: convite por e-mail/link (1B)
router.post('/:id/invitations', requireOrgAdmin, createClientInvitation);

export default router;
