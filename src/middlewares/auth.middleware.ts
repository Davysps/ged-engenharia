import { Request, Response, NextFunction } from 'express';
import type { ContractRole, OrganizationRole } from '@prisma/client';
import { prisma } from '../prisma';
import { runWithTenant, type TenantContext } from '../lib/tenantContext';
import { verifyAccessToken } from '../lib/auth/tokens';
import {
  resolveContractScope,
  resolveDocumentScope,
} from '../lib/db/adminBootstrap';

// Estendendo o Request do Express para incluir o ID do usuário logado
// e o contractId/organizationId (tenants) ativos na requisição.
export interface AuthRequest extends Request {
  userId?: number;
  contractId?: number;
  contractRole?: ContractRole;
  organizationId?: number;
  organizationRole?: OrganizationRole;
}

/**
 * Extrai a organização ativa (organizationId) enviada no header 'x-organization-id', query ou body.
 */
function extractTenantOrganizationId(req: Request): number | undefined {
  const raw =
    req.headers['x-organization-id'] ??
    req.query?.organizationId ??
    req.params?.organizationId ??
    (req as any).body?.organizationId;

  if (raw === undefined || raw === null || raw === '') return undefined;

  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

/**
 * Extrai o tenant (contractId)ativo da requisição autenticada.
 *
 * Como o JWT carrega apenas userId/globalRole e um usuário pode ser membro de
 * vários contratos, o tenant do momento é resolvido a partir da própria
 * requisição (query string, parâmetro de rota ou body). Valores ausentes ou
 * inválidos retornam undefined — a query segue SEM o filtro automático.
 */
function extractTenantContractId(req: Request): number | undefined {
  const raw =
    req.query?.contractId ??
    req.params?.contractId ??
    (req as any).body?.contractId;

  if (raw === undefined || raw === null || raw === '') return undefined;

  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

export const verifyToken = (req: AuthRequest, res: Response, next: NextFunction): void => {
  const authHeader = req.headers.authorization;

  if (!authHeader) {
    res.status(401).json({ error: 'Token não fornecido no cabeçalho.' });
    return;
  }

  const token = authHeader.split(' ')[1]; // Formato esperado: "Bearer <token>"

  // 1. Validação estrita: garante que a segunda parte (o token em si) realmente existe
  if (!token) {
    res.status(401).json({ error: 'Formato de token malformado. Use: Bearer <token>' });
    return;
  }

  // 2. Verificação de assinatura (RS256; HS256 apenas dev/test) e tipo do token
  try {
    const decoded = verifyAccessToken(token);

    // 4. Garantimos que o userId existe dentro do payload antes de atribuir
    if (decoded && decoded.userId) {
      const userId = Number(decoded.userId);
      req.userId = userId;

      const contractId = extractTenantContractId(req);
      if (contractId !== undefined) {
        req.contractId = contractId;
      }

      const organizationId = extractTenantOrganizationId(req);
      if (organizationId !== undefined) {
        req.organizationId = organizationId;
      }

      // 5. ETAPA 2.2 — Isolamento Multi-Tenant: envolve toda a continuação da
      // requisição no AsyncLocalStorage. A extensão do Prisma lê esse contexto
      // e injeta o `contractId` e `organizationId` automaticamente nas queries.
      const ctx: { userId?: number; contractId?: number; organizationId?: number } = { userId };
      if (contractId !== undefined) ctx.contractId = contractId;
      if (organizationId !== undefined) ctx.organizationId = organizationId;

      runWithTenant(ctx, next);
    } else {
      res.status(401).json({ error: 'Token malformado: informações de usuário ausentes.' });
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Configuração de JWT')) {
      console.error('[GED Engenharia] FATAL: configuração de JWT ausente.', error.message);
      res.status(500).json({ error: 'Erro interno de configuração do servidor.' });
      return;
    }
    res.status(401).json({ error: 'Token inválido ou expirado.' });
  }
};

/**
 * Confirma membership no contrato antes de executar handlers que recebem
 * contractId diretamente. A extensão Prisma já pode ter esse ID no contexto,
 * mas o filtro composto exige também o userId autenticado.
 */
export const requireContractMembership = (
  req: AuthRequest,
  res: Response,
  next: NextFunction
): void => {
  if (!req.userId) {
    res.status(401).json({ error: 'Usuário não autenticado.' });
    return;
  }
  const userId = req.userId;

  const contractId = extractTenantContractId(req);
  if (contractId === undefined) {
    res.status(400).json({ error: 'contractId é obrigatório e deve ser válido.' });
    return;
  }

  resolveContractScope(contractId)
    .then((scope) => {
      if (!scope) {
        res.status(403).json({ error: 'Acesso negado: você não é membro deste contrato.' });
        return;
      }
      return authorizeContractMembership(
        req,
        res,
        next,
        userId,
        contractId,
        scope.organizationId
      );
    })
    .catch((error: unknown) => {
      console.error('[GED Engenharia] Erro ao resolver escopo do contrato.', error);
      res.status(500).json({ error: 'Não foi possível validar o acesso ao contrato.' });
    });
};

const authorizeContractMembership = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
  userId: number,
  contractId: number,
  organizationId: number
): Promise<void> => {
  const ctx: TenantContext = { userId, contractId, organizationId };
  let membership: { role: ContractRole } | null;

  try {
    membership = await runWithTenant(ctx, () =>
      prisma.contractMembership.findUnique({
        where: { userId_contractId: { userId, contractId } },
        select: { role: true },
      })
    );
  } catch (error) {
    console.error('[GED Engenharia] Erro ao validar membership do contrato.', error);
    res.status(500).json({ error: 'Não foi possível validar o acesso ao contrato.' });
    return;
  }

  if (!membership) {
    res.status(403).json({ error: 'Acesso negado: você não é membro deste contrato.' });
    return;
  }

  req.contractId = contractId;
  req.contractRole = membership.role;
  runWithTenant(ctx, next);
};

/** Resolve o contrato por um documento e valida membership antes do handler. */
export const requireDocumentMembership = (
  req: AuthRequest,
  res: Response,
  next: NextFunction
): void => {
  if (!req.userId) {
    res.status(401).json({ error: 'Usuário não autenticado.' });
    return;
  }

  const rawDocumentId = req.params.id ?? req.params.documentId ?? req.query.documentId ?? (req.body as any)?.documentId;
  const documentId = Number(rawDocumentId);
  if (!Number.isInteger(documentId) || documentId <= 0) {
    res.status(400).json({ error: 'documentId é obrigatório e deve ser válido.' });
    return;
  }

  const userId = req.userId;

  resolveDocumentScope(documentId)
    .then(async (scope) => {
      if (!scope) {
        res.status(404).json({ error: 'Documento não encontrado.' });
        return;
      }

      const ctx: TenantContext = {
        userId,
        contractId: scope.contractId,
        organizationId: scope.organizationId,
      };
      const membership = await runWithTenant(ctx, () =>
        prisma.contractMembership.findUnique({
          where: { userId_contractId: { userId, contractId: scope.contractId } },
          select: { role: true },
        })
      );

      if (!membership) {
        res.status(404).json({ error: 'Documento não encontrado.' });
        return;
      }

      req.contractId = scope.contractId;
      req.contractRole = membership.role;
      runWithTenant(ctx, next);
    })
    .catch((error: unknown) => {
      console.error('[GED Engenharia] Erro ao validar acesso ao documento.', error);
      res.status(500).json({ error: 'Não foi possível validar o acesso ao documento.' });
    });
};

/**
 * Valida acesso a documento para usuários internos (ContractMembership)
 * OU usuários do portal do cliente (ClientMembership no cliente dono do contrato).
 * Usado em rotas de LEITURA (GET) que devem ser acessíveis ao portal do cliente.
 */
export const requireDocumentMembershipOrClient = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  if (!req.userId) {
    res.status(401).json({ error: 'Usuário não autenticado.' });
    return;
  }

  const rawDocumentId = req.params.id ?? req.params.documentId ?? req.query.documentId ?? (req.body as any)?.documentId;
  const documentId = Number(rawDocumentId);
  if (!Number.isInteger(documentId) || documentId <= 0) {
    res.status(400).json({ error: 'documentId é obrigatório e deve ser válido.' });
    return;
  }

  const userId = req.userId;

  try {
    const scope = await resolveDocumentScope(documentId);

    if (!scope) {
      res.status(404).json({ error: 'Documento não encontrado.' });
      return;
    }

    const ctx: TenantContext = {
      userId,
      contractId: scope.contractId,
      organizationId: scope.organizationId,
    };

    // Verifica se o usuário é cliente (portal)
    const actor = await prisma.user.findUnique({
      where: { id: userId },
      select: { isClient: true },
    });

    const isClient = actor?.isClient === true;

    if (isClient) {
      // Portal do cliente: valida ClientMembership no cliente dono do contrato
      const clientMembership = await runWithTenant(ctx, () =>
        prisma.clientMembership.findFirst({
          where: { clientId: scope.clientId, userId },
          select: { role: true },
        })
      );
      if (!clientMembership) {
        res.status(403).json({ error: 'Acesso negado: você não é membro deste cliente.' });
        return;
      }
      req.contractId = scope.contractId;
      req.contractRole = 'LEITOR' as any;
      runWithTenant(ctx, next);
    } else {
      // Usuário interno: valida ContractMembership
      await authorizeContractMembership(
        req,
        res,
        next,
        userId,
        scope.contractId,
        scope.organizationId
      );
    }
  } catch (error) {
    console.error('[GED Engenharia] Erro ao validar acesso ao documento (client ou contract).', error);
    res.status(500).json({ error: 'Não foi possível validar o acesso ao documento.' });
  }
};

/**
 * Valida se o usuário autenticado pertence à organização ativa (organizationId).
 */
export const requireOrganizationMembership = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  if (!req.userId) {
    res.status(401).json({ error: 'Usuário não autenticado.' });
    return;
  }

  const organizationId = req.organizationId ?? extractTenantOrganizationId(req);
  if (!organizationId) {
    res.status(400).json({ error: 'Cabeçalho x-organization-id é obrigatório para esta operação.' });
    return;
  }

  const userId = req.userId;
  try {
    const ctx: TenantContext = {
      userId,
      organizationId,
    };
    const membership = await runWithTenant(ctx, () =>
      prisma.organizationMembership.findFirst({
        where: {
          userId,
          organizationId,
        },
      })
    );

    if (!membership) {
      res.status(403).json({ error: 'Acesso negado: você não pertence a esta organização.' });
      return;
    }

    req.organizationId = organizationId;
    req.organizationRole = membership.role;
    runWithTenant(ctx, next);
  } catch (error) {
    console.error('[Auth] Erro ao validar membership na organização:', error);
    res.status(500).json({ error: 'Erro ao validar acesso à organização.' });
  }
};

export const requireContractOrDocumentMembership = (
  req: AuthRequest,
  res: Response,
  next: NextFunction
): void => {
  if (extractTenantContractId(req) !== undefined) {
    requireContractMembership(req, res, next);
    return;
  }
  requireDocumentMembership(req, res, next);
};

/** Restringe operações de envio de documentos aos papéis que podem criar/revisar. */
export const requireDocumentWriteRole = (
  req: AuthRequest,
  res: Response,
  next: NextFunction
): void => {
  if (!req.contractRole || !['GESTOR', 'COORDENADOR'].includes(req.contractRole)) {
    res.status(403).json({ error: 'Acesso negado: apenas Gestores ou Coordenadores podem enviar documentos.' });
    return;
  }
  next();
};
