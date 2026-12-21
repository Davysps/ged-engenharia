import { describe, expect, it, vi, beforeEach } from 'vitest';
import { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { EmitirGrdModal } from '../../src/features/transmittals/components/EmitirGrdModal';
import { RecipientEditor } from '../../src/features/transmittals/components/RecipientEditor';
import { AcknowledgmentLinksPanel } from '../../src/features/transmittals/components/AcknowledgmentLinksPanel';
import { GrdDetailPanel } from '../../src/features/transmittals/components/GrdDetailPanel';
import { AcknowledgmentPage } from '../../src/features/transmittals/pages/AcknowledgmentPage';
import {
  buildRecipientsPayload,
  buildSupersededRevisionsPayload,
  distributionActionLabel,
  formatGrdDateTime,
  getSupersedableTransmittals,
  parseLocalDateTimeToIso,
  recipientStatusLabel,
  shortSnapshotHash,
  summarizeRecipients,
} from '../../src/features/transmittals/lib/grd';
import type {
  PublicAcknowledgmentPreview,
  Transmittal,
  TransmittalRecipient,
} from '../../src/features/transmittals/services/transmittal.service';
import type { DocumentListItem } from '../../src/features/documents/types/document.types';

const apiMock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));

vi.mock('../../src/lib/axios', () => ({ api: apiMock }));

const fullHash = 'a'.repeat(64);

const previewFixture: PublicAcknowledgmentPreview = {
  recipient: {
    nome: 'Eng. João',
    email: 'joao@exemplo.com',
    organizacao: 'Consórcio Construtor',
    tipo: 'EXTERNO',
    status: 'PENDENTE',
    tokenExpiresAt: '2027-01-15T12:00:00.000Z',
    viewedAt: '2026-12-20T12:00:00.000Z',
    acknowledgedAt: null,
    acknowledgmentName: null,
    acknowledgmentNote: null,
  },
  transmittal: {
    codigo: 'TR-0002',
    assunto: 'Reemissão Lote 1',
    mensagem: 'Segue lote atualizado.',
    proposito: 'PARA_APROVACAO',
    status: 'CONCLUIDO',
    snapshotHash: fullHash,
    acknowledgmentDueAt: '2027-01-15T12:00:00.000Z',
    createdAt: '2026-12-20T10:00:00.000Z',
    contract: { nome: 'Contrato A', codigo: 'CT-A' },
    supersedes: { codigo: 'TR-0001', assunto: 'Original' },
    items: [
      {
        id: 1,
        revisionId: 101,
        supersededRevisionId: 100,
        codigoDocumento: 'DOC-001',
        titulo: 'Planta de Fundações',
        disciplina: 'Civil',
        versionLabel: 'R1',
        fileHash: 'b'.repeat(64),
        format: 'A2',
        informationState: 'PUBLISHED',
        suitabilityCode: 'S3',
        originalFileName: 'fundacoes.pdf',
        pageCount: 3,
        snapshotAt: '2026-12-20T10:00:00.000Z',
      },
    ],
  },
};

const detailFixture: Transmittal = {
  id: 9,
  codigo: 'TR-0002',
  assunto: 'Reemissão Lote 1',
  mensagem: null,
  destinatario: 'Eng. João',
  proposito: 'PARA_APROVACAO',
  status: 'CONCLUIDO',
  zipUrl: 'https://cdn/grd.zip',
  pdfCapaUrl: 'https://cdn/capa.pdf',
  snapshotHash: fullHash,
  acknowledgmentDueAt: '2027-01-15T12:00:00.000Z',
  supersedesTransmittalId: 5,
  createdAt: '2026-12-20T10:00:00.000Z',
  createdBy: { id: 1, nome: 'Gestor' },
  destinatarios: [
    {
      id: 11,
      nome: 'Eng. João',
      email: 'joao@exemplo.com',
      organizacao: 'Consórcio',
      tipo: 'EXTERNO',
      status: 'CONFIRMADO',
      tokenExpiresAt: '2027-01-15T12:00:00.000Z',
      viewedAt: '2026-12-20T12:00:00.000Z',
      acknowledgedAt: '2026-12-20T13:00:00.000Z',
      acknowledgmentName: 'João da Silva',
      acknowledgmentNote: 'Recebido e conferido.',
      createdAt: '2026-12-20T10:00:00.000Z',
      updatedAt: '2026-12-20T13:00:00.000Z',
    },
    {
      id: 12,
      nome: 'Coordenação Interna',
      email: 'coord@empresa.com',
      organizacao: 'Bramen Tech',
      tipo: 'INTERNO',
      status: 'PENDENTE',
      tokenExpiresAt: '2027-01-15T12:00:00.000Z',
      viewedAt: null,
      acknowledgedAt: null,
      acknowledgmentName: null,
      acknowledgmentNote: null,
      createdAt: '2026-12-20T10:00:00.000Z',
      updatedAt: '2026-12-20T10:00:00.000Z',
    },
  ],
  items: [
    {
      id: 1,
      revisionId: 101,
      supersededRevisionId: 100,
      codigoDocumento: 'DOC-001',
      titulo: 'Planta de Fundações',
      disciplina: 'Civil',
      versionLabel: 'R1',
      fileHash: 'b'.repeat(64),
      format: 'A2',
      informationState: 'PUBLISHED',
      suitabilityCode: 'S3',
      originalFileName: 'fundacoes.pdf',
      pageCount: 3,
      snapshotAt: '2026-12-20T10:00:00.000Z',
      supersededRevision: { id: 100, versionLabel: 'R0' },
    },
  ],
  supersedesTransmittal: { id: 5, codigo: 'TR-0001', assunto: 'Original' },
  supersededByTransmittals: [],
  distributionLogs: [
    {
      id: 1,
      action: 'CREATED',
      details: null,
      ipAddress: '127.0.0.1',
      recipientId: null,
      userId: 1,
      createdAt: '2026-12-20T10:00:00.000Z',
      user: { id: 1, nome: 'Gestor' },
    },
    {
      id: 2,
      action: 'ACKNOWLEDGED',
      details: null,
      ipAddress: '10.0.0.1',
      recipientId: 11,
      userId: null,
      createdAt: '2026-12-20T13:00:00.000Z',
      recipient: { id: 11, nome: 'Eng. João', email: 'joao@exemplo.com', status: 'CONFIRMADO' },
    },
  ],
};

const documentsFixture: DocumentListItem[] = [
  {
    id: 1,
    codigoDocumento: 'DOC-001',
    titulo: 'Planta de Fundações',
    contractDiscipline: null,
    workPackage: null,
    revisions: [
      {
        id: 101,
        versionLabel: 'R1',
        filePath: 'contratos/a.pdf',
        createdAt: '2026-12-20T10:00:00.000Z',
        status: 'APROVADO',
      },
    ],
  },
  {
    id: 2,
    codigoDocumento: 'DOC-002',
    titulo: 'Diagrama Unifilar',
    contractDiscipline: null,
    workPackage: null,
    revisions: [
      {
        id: 202,
        versionLabel: 'R0',
        filePath: 'contratos/b.pdf',
        createdAt: '2026-12-20T10:00:00.000Z',
        status: 'APROVADO',
      },
    ],
  },
];

const recipientBase: TransmittalRecipient = {
  id: 1,
  nome: 'A',
  email: null,
  organizacao: null,
  tipo: 'EXTERNO',
  status: 'PENDENTE',
  tokenExpiresAt: null,
  viewedAt: null,
  acknowledgedAt: null,
  acknowledgmentName: null,
  acknowledgmentNote: null,
  createdAt: '2026-12-20T10:00:00.000Z',
  updatedAt: '2026-12-20T10:00:00.000Z',
};

describe('helpers GRD 2.0 (Fase 4.3)', () => {
  it('normaliza destinatários, ignora linhas vazias e valida nome/e-mail', () => {
    expect(buildRecipientsPayload([])).toEqual({ recipients: [], error: null });
    expect(
      buildRecipientsPayload([{ nome: '  ', email: '', organizacao: '', tipo: 'EXTERNO' }])
    ).toEqual({ recipients: [], error: null });

    const ok = buildRecipientsPayload([
      {
        nome: ' Eng. João ',
        email: ' joao@exemplo.com ',
        organizacao: ' Consórcio ',
        tipo: 'EXTERNO',
      },
      { nome: '', email: '', organizacao: '', tipo: 'INTERNO' },
    ]);
    expect(ok).toEqual({
      recipients: [
        {
          nome: 'Eng. João',
          email: 'joao@exemplo.com',
          organizacao: 'Consórcio',
          tipo: 'EXTERNO',
        },
      ],
      error: null,
    });

    expect(
      buildRecipientsPayload([{ nome: '', email: 'x@y.com', organizacao: '', tipo: 'EXTERNO' }]).error
    ).toContain('linha 1');
    expect(
      buildRecipientsPayload([{ nome: 'João', email: 'invalido', organizacao: '', tipo: 'EXTERNO' }]).error
    ).toContain('E-mail inválido');
  });

  it('monta substituídos filtrando pares inválidos/auto-substituição', () => {
    expect(
      buildSupersededRevisionsPayload({
        101: '100',
        202: '',
        303: '303',
        404: null,
      })
    ).toEqual([{ revisionId: 101, supersededRevisionId: 100 }]);
  });

  it('converte datetime-local e formata datas/hashes/labels', () => {
    expect(parseLocalDateTimeToIso('')).toBeNull();
    expect(parseLocalDateTimeToIso('   ')).toBeNull();
    expect(parseLocalDateTimeToIso('data-invalida')).toBeNull();
    expect(parseLocalDateTimeToIso('2027-01-15T10:00')).toMatch(/^2027-01-15T/);

    expect(formatGrdDateTime(null)).toBe('—');
    expect(formatGrdDateTime('data-invalida')).toBe('data-invalida');
    expect(formatGrdDateTime('2026-12-20T12:00:00.000Z')).not.toBe('—');

    expect(shortSnapshotHash(null)).toBe('—');
    expect(shortSnapshotHash('abc')).toBe('abc');
    expect(shortSnapshotHash(fullHash)).toBe(`${'a'.repeat(10)}…${'a'.repeat(6)}`);

    expect(recipientStatusLabel('CONFIRMADO')).toBe('Confirmado');
    expect(distributionActionLabel('ACKNOWLEDGED')).toBe('Recebimento confirmado');
    expect(distributionActionLabel('CUSTOM')).toBe('CUSTOM');
  });

  it('resume destinatários e identifica GRDs substituíveis', () => {
    const recipients: TransmittalRecipient[] = [
      { ...recipientBase, id: 1, status: 'CONFIRMADO' },
      { ...recipientBase, id: 2, status: 'PENDENTE' },
      { ...recipientBase, id: 3, status: 'EXPIRADO' },
      { ...recipientBase, id: 4, status: 'REVOGADO' },
    ];
    expect(summarizeRecipients(recipients)).toEqual({
      total: 4,
      confirmado: 1,
      pendente: 1,
      expirado: 1,
      revogado: 1,
    });
    expect(summarizeRecipients(null).total).toBe(0);

    const list: Transmittal[] = [
      { ...detailFixture, id: 1, supersededByTransmittals: [] },
      { ...detailFixture, id: 2, supersededByTransmittals: [{ id: 3, codigo: 'TR-0003', assunto: 'X' }] },
    ];
    expect(getSupersedableTransmittals(list).map((t) => t.id)).toEqual([1]);
  });
});

describe('RecipientEditor e AcknowledgmentLinksPanel (Fase 4.3)', () => {
  it('adiciona, edita e remove destinatários', () => {
    function Harness() {
      const [rows, setRows] = useState<Array<{ nome: string; email: string; organizacao: string; tipo: 'INTERNO' | 'EXTERNO' }>>([]);
      return <RecipientEditor value={rows} onChange={setRows} />;
    }
    render(<Harness />);
    expect(screen.getByText(/Nenhum destinatário informado/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Adicionar destinatário/ }));
    fireEvent.change(screen.getByLabelText('Nome do destinatário 1'), { target: { value: 'Eng. João' } });
    fireEvent.change(screen.getByLabelText('E-mail do destinatário 1'), { target: { value: 'joao@exemplo.com' } });
    fireEvent.change(screen.getByLabelText('Organização do destinatário 1'), { target: { value: 'Consórcio' } });
    fireEvent.change(screen.getByLabelText('Tipo do destinatário 1'), { target: { value: 'INTERNO' } });

    expect(screen.getByLabelText('Nome do destinatário 1')).toHaveValue('Eng. João');
    expect(screen.getByLabelText('Tipo do destinatário 1')).toHaveValue('INTERNO');

    fireEvent.click(screen.getByRole('button', { name: 'Remover destinatário 1' }));
    expect(screen.queryByLabelText('Nome do destinatário 1')).not.toBeInTheDocument();
  });

  it('exibe links de acknowledgment com copiar e retorna vazio sem links', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });

    const { container } = render(<AcknowledgmentLinksPanel links={[]} />);
    expect(container).toBeEmptyDOMElement();

    render(
      <AcknowledgmentLinksPanel
        links={[
          {
            recipientId: 1,
            nome: 'Eng. João',
            email: 'joao@exemplo.com',
            url: 'https://app/grd/confirmar/abc',
          },
        ]}
      />
    );
    expect(screen.getByTestId('acknowledgment-links')).toBeInTheDocument();
    expect(screen.getByLabelText('Link de acknowledgment de Eng. João')).toHaveValue(
      'https://app/grd/confirmar/abc'
    );
    fireEvent.click(screen.getByRole('button', { name: /Copiar/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('https://app/grd/confirmar/abc'));
    expect(await screen.findByText('Copiado')).toBeInTheDocument();
  });
});

describe('GrdDetailPanel (Fase 4.3)', () => {
  it('exibe snapshot, destinatários com confirmação e log de distribuição', () => {
    render(<GrdDetailPanel detail={detailFixture} />);
    expect(screen.getByTestId('grd-detail-panel')).toBeInTheDocument();
    expect(screen.getByText(/Itens do snapshot \(1\)/)).toBeInTheDocument();
    expect(screen.getByText('DOC-001')).toBeInTheDocument();
    expect(screen.getByText('R0')).toBeInTheDocument();
    expect(screen.getByText(/1\/2 confirmados/)).toBeInTheDocument();
    expect(screen.getByText('Confirmado')).toBeInTheDocument();
    expect(screen.getByText('Pendente')).toBeInTheDocument();
    expect(screen.getByText(/João da Silva/)).toBeInTheDocument();
    expect(screen.getByText(/Recebido e conferido/)).toBeInTheDocument();
    expect(screen.getByText('GRD emitida')).toBeInTheDocument();
    expect(screen.getByText('Recebimento confirmado')).toBeInTheDocument();
    expect(screen.getByText(/Substitui TR-0001/)).toBeInTheDocument();
  });

  it('exibe estados vazios quando não há itens/destinatários/logs', () => {
    render(
      <GrdDetailPanel
        detail={{ ...detailFixture, items: [], destinatarios: [], distributionLogs: [], supersedesTransmittal: null }}
      />
    );
    expect(screen.getByText('Sem itens registrados.')).toBeInTheDocument();
    expect(screen.getByText('Nenhum destinatário registrado.')).toBeInTheDocument();
    expect(screen.getByText('Sem eventos registrados.')).toBeInTheDocument();
  });
});

describe('EmitirGrdModal — GRD 2.0 (Fase 4.3)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMock.get.mockImplementation((url: string) => {
      if (url.endsWith('/approved-revisions')) {
        return Promise.resolve({
          data: [
            {
              id: 101,
              codigoDocumento: 'DOC-001',
              titulo: 'Planta de Fundações',
              versionLabel: 'R1',
              disciplina: 'Civil',
              status: 'APROVADO',
              previousRevisions: [{ id: 100, versionLabel: 'R0', status: 'APROVADO' }],
            },
            {
              id: 202,
              codigoDocumento: 'DOC-002',
              titulo: 'Diagrama Unifilar',
              versionLabel: 'R0',
              disciplina: 'Elétrica',
              status: 'APROVADO',
              previousRevisions: [],
            },
          ],
        });
      }
      if (url.endsWith('/transmittals')) {
        return Promise.resolve({
          data: [
            {
              ...detailFixture,
              id: 5,
              codigo: 'TR-0001',
              supersededByTransmittals: [],
            },
            {
              ...detailFixture,
              id: 6,
              codigo: 'TR-0002',
              supersededByTransmittals: [{ id: 5, codigo: 'TR-0003', assunto: 'Já substituída' }],
            },
          ],
        });
      }
      return Promise.resolve({ data: [] });
    });
    apiMock.post.mockResolvedValue({
      data: {
        message: 'GRD registada com sucesso e enviada para processamento.',
        transmittal: {
          ...detailFixture,
          id: 9,
          codigo: 'TR-0003',
          status: 'EM_PROCESSAMENTO',
          destinatarios: [],
        },
        acknowledgmentLinks: [
          {
            recipientId: 21,
            nome: 'Eng. João',
            email: 'joao@exemplo.com',
            url: 'https://app.bramen/grd/confirmar/token-abc',
          },
        ],
      },
    });
  });

  it('emite GRD com múltiplos destinatários, substituídos, prazo e GRD substituída', async () => {
    const onSuccess = vi.fn();
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});

    render(
      <EmitirGrdModal
        isOpen
        onClose={vi.fn()}
        contractId={7}
        documents={documentsFixture}
        sessionKey={1}
        onSuccess={onSuccess}
      />
    );

    expect(await screen.findByText('DOC-001')).toBeInTheDocument();
    expect(screen.getByLabelText('Selecionar DOC-001')).toBeChecked();
    expect(screen.getByLabelText('Selecionar DOC-002')).toBeChecked();

    fireEvent.change(screen.getByPlaceholderText('Ex: Envio do Lote 3 de Estruturas'), {
      target: { value: 'Reemissão Lote 1' },
    });

    // Dois destinatários (externo com e-mail + interno).
    fireEvent.click(screen.getByRole('button', { name: /Adicionar destinatário/ }));
    fireEvent.click(screen.getByRole('button', { name: /Adicionar destinatário/ }));
    fireEvent.change(screen.getByLabelText('Nome do destinatário 1'), { target: { value: 'Eng. João' } });
    fireEvent.change(screen.getByLabelText('E-mail do destinatário 1'), {
      target: { value: 'joao@exemplo.com' },
    });
    fireEvent.change(screen.getByLabelText('Organização do destinatário 1'), {
      target: { value: 'Consórcio Construtor' },
    });
    fireEvent.change(screen.getByLabelText('Nome do destinatário 2'), {
      target: { value: 'Coordenação Interna' },
    });
    fireEvent.change(screen.getByLabelText('Tipo do destinatário 2'), { target: { value: 'INTERNO' } });

    // Substituição item-level e GRD substituída (apenas GRD não substituída aparece).
    fireEvent.change(screen.getByLabelText('Substitui revisão:'), { target: { value: '100' } });
    const supersedesSelect = screen.getByLabelText('Substitui a GRD');
    expect(screen.queryByRole('option', { name: /TR-0002/ })).not.toBeInTheDocument();
    fireEvent.change(supersedesSelect, { target: { value: '5' } });

    fireEvent.change(screen.getByLabelText('Motivo da Emissão *'), {
      target: { value: 'PARA_APROVACAO' },
    });
    fireEvent.change(screen.getByLabelText('Prazo de acknowledgment'), {
      target: { value: '2027-01-15T10:00' },
    });

    fireEvent.click(screen.getByRole('button', { name: /Registrar Intenção de GRD/ }));

    expect(await screen.findByText(/GRD TR-0003 emitida com sucesso!/)).toBeInTheDocument();
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(alertSpy).not.toHaveBeenCalled();

    expect(apiMock.post).toHaveBeenCalledWith(
      '/contracts/7/transmittals',
      expect.objectContaining({
        assunto: 'Reemissão Lote 1',
        proposito: 'PARA_APROVACAO',
        revisionIds: [101, 202],
        destinatarios: [
          {
            nome: 'Eng. João',
            email: 'joao@exemplo.com',
            organizacao: 'Consórcio Construtor',
            tipo: 'EXTERNO',
          },
          {
            nome: 'Coordenação Interna',
            email: null,
            organizacao: null,
            tipo: 'INTERNO',
          },
        ],
        supersededRevisions: [{ revisionId: 101, supersededRevisionId: 100 }],
        supersedesTransmittalId: 5,
        acknowledgmentDueAt: expect.any(String),
      })
    );
    expect(screen.getByLabelText('Link de acknowledgment de Eng. João')).toHaveValue(
      'https://app.bramen/grd/confirmar/token-abc'
    );
    alertSpy.mockRestore();
  });

  it('bloqueia envio com destinatário parcialmente preenchido e exibe erro da API', async () => {
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
    render(
      <EmitirGrdModal
        isOpen
        onClose={vi.fn()}
        contractId={7}
        documents={documentsFixture}
        sessionKey={2}
        onSuccess={vi.fn()}
      />
    );
    await screen.findByText('DOC-001');
    fireEvent.change(screen.getByPlaceholderText('Ex: Envio do Lote 3 de Estruturas'), {
      target: { value: 'Lote' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Adicionar destinatário/ }));
    fireEvent.change(screen.getByLabelText('E-mail do destinatário 1'), {
      target: { value: 'joao@exemplo.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Registrar Intenção de GRD/ }));
    expect(alertSpy).toHaveBeenCalledWith(expect.stringContaining('Informe o nome do destinatário'));
    expect(apiMock.post).not.toHaveBeenCalled();

    // Corrige o destinatário e simula erro de gatekeeper da API.
    fireEvent.change(screen.getByLabelText('Nome do destinatário 1'), { target: { value: 'João' } });
    apiMock.post.mockRejectedValueOnce({
      isAxiosError: true,
      response: { data: { error: 'GATEKEEPER GRD: bloqueado' } },
    });
    fireEvent.click(screen.getByRole('button', { name: /Registrar Intenção de GRD/ }));
    await waitFor(() => expect(apiMock.post).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(alertSpy).toHaveBeenCalledWith('GATEKEEPER GRD: bloqueado'));
    expect(screen.queryByText(/emitida com sucesso/)).not.toBeInTheDocument();
    alertSpy.mockRestore();
  });
});

describe('AcknowledgmentPage pública (Fase 4.3)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const renderPage = () =>
    render(
      <MemoryRouter initialEntries={['/grd/confirmar/token-publico']}>
        <Routes>
          <Route path="/grd/confirmar/:token" element={<AcknowledgmentPage />} />
        </Routes>
      </MemoryRouter>
    );

  it('carrega preview, exibe snapshot e confirma recebimento', async () => {
    apiMock.get.mockResolvedValue({ data: previewFixture });
    apiMock.post.mockResolvedValue({
      data: {
        message: 'Recebimento confirmado com sucesso.',
        recipient: {
          ...recipientBase,
          id: 11,
          nome: 'Eng. João',
          email: 'joao@exemplo.com',
          status: 'CONFIRMADO',
          acknowledgedAt: '2026-12-20T13:00:00.000Z',
          acknowledgmentName: 'João da Silva',
          acknowledgmentNote: 'Recebido e conferido.',
        },
        transmittal: { codigo: 'TR-0002', assunto: 'Reemissão Lote 1' },
      },
    });

    renderPage();
    expect(await screen.findByText('Planta de Fundações')).toBeInTheDocument();
    expect(screen.getByText('TR-0002 · Contrato A (CT-A)')).toBeInTheDocument();
    expect(screen.getByText(/Esta GRD substitui TR-0001/)).toBeInTheDocument();

    const nameInput = screen.getByLabelText('Seu nome *');
    expect(nameInput).toHaveValue('Eng. João');
    fireEvent.change(screen.getByLabelText('Observação (opcional)'), {
      target: { value: 'Recebido e conferido.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Confirmar recebimento/ }));

    expect(await screen.findByTestId('acknowledgment-confirmed')).toBeInTheDocument();
    expect(apiMock.post).toHaveBeenCalledWith('/public/transmittals/ack/token-publico', {
      nome: 'Eng. João',
      note: 'Recebido e conferido.',
    });
    expect(screen.getByText(/Confirmado por/)).toHaveTextContent('João da Silva');
    expect(screen.getByText(/Recebido e conferido/)).toBeInTheDocument();
  });

  it('mostra estado já confirmado sem formulário e valida nome curto', async () => {
    apiMock.get.mockResolvedValue({
      data: {
        ...previewFixture,
        recipient: {
          ...previewFixture.recipient,
          status: 'CONFIRMADO',
          acknowledgedAt: '2026-12-20T13:00:00.000Z',
          acknowledgmentName: 'João da Silva',
        },
      },
    });
    const { unmount } = renderPage();
    expect(await screen.findByTestId('acknowledgment-confirmed')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Confirmar recebimento/ })).not.toBeInTheDocument();
    unmount();

    apiMock.get.mockResolvedValue({ data: previewFixture });
    renderPage();
    await screen.findByText('Planta de Fundações');
    fireEvent.change(screen.getByLabelText('Seu nome *'), { target: { value: 'X' } });
    fireEvent.click(screen.getByRole('button', { name: /Confirmar recebimento/ }));
    expect(screen.getByText(/Informe seu nome completo/)).toBeInTheDocument();
    expect(apiMock.post).not.toHaveBeenCalled();
  });

  it('exibe erro para link inválido/expirado', async () => {
    apiMock.get.mockRejectedValue(new Error('Link de acknowledgment expirado.'));
    renderPage();
    expect(await screen.findByText('Link indisponível')).toBeInTheDocument();
    expect(screen.getByText('Link de acknowledgment expirado.')).toBeInTheDocument();
  });
});
