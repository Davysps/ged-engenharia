import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CollaborationPanel } from '../../src/features/collaboration/components/CollaborationPanel';

const listMock = vi.fn();
const createMock = vi.fn();
const updateMock = vi.fn();
const removeMock = vi.fn();

vi.mock('../../src/features/collaboration/services/collaboration.service', () => ({
  collaborationService: {
    list: (...args: unknown[]) => listMock(...args),
    create: (...args: unknown[]) => createMock(...args),
    update: (...args: unknown[]) => updateMock(...args),
    remove: (...args: unknown[]) => removeMock(...args),
  },
}));

vi.mock('../../src/features/collaboration/hooks/useCollaborationEvents', () => ({
  useCollaborationEvents: () => ({ connected: true, presence: [{ userId: 1, nome: 'Ana', connectedAt: '2026-01-01T00:00:00.000Z' }] }),
}));

describe('CollaborationPanel (Fase 6.4)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listMock.mockResolvedValue([
      {
        id: 10,
        contractId: 5,
        documentId: 99,
        revisionId: null,
        body: 'Comentário existente',
        status: 'OPEN',
        createdAt: '2026-12-22T10:00:00.000Z',
        updatedAt: '2026-12-22T10:00:00.000Z',
        resolvedAt: null,
        author: { id: 2, nome: 'Beto', email: 'beto@x.com' },
        resolvedBy: null,
      },
    ]);
    createMock.mockResolvedValue({
      id: 11,
      contractId: 5,
      documentId: 99,
      revisionId: null,
      body: 'Novo comentário',
      status: 'OPEN',
      createdAt: '2026-12-22T10:05:00.000Z',
      updatedAt: '2026-12-22T10:05:00.000Z',
      resolvedAt: null,
      author: { id: 1, nome: 'Ana', email: 'ana@x.com' },
      resolvedBy: null,
    });
    updateMock.mockResolvedValue({
      id: 10,
      contractId: 5,
      documentId: 99,
      revisionId: null,
      body: 'Comentário existente',
      status: 'RESOLVED',
      createdAt: '2026-12-22T10:00:00.000Z',
      updatedAt: '2026-12-22T10:06:00.000Z',
      resolvedAt: '2026-12-22T10:06:00.000Z',
      author: { id: 2, nome: 'Beto', email: 'beto@x.com' },
      resolvedBy: { id: 1, nome: 'Ana' },
    });
    removeMock.mockResolvedValue({ deleted: true, commentId: 10 });
    vi.stubGlobal('confirm', vi.fn(() => true));
  });

  it('lista comentários, mostra presença e envia novo comentário', async () => {
    render(<CollaborationPanel contractId={5} documentId={99} revisionId={null} canWrite={true} currentUserId={1} isManager={false} />);

    expect(await screen.findByText('Comentário existente')).toBeInTheDocument();
    expect(screen.getByText('Ao vivo')).toBeInTheDocument();
    expect(screen.getAllByText('Ana').length).toBeGreaterThan(0);

    fireEvent.change(screen.getByPlaceholderText('Escreva um comentário para a equipe...'), { target: { value: 'Novo comentário' } });
    fireEvent.click(screen.getByRole('button', { name: /comentar/i }));

    await waitFor(() => {
      expect(createMock).toHaveBeenCalledWith(5, 99, 'Novo comentário', null);
    });
    expect(await screen.findByText('Novo comentário')).toBeInTheDocument();
  });

  it('resolve e exclui comentário quando usuário pode gerenciar', async () => {
    render(<CollaborationPanel contractId={5} documentId={99} revisionId={null} canWrite={true} currentUserId={1} isManager={true} />);

    await screen.findByText('Comentário existente');
    fireEvent.click(screen.getByTitle('Resolver'));
    await waitFor(() => expect(updateMock).toHaveBeenCalledWith(5, 10, { resolved: true }));
    expect(await screen.findByText('Resolvido')).toBeInTheDocument();

    fireEvent.click(screen.getByTitle('Excluir'));
    await waitFor(() => expect(removeMock).toHaveBeenCalledWith(5, 10));
  });
});
