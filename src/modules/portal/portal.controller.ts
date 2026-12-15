import { Response } from 'express';
import type { AuthRequest } from '../../middlewares/auth.middleware';
import { PortalService } from './portal.service';

/**
 * GET /portal/contracts
 * Exclusivo do ator externo (`User.isClient = true`). Lista os clientes e
 * contratos aos quais ele tem `ClientMembership`, sem expor dados internos.
 */
export const listPortalContracts = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = req.userId;
  if (!userId) {
    res.status(401).json({ error: 'Usuário não autenticado.' });
    return;
  }

  try {
    const isClient = await PortalService.isClientUser(userId);
    if (!isClient) {
      res.status(403).json({
        error: 'Este recurso é exclusivo do portal do cliente.',
        code: 'PORTAL_ONLY_FOR_CLIENTS',
      });
      return;
    }

    const clients = await PortalService.listClientContracts(userId);
    res.status(200).json({ clients });
  } catch (error) {
    console.error('[Portal] Erro ao listar contratos do cliente:', error);
    res.status(500).json({ error: 'Erro ao carregar o portal do cliente.' });
  }
};
