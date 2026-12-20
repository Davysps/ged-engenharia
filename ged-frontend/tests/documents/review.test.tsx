import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ReviewChecklist } from '../../src/features/documents/components/ReviewChecklist';
import { SignatureStamp } from '../../src/features/documents/components/SignatureStamp';
import {
  buildChecklistPayload,
  consolidateRevisionComments,
  countPendingChecklistItems,
  formatDueAt,
  isApprovalOverdue,
  isChecklistComplete,
  shortSignatureHash,
  toggleChecklistItem,
} from '../../src/features/documents/lib/review';
import { documentService } from '../../src/features/documents/services/document.service';
import type {
  ApprovalChecklistItem,
  ApprovalWorkflowDetail,
} from '../../src/features/documents/types/document.types';

const apiMock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));

vi.mock('../../src/lib/axios', () => ({ api: apiMock }));

const checklist: ApprovalChecklistItem[] = [
  { label: 'Norma verificada', checked: true },
  { label: 'Cotas conferidas', checked: false },
];

describe('helpers da tela de revisão (Fase 4.2)', () => {
  it('avalia conclusão e alternância do checklist sem mutar a lista', () => {
    expect(isChecklistComplete(null)).toBe(true);
    expect(isChecklistComplete([])).toBe(true);
    expect(isChecklistComplete(checklist)).toBe(false);
    expect(isChecklistComplete([{ label: 'A', checked: true }])).toBe(true);

    expect(countPendingChecklistItems(checklist)).toBe(1);
    expect(countPendingChecklistItems(null)).toBe(0);

    const toggled = toggleChecklistItem(checklist, 'Cotas conferidas', true);
    expect(toggled).toEqual([
      { label: 'Norma verificada', checked: true },
      { label: 'Cotas conferidas', checked: true },
    ]);
    expect(checklist[1].checked).toBe(false);
    expect(toggleChecklistItem(null, 'A', true)).toEqual([]);

    expect(buildChecklistPayload(null)).toBeUndefined();
    expect(buildChecklistPayload([])).toBeUndefined();
    expect(buildChecklistPayload([{ label: ' A ', checked: true }])).toEqual([
      { label: ' A ', checked: true },
    ]);
  });

  it('formata prazo SLA, detecta atraso e resume hash de assinatura', () => {
    expect(formatDueAt(null)).toBeNull();
    expect(formatDueAt('data-invalida')).toBeNull();
    expect(formatDueAt('2026-12-20T12:00:00.000Z')).not.toBeNull();

    const now = new Date('2026-12-20T12:00:00.000Z');
    expect(isApprovalOverdue(null, now)).toBe(false);
    expect(isApprovalOverdue('data-invalida', now)).toBe(false);
    expect(isApprovalOverdue('2026-12-20T11:59:59.000Z', now)).toBe(true);
    expect(isApprovalOverdue('2026-12-20T12:00:01.000Z', now)).toBe(false);

    expect(shortSignatureHash(null)).toBeNull();
    expect(shortSignatureHash('abc123')).toBe('abc123');
    const full = 'a'.repeat(64);
    expect(shortSignatureHash(full)).toBe(`${'a'.repeat(10)}…${'a'.repeat(8)}`);
  });

  it('consolida comentários e anexos dos carimbos em ordem cronológica', () => {
    const workflows: ApprovalWorkflowDetail[] = [
      {
        id: 2,
        status: 'REPROVADO',
        stage: 'APROVACAO',
        requester: { nome: 'Solicitante' },
        reviewer: { nome: 'Coordenação' },
        comments: '  Ajustar cotas  ',
        commentedFileUrl: 'https://cdn/retorno.pdf',
        isClient: false,
        requestedAt: '2026-12-20T10:00:00.000Z',
        reviewedAt: '2026-12-20T11:00:00.000Z',
      },
      {
        id: 1,
        status: 'APROVADO',
        stage: 'VERIFICACAO',
        requester: { nome: 'Solicitante' },
        reviewer: null,
        comments: null,
        commentedFileUrl: null,
        isClient: false,
        requestedAt: '2026-12-20T09:00:00.000Z',
        reviewedAt: null,
      },
      {
        id: 3,
        status: 'APROVADO_COM_COMENTARIOS',
        stage: 'CLIENTE',
        requester: { nome: 'Solicitante' },
        reviewer: { nome: 'Cliente' },
        comments: '   ',
        commentedFileUrl: 'https://cdn/cliente.pdf',
        isClient: true,
        requestedAt: '2026-12-20T08:00:00.000Z',
        reviewedAt: '2026-12-20T08:30:00.000Z',
      },
    ];

    const consolidated = consolidateRevisionComments(workflows);
    expect(consolidated.map((entry) => entry.id)).toEqual([3, 2]);
    expect(consolidated[0]).toMatchObject({
      reviewerName: 'Cliente',
      comments: '',
      commentedFileUrl: 'https://cdn/cliente.pdf',
      isClient: true,
    });
    expect(consolidated[1]).toMatchObject({
      reviewerName: 'Coordenação',
      comments: 'Ajustar cotas',
      status: 'REPROVADO',
    });
    expect(consolidateRevisionComments(null)).toEqual([]);
  });
});

describe('ReviewChecklist (Fase 4.2)', () => {
  it('não renderiza nada sem itens e exibe estado somente leitura', () => {
    const { container } = render(<ReviewChecklist items={[]} />);
    expect(container).toBeEmptyDOMElement();

    render(<ReviewChecklist items={checklist} />);
    expect(screen.getByText('Norma verificada')).toBeInTheDocument();
    expect(screen.getByText('Cotas conferidas')).toBeInTheDocument();
    expect(screen.getByLabelText('Concluído')).toBeInTheDocument();
    expect(screen.getByLabelText('Pendente')).toBeInTheDocument();
  });

  it('dispara onToggle ao marcar/desmarcar em modo interativo', () => {
    const onToggle = vi.fn();
    render(<ReviewChecklist items={checklist} interactive onToggle={onToggle} />);
    const pending = screen.getByRole('checkbox', { name: 'Cotas conferidas' });
    expect(pending).not.toBeChecked();
    fireEvent.click(pending);
    expect(onToggle).toHaveBeenCalledWith('Cotas conferidas', true);

    fireEvent.click(screen.getByRole('checkbox', { name: 'Norma verificada' }));
    expect(onToggle).toHaveBeenCalledWith('Norma verificada', false);
  });

  it('desabilita os checkboxes quando disabled', () => {
    render(<ReviewChecklist items={checklist} interactive disabled />);
    expect(screen.getByRole('checkbox', { name: 'Norma verificada' })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: 'Cotas conferidas' })).toBeDisabled();
  });
});

describe('SignatureStamp (Fase 4.2)', () => {
  it('não renderiza sem hash de assinatura', () => {
    const { container } = render(<SignatureStamp signatureHash={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('exibe hash resumido (completo no title), revisor, IP e timestamp', () => {
    const full = 'b'.repeat(64);
    render(
      <SignatureStamp
        signatureHash={full}
        reviewerName="Engenheiro Responsável"
        signerIp="10.20.30.40"
        reviewedAt="2026-12-20T12:00:00.000Z"
      />
    );
    expect(screen.getByTestId('signature-stamp')).toBeInTheDocument();
    expect(screen.getByText('Assinatura eletrônica do parecer')).toBeInTheDocument();
    const hashEl = screen.getByTitle(full);
    expect(hashEl).toHaveTextContent(`${'b'.repeat(10)}…${'b'.repeat(8)}`);
    expect(screen.getByText('Engenheiro Responsável')).toBeInTheDocument();
    expect(screen.getByText('10.20.30.40')).toBeInTheDocument();
    expect(screen.getByText('Timestamp')).toBeInTheDocument();
  });

  it('omite campos opcionais ausentes', () => {
    render(<SignatureStamp signatureHash={'c'.repeat(64)} />);
    expect(screen.getByTestId('signature-stamp')).toBeInTheDocument();
    expect(screen.queryByText('IP de origem')).not.toBeInTheDocument();
    expect(screen.queryByText('Revisor')).not.toBeInTheDocument();
    expect(screen.queryByText('Timestamp')).not.toBeInTheDocument();
  });
});

describe('documentService.approveRevision (Fase 4.2)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('envia checklist serializado em multipart quando presente', async () => {
    apiMock.post.mockResolvedValue({
      data: { message: 'ok', stage: 'VERIFICACAO', signatureHash: 'hash' },
    });
    const response = await documentService.approveRevision(7, 'APROVADO', undefined, null, checklist);
    expect(response).toEqual({ message: 'ok', stage: 'VERIFICACAO', signatureHash: 'hash' });

    const [url, formData, config] = apiMock.post.mock.calls[0];
    expect(url).toBe('/approvals/7/action');
    expect(config).toEqual({ headers: { 'Content-Type': 'multipart/form-data' } });
    expect((formData as FormData).get('status')).toBe('APROVADO');
    expect((formData as FormData).get('checklist')).toBe(JSON.stringify(checklist));
    expect((formData as FormData).get('comments')).toBeNull();
    expect((formData as FormData).get('commentedFile')).toBeNull();
  });

  it('omite checklist vazio e envia comentários/arquivo quando fornecidos', async () => {
    apiMock.post.mockResolvedValue({ data: { message: 'ok' } });
    const blob = new Blob(['%PDF-1.4'], { type: 'application/pdf' });
    await documentService.approveRevision(8, 'REPROVADO', 'Ajustar', blob, []);

    const formData = apiMock.post.mock.calls[0][1] as FormData;
    expect(formData.get('checklist')).toBeNull();
    expect(formData.get('comments')).toBe('Ajustar');
    expect(formData.get('commentedFile')).toBeInstanceOf(Blob);
  });
});
