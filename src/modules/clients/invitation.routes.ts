import { Router } from 'express';
import { previewClientInvitation, acceptClientInvitation } from './invitation.controller';

const router = Router();

/**
 * Rotas públicas de aceite de convite do portal do cliente.
 * A criação do convite vive em `/clients/:id/invitations` (client.routes.ts),
 * onde já existe o guard de organização + ORG_ADMIN.
 */
router.get('/:token/preview', previewClientInvitation);
router.post('/:token/accept', acceptClientInvitation);

export default router;
