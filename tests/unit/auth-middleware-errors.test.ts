import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Request, Response, NextFunction } from 'express';

// Mocks definidos como factory functions para evitar problemas de hoisting
vi.mock('../../src/prisma', () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    contractMembership: { findUnique: vi.fn() },
    clientMembership: { findFirst: vi.fn() },
    organizationMembership: { findFirst: vi.fn() },
  },
}));

vi.mock('../../src/lib/db/adminBootstrap', () => ({
  resolveContractScope: vi.fn(),
  resolveDocumentScope: vi.fn(),
}));

vi.mock('../../src/lib/tenantContext', () => ({
  runWithTenant: vi.fn(),
}));

vi.mock('../../src/lib/auth/tokens', () => ({
  verifyAccessToken: vi.fn(),
}));

// Importar depois dos mocks
import { prisma } from '../../src/prisma';
import { resolveContractScope, resolveDocumentScope } from '../../src/lib/db/adminBootstrap';
import { runWithTenant } from '../../src/lib/tenantContext';
import { verifyAccessToken } from '../../src/lib/auth/tokens';
import { verifyToken, requireContractMembership, requireDocumentMembership, requireDocumentMembershipOrClient, requireOrganizationMembership, requireContractOrDocumentMembership, requireDocumentWriteRole } from '../../src/middlewares/auth.middleware';

function createMockReq(overrides: Partial<Request> = {}): Request {
  return {
    headers: {},
    query: {},
    params: {},
    body: {},
    ...overrides,
  } as Request;
}

function createMockRes(): Response {
  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  } as unknown as Response;
  return res;
}

function createMockNext(): NextFunction {
  return vi.fn();
}

// Helper para aguardar todas as microtasks (promise chains)
async function flushPromises(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, 50));
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setTimeout(resolve, 10));
}

describe('auth.middleware - branches de erro', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    verifyAccessToken.mockReturnValue({ userId: 1, globalRole: 'USER' });
    runWithTenant.mockImplementation(async (ctx: any, fn: any) => fn());
  });

  describe('verifyToken', () => {
    it('retorna 401 sem authorization header', async () => {
      const req = createMockReq();
      const res = createMockRes();
      const next = createMockNext();

      verifyToken(req, res, next);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.json).toHaveBeenCalledWith({ error: 'Token não fornecido no cabeçalho.' });
      expect(next).not.toHaveBeenCalled();
    });

    it('retorna 401 com token malformado (só Bearer)', async () => {
      const req = createMockReq({ headers: { authorization: 'Bearer' } });
      const res = createMockRes();
      const next = createMockNext();

      verifyToken(req, res, next);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.json).toHaveBeenCalledWith({ error: 'Formato de token malformado. Use: Bearer <token>' });
    });

    it('retorna 401 quando verifyAccessToken lança erro', async () => {
      const req = createMockReq({ headers: { authorization: 'Bearer invalid' } });
      const res = createMockRes();
      const next = createMockNext();
      verifyAccessToken.mockImplementation(() => { throw new Error('Invalid token'); });

      verifyToken(req, res, next);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.json).toHaveBeenCalledWith({ error: 'Token inválido ou expirado.' });
    });

    it('retorna 500 quando erro de configuração JWT', async () => {
      const req = createMockReq({ headers: { authorization: 'Bearer token' } });
      const res = createMockRes();
      const next = createMockNext();
      verifyAccessToken.mockImplementation(() => { throw new Error('Configuração de JWT ausente'); });

      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      verifyToken(req, res, next);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: 'Erro interno de configuração do servidor.' });
      consoleErrorSpy.mockRestore();
    });

    it('retorna 401 quando decoded não tem userId', async () => {
      const req = createMockReq({ headers: { authorization: 'Bearer token' } });
      const res = createMockRes();
      const next = createMockNext();
      verifyAccessToken.mockReturnValue({ globalRole: 'USER' });

      verifyToken(req, res, next);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.json).toHaveBeenCalledWith({ error: 'Token malformado: informações de usuário ausentes.' });
    });
  });

  describe('requireContractMembership', () => {
    it('retorna 401 sem userId', async () => {
      const req = createMockReq();
      const res = createMockRes();
      const next = createMockNext();

      await requireContractMembership(req as any, res, next);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.json).toHaveBeenCalledWith({ error: 'Usuário não autenticado.' });
    });

    it('retorna 400 sem contractId', async () => {
      const req = createMockReq({ userId: 1 });
      const res = createMockRes();
      const next = createMockNext();

      await requireContractMembership(req as any, res, next);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: 'contractId é obrigatório e deve ser válido.' });
    });

    it('retorna 403 quando resolveContractScope retorna null', async () => {
      const req = createMockReq({ userId: 1, query: { contractId: '999' } });
      const res = createMockRes();
      const next = createMockNext();
      resolveContractScope.mockResolvedValue(null);

      await requireContractMembership(req as any, res, next);

      // Aguarda o promise chain resolver
      await new Promise(r => setTimeout(r, 10));

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({ error: 'Acesso negado: você não é membro deste contrato.' });
    });

    it('retorna 500 quando resolveContractScope lança erro', async () => {
      const req = createMockReq({ userId: 1, query: { contractId: '1' } });
      const res = createMockRes();
      const next = createMockNext();
      resolveContractScope.mockRejectedValue(new Error('DB error'));

      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      await requireContractMembership(req as any, res, next);
      await new Promise(r => setTimeout(r, 10));

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: 'Não foi possível validar o acesso ao contrato.' });
      consoleErrorSpy.mockRestore();
    });

    it('retorna 403 quando runWithTenant não encontra membership', async () => {
      const req = createMockReq({ userId: 1, query: { contractId: '1' } });
      const res = createMockRes();
      const next = createMockNext();
      resolveContractScope.mockResolvedValue({ contractId: 1, organizationId: 1 });
      runWithTenant.mockResolvedValue(null);

      await requireContractMembership(req as any, res, next);
      await new Promise(r => setTimeout(r, 10));

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({ error: 'Acesso negado: você não é membro deste contrato.' });
    });

    it('retorna 500 quando runWithTenant lança erro ao buscar membership', async () => {
      const req = createMockReq({ userId: 1, query: { contractId: '1' } });
      const res = createMockRes();
      const next = createMockNext();
      resolveContractScope.mockResolvedValue({ contractId: 1, organizationId: 1 });
      runWithTenant.mockRejectedValue(new Error('DB error'));

      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      await requireContractMembership(req as any, res, next);
      await new Promise(r => setTimeout(r, 10));

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: 'Não foi possível validar o acesso ao contrato.' });
      consoleErrorSpy.mockRestore();
    });
  });

  describe('requireDocumentMembership', () => {
    it('retorna 401 sem userId', async () => {
      const req = createMockReq({ params: { id: '1' } });
      const res = createMockRes();
      const next = createMockNext();

      await requireDocumentMembership(req as any, res, next);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.json).toHaveBeenCalledWith({ error: 'Usuário não autenticado.' });
    });

    it('retorna 400 com documentId inválido', async () => {
      const req = createMockReq({ userId: 1, params: { id: 'invalid' } });
      const res = createMockRes();
      const next = createMockNext();

      await requireDocumentMembership(req as any, res, next);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: 'documentId é obrigatório e deve ser válido.' });
    });

    it('retorna 404 quando resolveDocumentScope retorna null', async () => {
      const req = createMockReq({ userId: 1, params: { id: '999' } });
      const res = createMockRes();
      const next = createMockNext();
      resolveDocumentScope.mockResolvedValue(null);

      await requireDocumentMembership(req as any, res, next);
      await new Promise(r => setTimeout(r, 10));

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith({ error: 'Documento não encontrado.' });
    });

    it('retorna 500 quando resolveDocumentScope lança erro', async () => {
      const req = createMockReq({ userId: 1, params: { id: '1' } });
      const res = createMockRes();
      const next = createMockNext();
      resolveDocumentScope.mockRejectedValue(new Error('DB error'));

      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      await requireDocumentMembership(req as any, res, next);
      await new Promise(r => setTimeout(r, 10));

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: 'Não foi possível validar o acesso ao documento.' });
      consoleErrorSpy.mockRestore();
    });

    it('retorna 404 quando membership não encontrado', async () => {
      const req = createMockReq({ userId: 1, params: { id: '1' } });
      const res = createMockRes();
      const next = createMockNext();
      resolveDocumentScope.mockResolvedValue({ contractId: 1, organizationId: 1 });
      runWithTenant.mockResolvedValue(null);

      await requireDocumentMembership(req as any, res, next);
      await new Promise(r => setTimeout(r, 10));

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith({ error: 'Documento não encontrado.' });
    });
  });

  describe('requireDocumentMembershipOrClient', () => {
    it('retorna 401 sem userId', async () => {
      const req = createMockReq({ params: { id: '1' } });
      const res = createMockRes();
      const next = createMockNext();

      await requireDocumentMembershipOrClient(req as any, res, next);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.json).toHaveBeenCalledWith({ error: 'Usuário não autenticado.' });
    });

    it('retorna 400 com documentId inválido', async () => {
      const req = createMockReq({ userId: 1, params: { id: 'invalid' } });
      const res = createMockRes();
      const next = createMockNext();

      await requireDocumentMembershipOrClient(req as any, res, next);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: 'documentId é obrigatório e deve ser válido.' });
    });

    it('retorna 404 quando resolveDocumentScope retorna null', async () => {
      const req = createMockReq({ userId: 1, params: { id: '999' } });
      const res = createMockRes();
      const next = createMockNext();
      resolveDocumentScope.mockResolvedValue(null);

      await requireDocumentMembershipOrClient(req as any, res, next);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith({ error: 'Documento não encontrado.' });
    });

    it('retorna 403 para cliente sem ClientMembership', async () => {
      const req = createMockReq({ userId: 1, params: { id: '1' } });
      const res = createMockRes();
      const next = createMockNext();
      resolveDocumentScope.mockResolvedValue({ contractId: 1, organizationId: 1, clientId: 1 });
      prisma.user.findUnique.mockResolvedValue({ isClient: true });
      runWithTenant.mockResolvedValue(null);

      await requireDocumentMembershipOrClient(req as any, res, next);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({ error: 'Acesso negado: você não é membro deste cliente.' });
    });

    it('chama next() para cliente com ClientMembership válido', async () => {
      const req = createMockReq({ userId: 1, params: { id: '1' } });
      const res = createMockRes();
      const next = createMockNext();
      resolveDocumentScope.mockResolvedValue({ contractId: 1, organizationId: 1, clientId: 1 });
      prisma.user.findUnique.mockResolvedValue({ isClient: true });
      runWithTenant.mockImplementation(async (ctx: any, fn: any) => fn());
      prisma.clientMembership.findFirst.mockResolvedValue({ role: 'CLIENT_REVIEWER' });

      await requireDocumentMembershipOrClient(req as any, res, next);

      expect(next).toHaveBeenCalled();
      expect(req.contractId).toBe(1);
      expect(req.contractRole).toBe('LEITOR');
    });

    it('retorna 500 quando erro inesperado', async () => {
      const req = createMockReq({ userId: 1, params: { id: '1' } });
      const res = createMockRes();
      const next = createMockNext();
      resolveDocumentScope.mockRejectedValue(new Error('DB error'));

      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      await requireDocumentMembershipOrClient(req as any, res, next);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: 'Não foi possível validar o acesso ao documento.' });
      consoleErrorSpy.mockRestore();
    });
  });

  describe('requireOrganizationMembership', () => {
    it('retorna 401 sem userId', async () => {
      const req = createMockReq({ headers: { 'x-organization-id': '1' } });
      const res = createMockRes();
      const next = createMockNext();

      await requireOrganizationMembership(req as any, res, next);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.json).toHaveBeenCalledWith({ error: 'Usuário não autenticado.' });
    });

    it('retorna 400 sem x-organization-id', async () => {
      const req = createMockReq({ userId: 1 });
      const res = createMockRes();
      const next = createMockNext();

      await requireOrganizationMembership(req as any, res, next);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: 'Cabeçalho x-organization-id é obrigatório para esta operação.' });
    });

    it('retorna 403 quando membership não encontrado', async () => {
      const req = createMockReq({ userId: 1, organizationId: 1 });
      const res = createMockRes();
      const next = createMockNext();
      prisma.organizationMembership.findFirst.mockResolvedValue(null);

      await requireOrganizationMembership(req as any, res, next);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({ error: 'Acesso negado: você não pertence a esta organização.' });
    });

    it('retorna 500 quando erro de banco', async () => {
      const req = createMockReq({ userId: 1, organizationId: 1 });
      const res = createMockRes();
      const next = createMockNext();
      prisma.organizationMembership.findFirst.mockRejectedValue(new Error('DB error'));

      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      await requireOrganizationMembership(req as any, res, next);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: 'Erro ao validar acesso à organização.' });
      consoleErrorSpy.mockRestore();
    });

    it('chama next() quando membership encontrado', async () => {
      const req = createMockReq({ userId: 1, organizationId: 1 });
      const res = createMockRes();
      const next = createMockNext();
      prisma.organizationMembership.findFirst.mockResolvedValue({ role: 'ORG_ADMIN' });

      await requireOrganizationMembership(req as any, res, next);

      expect(next).toHaveBeenCalled();
      expect(req.organizationRole).toBe('ORG_ADMIN');
    });
  });

  describe('requireDocumentWriteRole', () => {
    it('retorna 403 sem contractRole', async () => {
      const req = createMockReq({ userId: 1 });
      const res = createMockRes();
      const next = createMockNext();

      requireDocumentWriteRole(req as any, res, next);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({ error: 'Acesso negado: apenas Gestores ou Coordenadores podem enviar documentos.' });
      expect(next).not.toHaveBeenCalled();
    });

    it('retorna 403 com contractRole não autorizado (ENGENHEIRO)', async () => {
      const req = createMockReq({ userId: 1, contractRole: 'ENGENHEIRO' });
      const res = createMockRes();
      const next = createMockNext();

      requireDocumentWriteRole(req as any, res, next);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(next).not.toHaveBeenCalled();
    });

    it('chama next() com contractRole GESTOR', async () => {
      const req = createMockReq({ userId: 1, contractRole: 'GESTOR' });
      const res = createMockRes();
      const next = createMockNext();

      requireDocumentWriteRole(req as any, res, next);

      expect(next).toHaveBeenCalled();
    });

    it('chama next() com contractRole COORDENADOR', async () => {
      const req = createMockReq({ userId: 1, contractRole: 'COORDENADOR' });
      const res = createMockRes();
      const next = createMockNext();

      requireDocumentWriteRole(req as any, res, next);

      expect(next).toHaveBeenCalled();
    });
  });
});