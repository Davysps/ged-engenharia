import { Router, Response, NextFunction } from 'express';
import { verifyToken, requireOrganizationMembership } from '../../middlewares/auth.middleware';
import type { AuthRequest } from '../../middlewares/auth.middleware';
import {
  createClientInvitation,
  previewClientInvitation,
  acceptClientInvitation,
} from './invitation.controller';

const router = Router();

/** Rotas públicas para aceite de convite */
router.get('/:token/preview', previewClientInvitation);
router.post('/:token/accept', acceptClientInvitation);

/** Criação de convites exige admin da organização + membership */
router.use(verifyToken, requireOrganizationMembership);

function requireOrgAdmin(req: AuthRequest, res: Response, next: NextFunction): void {
  if (req.organizationRole !== 'ORG_ADMIN') {
    res.status(403).json({ error: 'Acesso negado: apenas administradores da organização podem convidar usuários.' });
    return;
  }
  next();
}

router.post('/:id/invitations', requireOrgAdmin, createClientInvitation);

export default router;
