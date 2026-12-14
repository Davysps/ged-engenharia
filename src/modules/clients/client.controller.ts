import { Response } from 'express';
import { z } from 'zod';
import type { AuthRequest } from '../../middlewares/auth.middleware';
import {
  ClientService,
  ClientQuotaExceededError,
  ClientCnpjConflictError,
  ClientMemberUserNotFoundError,
  ClientMemberIsInternalError,
  ClientMemberNotFoundError,
  ClientLastAdminError,
} from './client.service';

const clientSchema = z.object({
  nome: z.string().trim().min(2).max(120),
  cnpj: z.string().trim().max(20).optional().nullable(),
});

const CLIENT_ROLES = ['CLIENT_ADMIN', 'CLIENT_REVIEWER', 'CLIENT_VIEWER'] as const;

const addClientMemberSchema = z.object({
  email: z.string().trim().email(),
  role: z.enum(CLIENT_ROLES).default('CLIENT_VIEWER'),
});

const updateClientMemberSchema = z.object({
  role: z.enum(CLIENT_ROLES),
});

function parseId(raw: string | string[] | undefined): number | null {
  if (Array.isArray(raw)) return null;
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

export const listClients = async (req: AuthRequest, res: Response): Promise<void> => {
  const organizationId = req.organizationId;
  if (!organizationId) {
    res.status(400).json({ error: 'Organização ativa não informada.' });
    return;
  }

  try {
    const clients = await ClientService.list(organizationId);
    res.status(200).json({ clients });
  } catch (error) {
    console.error('[Clients] Erro ao listar clientes:', error);
    res.status(500).json({ error: 'Erro ao buscar clientes.' });
  }
};

export const getClient = async (req: AuthRequest, res: Response): Promise<void> => {
  const organizationId = req.organizationId;
  const clientId = parseId(req.params.id);

  if (!organizationId || !clientId) {
    res.status(400).json({ error: 'Cliente inválido.' });
    return;
  }

  try {
    const client = await ClientService.get(organizationId, clientId);
    if (!client) {
      res.status(404).json({ error: 'Cliente não encontrado.' });
      return;
    }
    res.status(200).json({ client });
  } catch (error) {
    console.error('[Clients] Erro ao buscar cliente:', error);
    res.status(500).json({ error: 'Erro ao buscar cliente.' });
  }
};

export const createClient = async (req: AuthRequest, res: Response): Promise<void> => {
  const organizationId = req.organizationId;
  if (!organizationId) {
    res.status(400).json({ error: 'Organização ativa não informada.' });
    return;
  }

  const parsed = clientSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Dados inválidos.', details: parsed.error.format() });
    return;
  }

  try {
    const client = await ClientService.create(organizationId, parsed.data);
    res.status(201).json({ message: 'Cliente criado com sucesso.', client });
  } catch (error) {
    if (error instanceof ClientQuotaExceededError) {
      res.status(409).json({ error: error.message, code: 'CLIENT_QUOTA_EXCEEDED' });
      return;
    }
    if (error instanceof ClientCnpjConflictError) {
      res.status(409).json({ error: error.message, code: 'CNPJ_ALREADY_EXISTS' });
      return;
    }
    console.error('[Clients] Erro ao criar cliente:', error);
    res.status(500).json({ error: 'Erro ao criar cliente.' });
  }
};

export const updateClient = async (req: AuthRequest, res: Response): Promise<void> => {
  const organizationId = req.organizationId;
  const clientId = parseId(req.params.id);

  if (!organizationId || !clientId) {
    res.status(400).json({ error: 'Cliente inválido.' });
    return;
  }

  const parsed = clientSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Dados inválidos.', details: parsed.error.format() });
    return;
  }

  try {
    const client = await ClientService.update(organizationId, clientId, parsed.data);
    if (!client) {
      res.status(404).json({ error: 'Cliente não encontrado.' });
      return;
    }
    res.status(200).json({ message: 'Cliente atualizado com sucesso.', client });
  } catch (error) {
    if (error instanceof ClientCnpjConflictError) {
      res.status(409).json({ error: error.message, code: 'CNPJ_ALREADY_EXISTS' });
      return;
    }
    console.error('[Clients] Erro ao atualizar cliente:', error);
    res.status(500).json({ error: 'Erro ao atualizar cliente.' });
  }
};

export const listClientMembers = async (req: AuthRequest, res: Response): Promise<void> => {
  const organizationId = req.organizationId;
  const clientId = parseId(req.params.id);

  if (!organizationId || !clientId) {
    res.status(400).json({ error: 'Cliente inválido.' });
    return;
  }

  try {
    const members = await ClientService.listMembers(organizationId, clientId);
    if (!members) {
      res.status(404).json({ error: 'Cliente não encontrado.' });
      return;
    }
    res.status(200).json({ members });
  } catch (error) {
    console.error('[Clients] Erro ao listar usuários do portal:', error);
    res.status(500).json({ error: 'Erro ao buscar usuários do cliente.' });
  }
};

export const addClientMember = async (req: AuthRequest, res: Response): Promise<void> => {
  const organizationId = req.organizationId;
  const clientId = parseId(req.params.id);

  if (!organizationId || !clientId) {
    res.status(400).json({ error: 'Cliente inválido.' });
    return;
  }

  const parsed = addClientMemberSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Dados inválidos.', details: parsed.error.format() });
    return;
  }

  try {
    const member = await ClientService.addMember(
      organizationId,
      clientId,
      parsed.data.email,
      parsed.data.role
    );
    if (!member) {
      res.status(404).json({ error: 'Cliente não encontrado.' });
      return;
    }
    res.status(201).json({ message: 'Usuário vinculado ao portal do cliente.', member });
  } catch (error) {
    if (error instanceof ClientMemberUserNotFoundError) {
      res.status(404).json({ error: error.message, code: 'USER_NOT_FOUND' });
      return;
    }
    if (error instanceof ClientMemberIsInternalError) {
      res.status(409).json({ error: error.message, code: 'CLIENT_MEMBER_IS_INTERNAL' });
      return;
    }
    console.error('[Clients] Erro ao vincular usuário ao cliente:', error);
    res.status(500).json({ error: 'Erro ao vincular usuário ao cliente.' });
  }
};

export const updateClientMember = async (req: AuthRequest, res: Response): Promise<void> => {
  const organizationId = req.organizationId;
  const clientId = parseId(req.params.id);
  const memberUserId = parseId(req.params.userId);

  if (!organizationId || !clientId || !memberUserId) {
    res.status(400).json({ error: 'Cliente ou usuário inválido.' });
    return;
  }

  const parsed = updateClientMemberSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Dados inválidos.', details: parsed.error.format() });
    return;
  }

  try {
    const member = await ClientService.updateMember(
      organizationId,
      clientId,
      memberUserId,
      parsed.data.role
    );
    if (!member) {
      res.status(404).json({ error: 'Cliente não encontrado.' });
      return;
    }
    res.status(200).json({ message: 'Papel do usuário atualizado.', member });
  } catch (error) {
    if (error instanceof ClientMemberNotFoundError) {
      res.status(404).json({ error: error.message, code: 'CLIENT_MEMBER_NOT_FOUND' });
      return;
    }
    if (error instanceof ClientLastAdminError) {
      res.status(409).json({ error: error.message, code: 'LAST_CLIENT_ADMIN' });
      return;
    }
    console.error('[Clients] Erro ao atualizar usuário do cliente:', error);
    res.status(500).json({ error: 'Erro ao atualizar usuário do cliente.' });
  }
};

export const removeClientMember = async (req: AuthRequest, res: Response): Promise<void> => {
  const organizationId = req.organizationId;
  const clientId = parseId(req.params.id);
  const memberUserId = parseId(req.params.userId);

  if (!organizationId || !clientId || !memberUserId) {
    res.status(400).json({ error: 'Cliente ou usuário inválido.' });
    return;
  }

  try {
    const removed = await ClientService.removeMember(organizationId, clientId, memberUserId);
    if (removed === null) {
      res.status(404).json({ error: 'Cliente não encontrado.' });
      return;
    }
    res.status(200).json({ message: 'Usuário removido do portal do cliente.' });
  } catch (error) {
    if (error instanceof ClientMemberNotFoundError) {
      res.status(404).json({ error: error.message, code: 'CLIENT_MEMBER_NOT_FOUND' });
      return;
    }
    if (error instanceof ClientLastAdminError) {
      res.status(409).json({ error: error.message, code: 'LAST_CLIENT_ADMIN' });
      return;
    }
    console.error('[Clients] Erro ao remover usuário do cliente:', error);
    res.status(500).json({ error: 'Erro ao remover usuário do cliente.' });
  }
};
