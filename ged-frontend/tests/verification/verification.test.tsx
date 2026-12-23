import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { VerificationPage } from '../../src/features/verification/pages/VerificationPage';
import { VerificationQrPanel } from '../../src/features/documents/components/VerificationQrPanel';
import { InstallAppButton } from '../../src/components/pwa/InstallAppButton';

const apiMock = vi.hoisted(() => ({
  get: vi.fn(),
  put: vi.fn(),
}));

const qrMock = vi.hoisted(() => ({
  toDataURL: vi.fn(),
}));

vi.mock('../../src/lib/axios', () => ({ api: apiMock }));
vi.mock('qrcode', () => ({ default: { toDataURL: qrMock.toDataURL } }));

const publicVerification = {
  valid: true as const,
  verifiedAt: '2026-12-22T12:00:00.000Z',
  issuedAt: '2026-12-22T11:00:00.000Z',
  expiresAt: null,
  isCurrent: true,
  document: {
    codigoDocumento: 'DOC-001',
    titulo: 'Diagrama Unifilar',
    disciplina: 'Elétrica',
  },
  revision: {
    versionLabel: 'R1',
    status: 'APROVADO',
    informationState: 'PUBLISHED',
    suitabilityCode: 'S2',
    createdAt: '2026-12-20T10:00:00.000Z',
  },
  contract: { codigo: 'CTR-001', nome: 'Contrato Alfa' },
  organization: {
    organizationName: 'Alfa Engenharia',
    slug: 'alfa',
    logoUrl: 'https://cdn.exemplo.com/alfa.png',
    primaryColor: '#123456',
    secondaryColor: '#654321',
    portalTitle: 'Portal Alfa',
    footerText: 'Rodapé Alfa',
    supportEmail: 'suporte@alfa.com.br',
  },
};

function renderVerificationPage(initialPath = '/verificar/token-abc') {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <Routes>
        <Route path="/verificar/:token" element={<VerificationPage />} />
      </Routes>
    </MemoryRouter>
  );
}

describe('VerificationPage (Fase 6.2)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMock.get.mockResolvedValue({ data: publicVerification });
  });

  it('exibe revisão vigente e aprovada com dados públicos e branding', async () => {
    renderVerificationPage();
    expect(await screen.findByText('Revisão vigente e aprovada')).toBeInTheDocument();
    expect(apiMock.get).toHaveBeenCalledWith('/public/verify/token-abc');
    expect(screen.getByText('DOC-001')).toBeInTheDocument();
    expect(screen.getByText('Diagrama Unifilar')).toBeInTheDocument();
    expect(screen.getByText('Elétrica')).toBeInTheDocument();
    expect(screen.getByText('CTR-001 — Contrato Alfa')).toBeInTheDocument();
    expect(screen.getByText('R1')).toBeInTheDocument();
    expect(screen.getByText('Aprovado')).toBeInTheDocument();
    expect(screen.getByText('PUBLISHED')).toBeInTheDocument();
    expect(screen.getByText('S2')).toBeInTheDocument();
    expect(screen.getByText('Portal Alfa')).toBeInTheDocument();
    expect(screen.getByText('Alfa Engenharia')).toBeInTheDocument();
    expect(screen.getByText('Rodapé Alfa')).toBeInTheDocument();
    expect(screen.getByText('Suporte: suporte@alfa.com.br')).toBeInTheDocument();
    const logo = screen.getByAltText('Logo Alfa Engenharia');
    expect(logo).toHaveAttribute('src', 'https://cdn.exemplo.com/alfa.png');
  });

  it('exibe estados superada e não aprovada', async () => {
    apiMock.get.mockResolvedValueOnce({
      data: { ...publicVerification, isCurrent: false },
    });
    const { unmount } = renderVerificationPage();
    expect(await screen.findByText('Revisão superada')).toBeInTheDocument();
    unmount();

    apiMock.get.mockResolvedValueOnce({
      data: {
        ...publicVerification,
        revision: { ...publicVerification.revision, status: 'EM_REVISAO' },
      },
    });
    renderVerificationPage();
    expect(await screen.findByText('Revisão vigente não aprovada')).toBeInTheDocument();
    expect(screen.getByText('Em revisão')).toBeInTheDocument();
  });

  it('exibe estado inválido e mensagem específica para token expirado', async () => {
    apiMock.get.mockRejectedValueOnce(new Error('Token de verificação inválido.'));
    const { unmount } = renderVerificationPage();
    expect(await screen.findByText('Verificação inválida')).toBeInTheDocument();
    expect(screen.getByText('Token de verificação inválido.')).toBeInTheDocument();
    unmount();

    const expiredError = Object.assign(new Error('Token de verificação expirado.'), {
      response: { data: { code: 'VERIFICATION_EXPIRED' } },
    });
    apiMock.get.mockRejectedValueOnce(expiredError);
    renderVerificationPage();
    expect(await screen.findByText('Verificação expirada')).toBeInTheDocument();
  });

  it('trata token ausente na rota', async () => {
    render(
      <MemoryRouter initialEntries={['/verificar']}>
        <Routes>
          <Route path="/verificar" element={<VerificationPage />} />
        </Routes>
      </MemoryRouter>
    );
    expect(await screen.findByText('Verificação inválida')).toBeInTheDocument();
    expect(screen.getByText('Token de verificação ausente.')).toBeInTheDocument();
    expect(apiMock.get).not.toHaveBeenCalled();
  });
});

describe('VerificationQrPanel (Fase 6.2)', () => {
  const writeText = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    vi.clearAllMocks();
    apiMock.get.mockResolvedValue({
      data: {
        token: 'abc.def',
        url: 'https://docs.exemplo.com/verificar/abc.def',
        issuedAt: '2026-12-22T12:00:00.000Z',
        expiresAt: null,
        isCurrent: true,
        contractId: 5,
        document: { id: 10, codigoDocumento: 'DOC-001', titulo: 'Diagrama' },
        revision: {
          id: 22,
          versionLabel: 'R1',
          status: 'APROVADO',
          createdAt: '2026-12-20T10:00:00.000Z',
        },
      },
    });
    qrMock.toDataURL.mockResolvedValue('data:image/png;base64,QR');
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
  });

  it('gera QR da revisão vigente, copia link e abre a página', async () => {
    render(<VerificationQrPanel contractId={5} documentId={10} revisionId={22} revisionLabel="R1" />);

    const qrImage = await screen.findByAltText('QR code de verificação da revisão vigente');
    expect(qrImage).toHaveAttribute('src', 'data:image/png;base64,QR');
    expect(qrMock.toDataURL).toHaveBeenCalledWith(
      'https://docs.exemplo.com/verificar/abc.def',
      { width: 220, margin: 1 }
    );
    expect(apiMock.get).toHaveBeenCalledWith(
      '/contracts/5/documents/10/verification',
      { params: { revisionId: 22 } }
    );
    expect(screen.getByText('https://docs.exemplo.com/verificar/abc.def')).toBeInTheDocument();
    const openLink = screen.getByRole('link', { name: /Abrir verificação/ });
    expect(openLink).toHaveAttribute('href', 'https://docs.exemplo.com/verificar/abc.def');

    fireEvent.click(screen.getByRole('button', { name: /Copiar link/ }));
    expect(writeText).toHaveBeenCalledWith('https://docs.exemplo.com/verificar/abc.def');
    expect(await screen.findByRole('button', { name: /Link copiado!/ })).toBeInTheDocument();
  });

  it('trata erro de geração e recarrega ao clicar em atualizar', async () => {
    const user = userEvent.setup();
    apiMock.get.mockRejectedValueOnce(new Error('Falha ao gerar QR.'));
    render(<VerificationQrPanel contractId={5} documentId={10} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Falha ao gerar QR.');

    await user.click(screen.getByRole('button', { name: 'Recarregar QR' }));
    expect(
      await screen.findByAltText('QR code de verificação da revisão vigente')
    ).toBeInTheDocument();
  });

  it('tolera falha ao gerar imagem QR e falha ao copiar link', async () => {
    qrMock.toDataURL.mockRejectedValueOnce(new Error('canvas indisponível'));
    writeText.mockRejectedValueOnce(new Error('sem permissão'));
    render(<VerificationQrPanel contractId={5} documentId={10} />);
    expect(
      await screen.findByText('https://docs.exemplo.com/verificar/abc.def')
    ).toBeInTheDocument();
    expect(
      screen.queryByAltText('QR code de verificação da revisão vigente')
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Copiar link/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Não foi possível copiar o link.'
    );
  });
});

describe('InstallAppButton / useInstallPrompt (Fase 6.2)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const createInstallEvent = (outcome: 'accepted' | 'dismissed') => {
    const event = new Event('beforeinstallprompt', { cancelable: true });
    const prompt = vi.fn().mockResolvedValue(undefined);
    Object.assign(event, {
      prompt,
      userChoice: Promise.resolve({ outcome, platform: 'web' }),
    });
    return { event, prompt };
  };

  it('oculta o botão até o evento beforeinstallprompt e instala ao aceitar', async () => {
    const user = userEvent.setup();
    render(<InstallAppButton />);
    expect(screen.queryByRole('button', { name: /Instalar app/ })).not.toBeInTheDocument();

    const { event, prompt } = createInstallEvent('accepted');
    act(() => {
      window.dispatchEvent(event);
    });
    const button = await screen.findByRole('button', { name: /Instalar app/ });
    await user.click(button);

    expect(prompt).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /Instalar app/ })).not.toBeInTheDocument();
    });
  });

  it('mantém o botão quando o usuário dispensa o prompt', async () => {
    const user = userEvent.setup();
    render(<InstallAppButton />);
    const { event } = createInstallEvent('dismissed');
    act(() => {
      window.dispatchEvent(event);
    });
    const button = await screen.findByRole('button', { name: /Instalar app/ });
    await user.click(button);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Instalar app/ })).toBeEnabled();
    });
  });
});
