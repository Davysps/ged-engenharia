import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import {
  createSseParser,
  portalService,
  type PortalDocumentDetail,
  type PortalInboxResult,
} from '../../src/features/portal/services/portal.service';
import { PortalInbox } from '../../src/features/portal/components/PortalInbox';
import { PortalDocumentPage } from '../../src/features/portal/pages/PortalDocumentPage';
import { usePortalEvents } from '../../src/features/portal/hooks/usePortalEvents';

const inboxFixture: PortalInboxResult = {
  summary: { pendingApprovals: 1, pendingGrdAcknowledgments: 1 },
  generatedAt: '2026-12-21T10:00:00.000Z',
  items: [
    {
      type: 'CLIENT_APPROVAL',
      id: 'approval-10',
      approvalId: 10,
      contractId: 1,
      contractCodigo: 'CT-001',
      contractNome: 'Contrato Alfa',
      documentId: 55,
      codigoDocumento: 'DOC-001',
      titulo: 'Planta Baixa',
      disciplina: 'Civil',
      revisionId: 77,
      versionLabel: 'R1',
      date: '2026-12-20T10:00:00.000Z',
      requestedAt: '2026-12-20T10:00:00.000Z',
      dueAt: null,
      checklist: [{ label: 'Revisão conferida', checked: false }],
      canDecide: true,
    },
    {
      type: 'GRD_ACKNOWLEDGMENT',
      id: 'grd-20',
      recipientId: 20,
      transmittalId: 30,
      codigo: 'GRD-0030',
      assunto: 'Emissão final',
      proposito: 'PARA_APROVACAO',
      contractId: 1,
      contractCodigo: 'CT-001',
      contractNome: 'Contrato Alfa',
      recipientName: 'Maria Revisora',
      acknowledgmentDueAt: '2026-12-31T12:00:00.000Z',
      tokenExpiresAt: null,
      date: '2026-12-20T11:00:00.000Z',
      documents: [{ codigoDocumento: 'DOC-001', titulo: 'Planta Baixa', versionLabel: 'R1' }],
      canAcknowledge: true,
    },
  ],
};

const documentFixture: PortalDocumentDetail = {
  id: 55,
  codigoDocumento: 'DOC-001',
  titulo: 'Planta Baixa',
  contractDiscipline: { id: 1, nome: 'Civil', codigo: 'CIV' },
  workPackage: null,
  metadata: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  contract: {
    id: 1,
    codigo: 'CT-001',
    nome: 'Contrato Alfa',
    client: { id: 1, nome: 'Cliente Alfa' },
  },
  createdBy: { nome: 'Engenheiro Interno' },
  userRole: null,
  clientRole: 'CLIENT_REVIEWER',
  revisions: [
    {
      id: 77,
      documentId: 55,
      versionLabel: 'R1',
      filePath: 'https://cdn.exemplo.com/doc-001-r1.pdf',
      fileHash: 'a'.repeat(64),
      status: 'EM_REVISAO',
      createdAt: '2026-12-20T09:00:00.000Z',
      approvalWorkflows: [
        {
          id: 10,
          status: 'PENDENTE',
          stage: 'CLIENTE',
          requester: { nome: 'Engenheiro Interno' },
          reviewer: null,
          comments: null,
          commentedFileUrl: null,
          isClient: true,
          requestedAt: '2026-12-20T10:00:00.000Z',
          reviewedAt: null,
        },
      ],
      transmittalItems: [],
    },
  ],
};

describe('Portal SSE parser e stream (Fase 4.4)', () => {
  it('faz parse incremental de blocos event/data, ignora comentários e trata chunk quebrado', () => {
    const events: { event: string; data: unknown }[] = [];
    const parser = createSseParser((event, data) => events.push({ event, data }));

    parser.feed(': heartbeat 123\n\nevent: ready\ndata: {"contractIds":[1]}\n\nevent: inbox.up');
    expect(events).toEqual([{ event: 'ready', data: { contractIds: [1] } }]);

    parser.feed('dated\r\ndata: {"type":"GRD_ACKNOWLEDGED"}\r\n\r\ndata: texto puro\n\n');
    expect(events).toEqual([
      { event: 'ready', data: { contractIds: [1] } },
      { event: 'inbox.updated', data: { type: 'GRD_ACKNOWLEDGED' } },
      { event: 'message', data: 'texto puro' },
    ]);
    expect(parser.pending()).toBe('');
  });

  it('streamEvents envia Bearer no header e consome o stream SSE via fetch', async () => {
    localStorage.setItem('@GED:token', '"token-sse-123"');
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('event: ready\ndata: {"ok":true}\n\n'));
        controller.enqueue(encoder.encode('event: inbox.updated\ndata: {"type":"X"}\n\n'));
        controller.close();
      },
    });
    const fetchMock = vi.fn().mockResolvedValue(new Response(stream, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const received: string[] = [];
    try {
      await portalService.streamEvents({
        onEvent: (event) => received.push(event),
      });
    } finally {
      vi.unstubAllGlobals();
    }

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toMatch(/\/portal\/events$/);
    expect((init as RequestInit).method).toBe('GET');
    expect(((init as RequestInit).headers as Record<string, string>).Authorization).toBe(
      'Bearer token-sse-123'
    );
    expect(received).toEqual(['ready', 'inbox.updated']);
  });

  it('streamEvents rejeita resposta HTTP de erro sem fingir conexão', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('forbidden', { status: 403 }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      await expect(portalService.streamEvents({ onEvent: () => {} })).rejects.toThrow(/HTTP 403/);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('usePortalEvents', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('marca conectado no evento ready e recarrega em eventos de atualização', async () => {
    const onUpdate = vi.fn();
    let capturedSignal: AbortSignal | undefined;
    vi.spyOn(portalService, 'streamEvents').mockImplementation((handlers) => {
      capturedSignal = handlers.signal;
      handlers.onEvent('ready', { contractIds: [1] });
      handlers.onEvent('inbox.updated', { type: 'GRD_EMITTED' });
      return new Promise<void>(() => {});
    });

    const { result, unmount } = renderHook(() => usePortalEvents(onUpdate));
    await waitFor(() => expect(result.current.connected).toBe(true));
    expect(onUpdate).toHaveBeenCalledTimes(1);

    unmount();
    expect(capturedSignal?.aborted).toBe(true);
  });
});

function renderInbox(
  inbox: PortalInboxResult,
  options: { isLoading?: boolean; onRefresh?: () => void | Promise<void> } = {}
) {
  return render(
    <MemoryRouter>
      <PortalInbox
        inbox={inbox}
        isLoading={options.isLoading ?? false}
        onRefresh={options.onRefresh ?? (() => {})}
      />
    </MemoryRouter>
  );
}

describe('PortalInbox (Fase 4.4)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('exibe pendências do cliente sem carimbos internos e com resumo', () => {
    renderInbox(inboxFixture);
    expect(screen.getByText('Caixa de entrada')).toBeInTheDocument();
    expect(screen.getByText('1 aguardando análise')).toBeInTheDocument();
    expect(screen.getByText('1 GRD(s) para ciência')).toBeInTheDocument();
    expect(screen.getAllByText(/DOC-001 — Planta Baixa/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/GRD-0030 — Emissão final/)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('VERIFICACAO');
    expect(document.body.textContent).not.toContain('APROVACAO');
    expect(screen.getByRole('link', { name: /DOC-001/ })).toHaveAttribute(
      'href',
      '/portal/documentos/55'
    );
  });

  it('modo somente leitura (CLIENT_VIEWER) esconde ações de decisão e ciência', () => {
    const viewerInbox: PortalInboxResult = {
      ...inboxFixture,
      items: inboxFixture.items.map((item) =>
        item.type === 'CLIENT_APPROVAL'
          ? { ...item, canDecide: false }
          : { ...item, canAcknowledge: false }
      ),
    };
    renderInbox(viewerInbox);
    expect(screen.getAllByText('Somente leitura')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /Registrar parecer/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Confirmar recebimento/ })).not.toBeInTheDocument();
  });

  it('valida comentário obrigatório em reprovação e envia decisão com checklist e arquivo', async () => {
    const decideSpy = vi
      .spyOn(portalService, 'decideApproval')
      .mockResolvedValue({ message: 'Parecer registrado com sucesso.', signatureHash: 'abc' });
    const onRefresh = vi.fn();

    renderInbox(inboxFixture, { onRefresh });

    fireEvent.click(screen.getByRole('button', { name: /Registrar parecer/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Reprovar' }));
    fireEvent.click(screen.getByRole('button', { name: /Enviar parecer/ }));

    expect(
      await screen.findByText('Informe os comentários/justificativa para este parecer.')
    ).toBeInTheDocument();
    expect(decideSpy).not.toHaveBeenCalled();

    fireEvent.change(screen.getByPlaceholderText(/Comentários ou justificativa/), {
      target: { value: 'Revisar cotas do pavimento' },
    });
    fireEvent.click(screen.getByLabelText('Revisão conferida'));
    const file = new File(['pdf'], 'comentado.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText('Anexar PDF comentado'), {
      target: { files: [file] },
    });
    fireEvent.click(screen.getByRole('button', { name: /Enviar parecer/ }));

    await waitFor(() => expect(decideSpy).toHaveBeenCalledTimes(1));
    expect(decideSpy).toHaveBeenCalledWith(
      10,
      'REPROVADO',
      'Revisar cotas do pavimento',
      file,
      [{ label: 'Revisão conferida', checked: true }]
    );
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Parecer registrado com sucesso.')).toBeInTheDocument();
  });

  it('registra erro da API ao decidir sem perder a interface', async () => {
    vi.spyOn(portalService, 'decideApproval').mockRejectedValue(new Error('Falha simulada'));
    renderInbox(inboxFixture);
    fireEvent.click(screen.getByRole('button', { name: /Registrar parecer/ }));
    fireEvent.click(screen.getByRole('button', { name: /Enviar parecer/ }));
    expect(await screen.findByText(/Falha simulada|Não foi possível/)).toBeInTheDocument();
  });

  it('confirma ciência de GRD com nome e observação e recarrega a caixa de entrada', async () => {
    const ackSpy = vi.spyOn(portalService, 'acknowledgeGrd').mockResolvedValue({
      message: 'Recebimento confirmado com sucesso.',
      recipient: {
        id: 20,
        nome: 'Maria Revisora',
        email: 'maria@exemplo.com',
        status: 'CONFIRMADO',
        acknowledgedAt: '2026-12-21T10:00:00.000Z',
        acknowledgmentName: 'Maria Revisora',
        acknowledgmentNote: 'Recebido',
      },
      transmittal: { codigo: 'GRD-0030', assunto: 'Emissão final' },
    });
    const onRefresh = vi.fn();

    renderInbox(inboxFixture, { onRefresh });
    fireEvent.click(screen.getByRole('button', { name: /Confirmar recebimento/ }));
    fireEvent.change(screen.getByDisplayValue('Maria Revisora'), {
      target: { value: 'Maria Revisora Silva' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: /Observação/ }), {
      target: { value: 'Recebido em mãos' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));

    await waitFor(() => expect(ackSpy).toHaveBeenCalledTimes(1));
    expect(ackSpy).toHaveBeenCalledWith(20, {
      nome: 'Maria Revisora Silva',
      note: 'Recebido em mãos',
    });
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Recebimento confirmado com sucesso.')).toBeInTheDocument();
  });

  it('exibe estado vazio e erro de ciência de GRD', async () => {
    const empty: PortalInboxResult = {
      items: [],
      summary: { pendingApprovals: 0, pendingGrdAcknowledgments: 0 },
      generatedAt: '2026-12-21T10:00:00.000Z',
    };
    const { unmount } = renderInbox(empty);
    expect(screen.getByText('Nenhuma pendência no momento.')).toBeInTheDocument();
    unmount();

    vi.spyOn(portalService, 'acknowledgeGrd').mockRejectedValue(new Error('GRD já confirmada'));
    renderInbox(inboxFixture);
    fireEvent.click(screen.getByRole('button', { name: /Confirmar recebimento/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    expect(await screen.findByText('GRD já confirmada')).toBeInTheDocument();
  });
});

describe('PortalDocumentPage (Fase 4.4)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('renderiza revisão e pareceres do cliente sem carimbos internos', async () => {
    vi.spyOn(portalService, 'getDocument').mockResolvedValue(documentFixture);
    render(
      <MemoryRouter initialEntries={['/portal/documentos/55']}>
        <Routes>
          <Route path="/portal/documentos/:documentId" element={<PortalDocumentPage />} />
        </Routes>
      </MemoryRouter>
    );

    expect(await screen.findByText(/DOC-001 — Planta Baixa/)).toBeInTheDocument();
    expect(screen.getByText(/CT-001 · Contrato Alfa/)).toBeInTheDocument();
    expect(screen.getByText('Revisão R1')).toBeInTheDocument();
    expect(screen.getByText('Análise do cliente')).toBeInTheDocument();
    expect(screen.getAllByText('Aguardando análise').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('link', { name: /Baixar arquivo/ })).toHaveAttribute(
      'href',
      'https://cdn.exemplo.com/doc-001-r1.pdf'
    );
    expect(document.body.textContent).not.toContain('VERIFICACAO');
    expect(document.body.textContent).not.toContain('APROVACAO');
    expect(vi.mocked(portalService.getDocument)).toHaveBeenCalledWith(55);
  });

  it('mostra parecer concluído com comentários e arquivo comentado', async () => {
    const decided: PortalDocumentDetail = {
      ...documentFixture,
      revisions: [
        {
          ...documentFixture.revisions[0]!,
          approvalWorkflows: [
            {
              ...documentFixture.revisions[0]!.approvalWorkflows[0]!,
              status: 'REPROVADO',
              reviewer: { nome: 'Maria Revisora' },
              comments: 'Ajustar cotas',
              commentedFileUrl: 'https://cdn.exemplo.com/comentado.pdf',
              reviewedAt: '2026-12-21T09:00:00.000Z',
              isClient: true,
            },
          ],
        },
      ],
    };
    vi.spyOn(portalService, 'getDocument').mockResolvedValue(decided);
    render(
      <MemoryRouter initialEntries={['/portal/documentos/55']}>
        <Routes>
          <Route path="/portal/documentos/:documentId" element={<PortalDocumentPage />} />
        </Routes>
      </MemoryRouter>
    );

    expect(await screen.findByText('Reprovado')).toBeInTheDocument();
    expect(screen.getByText('Maria Revisora')).toBeInTheDocument();
    expect(screen.getByText('Ajustar cotas')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Baixar PDF comentado/ })).toHaveAttribute(
      'href',
      'https://cdn.exemplo.com/comentado.pdf'
    );
  });

  it('mostra erro quando documento não está disponível no portal', async () => {
    vi.spyOn(portalService, 'getDocument').mockRejectedValue(
      new Error('Documento não encontrado ou não disponível para análise no portal.')
    );
    render(
      <MemoryRouter initialEntries={['/portal/documentos/55']}>
        <Routes>
          <Route path="/portal/documentos/:documentId" element={<PortalDocumentPage />} />
        </Routes>
      </MemoryRouter>
    );
    expect(
      await screen.findByText(/Documento não encontrado ou não disponível/)
    ).toBeInTheDocument();
  });
});
