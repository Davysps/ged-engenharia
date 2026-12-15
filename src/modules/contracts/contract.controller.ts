import { Response } from 'express';
import { z } from 'zod';
import type { ContractRole } from '@prisma/client';
import type { AuthRequest } from '../../middlewares/auth.middleware';
import {
  ContractService,
  ContractClientNotFoundError,
  ContractProjectInvalidError,
  ContractCodigoConflictError,
  ContractUserNotFoundError,
  ContractLastManagerError,
  InternalUserQuotaExceededError,
} from './contract.service';

const createContractSchema = z.object({
  nome: z.string().trim().min(2).max(160),
  codigo: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .regex(/^[A-Za-z0-9._-]+$/, 'Código deve conter apenas letras, números, ponto, hífen ou sublinhado'),
  clientId: z.number().int().positive(),
  projectId: z.number().int().positive().nullable().optional(),
  descricao: z.string().trim().max(2000).nullable().optional(),
});

const updateContractSchema = z.object({
  nome: z.string().trim().min(2).max(160).optional(),
  projectId: z.number().int().positive().nullable().optional(),
  descricao: z.string().trim().max(2000).nullable().optional(),
});

const CONTRACT_ROLES = [
  'GESTOR',
  'COORDENADOR',
  'ENGENHEIRO',
  'DOC_CONTROL',
  'PLANEJADOR',
  'LEITOR',
] as const;

const addMemberSchema = z.object({
  email: z.string().trim().email(),
  role: z.enum(CONTRACT_ROLES),
});

function parseId(raw: string | string[] | undefined): number | null {
  if (Array.isArray(raw)) return null;
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

export const listContracts = async (req: AuthRequest, res: Response): Promise<void> => {
  const { userId, organizationId } = req;
  if (!userId || !organizationId) {
    res.status(400).json({ error: 'Organização ativa não informada.' });
    return;
  }

  const rawValue = req.query.clientId;
  let clientId: number | undefined;
  if (rawValue !== undefined) {
    if (typeof rawValue !== 'string') {
      res.status(400).json({ error: 'clientId inválido.' });
      return;
    }
    const parsed = parseId(rawValue);
    if (parsed === null) {
      res.status(400).json({ error: 'clientId inválido.' });
      return;
    }
    clientId = parsed;
  }

  try {
    const contracts = await ContractService.list(
      organizationId,
      userId,
      req.organizationRole === 'ORG_ADMIN',
      clientId
    );
    res.status(200).json({ contracts });
  } catch (error) {
    console.error('[Contracts] Erro ao listar contratos:', error);
    res.status(500).json({ error: 'Erro ao buscar contratos.' });
  }
};

export const getContract = async (req: AuthRequest, res: Response): Promise<void> => {
  const { userId, organizationId } = req;
  const contractId = parseId(req.params.id);

  if (!userId || !organizationId || !contractId) {
    res.status(400).json({ error: 'Contrato inválido.' });
    return;
  }

  try {
    const contract = await ContractService.get(
      organizationId,
      userId,
      req.organizationRole === 'ORG_ADMIN',
      contractId
    );
    if (!contract) {
      res.status(404).json({ error: 'Contrato não encontrado.' });
      return;
    }
    res.status(200).json({ contract });
  } catch (error) {
    console.error('[Contracts] Erro ao buscar contrato:', error);
    res.status(500).json({ error: 'Erro ao buscar contrato.' });
  }
};

export const createContract = async (req: AuthRequest, res: Response): Promise<void> => {
  const { userId, organizationId } = req;
  if (!userId || !organizationId) {
    res.status(400).json({ error: 'Organização ativa não informada.' });
    return;
  }

  const parsed = createContractSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Dados inválidos.', details: parsed.error.format() });
    return;
  }

  try {
    const contract = await ContractService.create(organizationId, userId, parsed.data);
    res.status(201).json({ message: 'Contrato criado com sucesso.', contract });
  } catch (error) {
    if (error instanceof ContractClientNotFoundError) {
      res.status(404).json({ error: error.message, code: 'CLIENT_NOT_FOUND' });
      return;
    }
    if (error instanceof ContractProjectInvalidError) {
      res.status(400).json({ error: error.message, code: 'PROJECT_INVALID' });
      return;
    }
    if (error instanceof ContractCodigoConflictError) {
      res.status(409).json({ error: error.message, code: 'CONTRACT_CODE_ALREADY_EXISTS' });
      return;
    }
    console.error('[Contracts] Erro ao criar contrato:', error);
    res.status(500).json({ error: 'Erro ao criar contrato.' });
  }
};

export const updateContract = async (req: AuthRequest, res: Response): Promise<void> => {
  const { userId, organizationId } = req;
  const contractId = parseId(req.params.id);

  if (!userId || !organizationId || !contractId) {
    res.status(400).json({ error: 'Contrato inválido.' });
    return;
  }

  const parsed = updateContractSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Dados inválidos.', details: parsed.error.format() });
    return;
  }

  try {
    const access = await ContractService.resolveAccess(
      organizationId,
      userId,
      contractId,
      req.organizationRole === 'ORG_ADMIN'
    );
    if (!access) {
      res.status(404).json({ error: 'Contrato não encontrado.' });
      return;
    }
    if (!ContractService.canManage(access)) {
      res.status(403).json({ error: 'Acesso negado: você não administra este contrato.' });
      return;
    }

    const contract = await ContractService.update(contractId, parsed.data, access.clientId);
    res.status(200).json({ message: 'Contrato atualizado com sucesso.', contract });
  } catch (error) {
    if (error instanceof ContractProjectInvalidError) {
      res.status(400).json({ error: error.message, code: 'PROJECT_INVALID' });
      return;
    }
    console.error('[Contracts] Erro ao atualizar contrato:', error);
    res.status(500).json({ error: 'Erro ao atualizar contrato.' });
  }
};

export const listContractMembers = async (req: AuthRequest, res: Response): Promise<void> => {
  const { userId, organizationId } = req;
  const contractId = parseId(req.params.id);

  if (!userId || !organizationId || !contractId) {
    res.status(400).json({ error: 'Contrato inválido.' });
    return;
  }

  try {
    const access = await ContractService.resolveAccess(
      organizationId,
      userId,
      contractId,
      req.organizationRole === 'ORG_ADMIN'
    );
    if (!access) {
      res.status(404).json({ error: 'Contrato não encontrado.' });
      return;
    }

    const members = await ContractService.listMembers(contractId);
    res.status(200).json({ members });
  } catch (error) {
    console.error('[Contracts] Erro ao listar membros:', error);
    res.status(500).json({ error: 'Erro ao buscar membros do contrato.' });
  }
};

export const addContractMember = async (req: AuthRequest, res: Response): Promise<void> => {
  const { userId, organizationId } = req;
  const contractId = parseId(req.params.id);

  if (!userId || !organizationId || !contractId) {
    res.status(400).json({ error: 'Contrato inválido.' });
    return;
  }

  const parsed = addMemberSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Dados inválidos.', details: parsed.error.format() });
    return;
  }

  try {
    const access = await ContractService.resolveAccess(
      organizationId,
      userId,
      contractId,
      req.organizationRole === 'ORG_ADMIN'
    );
    if (!access) {
      res.status(404).json({ error: 'Contrato não encontrado.' });
      return;
    }
    if (!ContractService.canManage(access)) {
      res.status(403).json({ error: 'Acesso negado: você não administra este contrato.' });
      return;
    }

    const member = await ContractService.addMember(
      organizationId,
      contractId,
      parsed.data.email,
      parsed.data.role as ContractRole
    );
    res.status(201).json({ message: 'Membro vinculado ao contrato.', member });
  } catch (error) {
    if (error instanceof ContractUserNotFoundError) {
      res.status(404).json({ error: error.message, code: 'USER_NOT_FOUND' });
      return;
    }
    if (error instanceof InternalUserQuotaExceededError) {
      res.status(409).json({ error: error.message, code: 'INTERNAL_USER_QUOTA_EXCEEDED' });
      return;
    }
    console.error('[Contracts] Erro ao vincular membro:', error);
    res.status(500).json({ error: 'Erro ao vincular membro ao contrato.' });
  }
};

export const removeContractMember = async (req: AuthRequest, res: Response): Promise<void> => {
  const { userId, organizationId } = req;
  const contractId = parseId(req.params.id);
  const memberUserId = parseId(req.params.userId);

  if (!userId || !organizationId || !contractId || !memberUserId) {
    res.status(400).json({ error: 'Contrato ou usuário inválido.' });
    return;
  }

  try {
    const access = await ContractService.resolveAccess(
      organizationId,
      userId,
      contractId,
      req.organizationRole === 'ORG_ADMIN'
    );
    if (!access) {
      res.status(404).json({ error: 'Contrato não encontrado.' });
      return;
    }
    if (!ContractService.canManage(access)) {
      res.status(403).json({ error: 'Acesso negado: você não administra este contrato.' });
      return;
    }

    const removed = await ContractService.removeMember(contractId, memberUserId);
    if (!removed) {
      res.status(404).json({ error: 'Usuário não é membro deste contrato.' });
      return;
    }
    res.status(200).json({ message: 'Membro removido do contrato.' });
  } catch (error) {
    if (error instanceof ContractLastManagerError) {
      res.status(409).json({ error: error.message, code: 'LAST_CONTRACT_MANAGER' });
      return;
    }
    console.error('[Contracts] Erro ao remover membro:', error);
    res.status(500).json({ error: 'Erro ao remover membro do contrato.' });
  }
};
