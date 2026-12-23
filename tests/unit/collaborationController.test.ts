import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createCollaborationComment, listCollaborationComments, updateCollaborationComment, deleteCollaborationComment } from '../../src/modules/collaboration/collaboration.controller';
import { CollaborationService, CollaborationError } from '../../src/modules/collaboration/collaboration.service';

vi.mock('../../src/modules/collaboration/collaboration.service', async () => {
  const actual = await vi.importActual<typeof import('../../src/modules/collaboration/collaboration.service')>('../../src/modules/collaboration/collaboration.service');
  return {
    ...actual,
    CollaborationService: {
      list: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      remove: vi.fn(),
    },
  };
});

function mockRes() {
  const res: any = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  res.setHeader = vi.fn();
  return res as any;
}

describe('Collaboration controller (unit)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('bloqueia criação para papel sem permissão de escrita', async () => {
    const req = {
      userId: 10,
      contractId: 5,
      contractRole: 'LEITOR',
      params: { contractId: '5' },
      query: { documentId: '99' },
      body: { body: 'Oi' },
    } as any;
    const res = mockRes();

    await createCollaborationComment(req, res);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'COLLAB_FORBIDDEN' }));
    expect((CollaborationService.create as any)).not.toHaveBeenCalled();
  });

  it('lista comentários com filtros válidos', async () => {
    (CollaborationService.list as any).mockResolvedValue([{ id: 1 }]);
    const req = {
      userId: 10,
      contractId: 5,
      contractRole: 'GESTOR',
      params: { contractId: '5' },
      query: { documentId: '99' },
    } as any;
    const res = mockRes();

    await listCollaborationComments(req, res);

    expect(CollaborationService.list).toHaveBeenCalledWith({ contractId: 5, documentId: 99 });
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({ comments: [{ id: 1 }] });
  });

  it('mapeia erro de domínio', async () => {
    (CollaborationService.list as any).mockRejectedValue(new CollaborationError(404, 'COLLAB_DOCUMENT_NOT_FOUND', 'nope'));
    const req = {
      userId: 10,
      contractId: 5,
      contractRole: 'GESTOR',
      params: { contractId: '5' },
      query: { documentId: '99' },
    } as any;
    const res = mockRes();

    await listCollaborationComments(req, res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: 'nope', code: 'COLLAB_DOCUMENT_NOT_FOUND' });
  });

  it('valida payload e ids inválidos', async () => {
    const res1 = mockRes();
    await createCollaborationComment({ userId: 1, contractId: 5, contractRole: 'GESTOR', params: { contractId: '5' }, query: { documentId: '9' }, body: {} } as any, res1);
    expect(res1.status).toHaveBeenCalledWith(400);

    const res2 = mockRes();
    await updateCollaborationComment({ userId: 1, contractId: 5, contractRole: 'GESTOR', params: { contractId: '5', commentId: 'abc' }, body: { resolved: true } } as any, res2);
    expect(res2.status).toHaveBeenCalledWith(400);

    const res3 = mockRes();
    await deleteCollaborationComment({ userId: 1, contractId: 5, contractRole: 'GESTOR', params: { contractId: '5', commentId: '0' } } as any, res3);
    expect(res3.status).toHaveBeenCalledWith(400);
  });

  it('atualiza e exclui comentário quando serviço autoriza', async () => {
    (CollaborationService.update as any).mockResolvedValue({ id: 7, status: 'RESOLVED' });
    (CollaborationService.remove as any).mockResolvedValue({ id: 7 });

    const resU = mockRes();
    await updateCollaborationComment({ userId: 1, contractId: 5, contractRole: 'GESTOR', params: { contractId: '5', commentId: '7' }, body: { resolved: true } } as any, resU);
    expect(resU.status).toHaveBeenCalledWith(200);
    expect(resU.json).toHaveBeenCalledWith({ comment: { id: 7, status: 'RESOLVED' } });

    const resD = mockRes();
    await deleteCollaborationComment({ userId: 1, contractId: 5, contractRole: 'GESTOR', params: { contractId: '5', commentId: '7' } } as any, resD);
    expect(resD.status).toHaveBeenCalledWith(200);
    expect(resD.json).toHaveBeenCalledWith({ deleted: true, commentId: 7 });
  });
});
