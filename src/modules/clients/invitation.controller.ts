import { Request, Response } from 'express';
import { z } from 'zod';
import type { AuthRequest } from '../../middlewares/auth.middleware';
import {
  ClientInvitationService,
  ClientInvitationNotFoundError,
  InvitedClientNotFoundError,
  ClientInvitationExpiredError,
  ClientInvitationAlreadyAcceptedError,
  ClientMemberAlreadyExistsError,
  InternalUserCannotBeClientError,
} from './invitation.service';
import bcrypt from 'bcrypt';

const createInvitationSchema = z.object({
  email: z.string().trim().email(),
  role: z.enum(['CLIENT_ADMIN', 'CLIENT_REVIEWER', 'CLIENT_VIEWER']).default('CLIENT_VIEWER'),
  nome: z.string().trim().min(2).max(120).optional().nullable(),
});

const acceptInvitationSchema = z.object({
  nome: z.string().trim().min(2).max(120),
  senha: z.string().min(12, 'A senha deve ter pelo menos 12 caracteres.'),
});

export const createClientInvitation = async (req: AuthRequest, res: Response): Promise<void> => {
  const { userId, organizationId } = req;
  const rawId = req.params.id;
  const first = Array.isArray(rawId) ? rawId[0] : rawId;
  const clientId = first === undefined ? NaN : parseInt(first, 10);

  if (!userId || !organizationId || !Number.isInteger(clientId) || clientId <= 0) {
    res.status(400).json({ error: 'Cliente inválido.' });
    return;
  }

  const parsed = createInvitationSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Dados inválidos.', details: parsed.error.format() });
    return;
  }

  try {
    const result = await ClientInvitationService.createInvitation(
      organizationId,
      clientId,
      userId,
      parsed.data
    );
    res.status(201).json({
      message: 'Convite criado. Compartilhe o link com o usuário.',
      ...result,
    });
  } catch (error) {
    if (error instanceof InvitedClientNotFoundError) {
      res.status(404).json({ error: error.message, code: 'CLIENT_NOT_FOUND' });
      return;
    }
    if (error instanceof ClientMemberAlreadyExistsError) {
      res.status(409).json({ error: error.message, code: 'CLIENT_MEMBER_ALREADY_EXISTS' });
      return;
    }
    if (error instanceof InternalUserCannotBeClientError) {
      res.status(409).json({ error: error.message, code: 'INTERNAL_USER_CANNOT_BE_CLIENT' });
      return;
    }
    console.error('[Clients] Erro ao criar convite:', error);
    res.status(500).json({ error: 'Erro ao criar convite.' });
  }
};

export const previewClientInvitation = async (req: Request, res: Response): Promise<void> => {
  const token = Array.isArray(req.params.token) ? req.params.token[0] : req.params.token;
  if (!token) {
    res.status(400).json({ error: 'Token obrigatório.' });
    return;
  }

  try {
    const preview = await ClientInvitationService.preview(token);
    res.status(200).json({ invitation: preview });
  } catch (error) {
    if (error instanceof ClientInvitationNotFoundError) {
      res.status(404).json({ error: error.message, code: 'INVITATION_NOT_FOUND' });
      return;
    }
    console.error('[Clients] Erro ao consultar convite:', error);
    res.status(500).json({ error: 'Erro ao consultar convite.' });
  }
};

export const acceptClientInvitation = async (req: Request, res: Response): Promise<void> => {
  const token = Array.isArray(req.params.token) ? req.params.token[0] : req.params.token;
  if (!token) {
    res.status(400).json({ error: 'Token obrigatório.' });
    return;
  }

  const parsed = acceptInvitationSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Dados inválidos.', details: parsed.error.format() });
    return;
  }

  try {
    const senhaHash = await bcrypt.hash(parsed.data.senha, 12);
    const result = await ClientInvitationService.accept(token, parsed.data, senhaHash);
    res.status(200).json({
      message: 'Convite aceito com sucesso. Você já pode acessar o portal.',
      user: result.user,
    });
  } catch (error) {
    if (error instanceof ClientInvitationNotFoundError) {
      res.status(404).json({ error: error.message, code: 'INVITATION_NOT_FOUND' });
      return;
    }
    if (error instanceof ClientInvitationExpiredError) {
      res.status(410).json({ error: error.message, code: 'INVITATION_EXPIRED' });
      return;
    }
    if (error instanceof ClientInvitationAlreadyAcceptedError) {
      res.status(409).json({ error: error.message, code: 'INVITATION_ALREADY_ACCEPTED' });
      return;
    }
    if (error instanceof InternalUserCannotBeClientError) {
      res.status(409).json({ error: error.message, code: 'INTERNAL_USER_CANNOT_BE_CLIENT' });
      return;
    }
    console.error('[Clients] Erro ao aceitar convite:', error);
    res.status(500).json({ error: 'Erro ao aceitar convite.' });
  }
};
