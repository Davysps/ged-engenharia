import { Response } from 'express';
import { z } from 'zod';
import type { AuthRequest } from '../../middlewares/auth.middleware';
import {
  ClientService,
  ClientQuotaExceededError,
  ClientCnpjConflictError,
} from './client.service';

const clientSchema = z.object({
  nome: z.string().trim().min(2).max(120),
  cnpj: z.string().trim().max(20).optional().nullable(),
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
