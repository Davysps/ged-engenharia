import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Building2,
  ChevronDown,
  ChevronRight,
  Clock3,
  FileText,
  Loader2,
  LogOut,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { brand } from '../../../lib/brand';
import { getApiErrorMessage } from '../../../lib/errors';
import { useAuth } from '../../../contexts/AuthContext';
import { useBranding } from '../../../contexts/BrandingContext';
import {
  portalRoleLabel,
  portalService,
  type PortalClient,
  type PortalDocument,
  type PortalInboxResult,
} from '../services/portal.service';
import { PortalInbox } from '../components/PortalInbox';
import { usePortalEvents } from '../hooks/usePortalEvents';

export function PortalHome() {
  const { user, logout } = useAuth();
  const { branding } = useBranding();
  const navigate = useNavigate();
  const primaryColor = branding?.primaryColor ?? '#2563eb';

  const [clients, setClients] = useState<PortalClient[]>([]);
  const [inbox, setInbox] = useState<PortalInboxResult | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isInboxLoading, setIsInboxLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [expandedContractId, setExpandedContractId] = useState<number | null>(null);
  const [documentsByContract, setDocumentsByContract] = useState<Record<number, PortalDocument[]>>({});
  const [loadingContractId, setLoadingContractId] = useState<number | null>(null);
  const [documentsError, setDocumentsError] = useState<string | null>(null);

  const loadInbox = useCallback(async () => {
    try {
      const data = await portalService.getInbox();
      setInbox(data);
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, 'Não foi possível carregar a caixa de entrada.'));
    } finally {
      setIsInboxLoading(false);
    }
  }, []);

  const refreshPortal = useCallback(async () => {
    await Promise.all([
      loadInbox(),
      portalService
        .listClients()
        .then((data) => setClients(data))
        .catch(() => undefined),
    ]);
  }, [loadInbox]);

  useEffect(() => {
    let active = true;

    Promise.all([
      portalService.listClients(),
      portalService.getInbox(),
    ])
      .then(([clientData, inboxData]) => {
        if (!active) return;
        setClients(clientData);
        setInbox(inboxData);
      })
      .catch((err: unknown) => {
        if (active) setError(getApiErrorMessage(err, 'Não foi possível carregar o portal.'));
      })
      .finally(() => {
        if (active) {
          setIsLoading(false);
          setIsInboxLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  const { connected: eventsConnected } = usePortalEvents(() => {
    void refreshPortal();
  }, Boolean(user?.isClient));

  const handleToggleContract = async (contractId: number) => {
    if (expandedContractId === contractId) {
      setExpandedContractId(null);
      return;
    }

    setExpandedContractId(contractId);
    setDocumentsError(null);

    if (documentsByContract[contractId]) return;

    setLoadingContractId(contractId);
    try {
      const documents = await portalService.listContractDocuments(contractId);
      setDocumentsByContract((previous) => ({ ...previous, [contractId]: documents }));
    } catch (err) {
      setDocumentsError(getApiErrorMessage(err, 'Não foi possível carregar os documentos.'));
    } finally {
      setLoadingContractId(null);
    }
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-white border-b border-gray-100">
        <div className="max-w-6xl mx-auto px-6 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-lg" style={{ backgroundColor: primaryColor }}>
              {branding?.logoUrl ? (
                <img
                  src={branding.logoUrl}
                  alt={`Logo ${branding.organizationName}`}
                  className="w-6 h-6 object-contain rounded bg-white/90 p-0.5"
                />
              ) : (
                <Building2 className="w-6 h-6 text-white" />
              )}
            </div>
            <div>
              <p className="text-lg font-bold text-gray-800 leading-tight">
                {branding?.portalTitle ?? brand.product}
              </p>
              <p className="text-xs text-gray-500">
                Portal do cliente{branding ? ` — ${branding.organizationName}` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-4">
            <span
              className={`hidden md:inline-flex items-center gap-1.5 px-2 py-1 text-xs font-medium rounded-lg ${
                eventsConnected
                  ? 'bg-emerald-50 text-emerald-700'
                  : 'bg-gray-100 text-gray-500'
              }`}
              title={
                eventsConnected
                  ? 'Atualizações em tempo real ativas'
                  : 'Reconectando atualizações em tempo real'
              }
            >
              {eventsConnected ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
              {eventsConnected ? 'Tempo real ativo' : 'Tempo real reconectando'}
            </span>
            <div className="text-right hidden sm:block">
              <p className="text-sm font-medium text-gray-800">{user?.nome}</p>
              <p className="text-xs text-gray-500">{user?.email}</p>
            </div>
            <button
              onClick={handleLogout}
              className="inline-flex items-center gap-2 px-3 py-2 text-sm font-medium text-gray-600 hover:text-red-600 hover:bg-red-50 rounded-lg transition"
            >
              <LogOut className="w-4 h-4" />
              Sair
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-6 py-8">
        <h1 className="text-2xl font-bold text-gray-800 mb-1">Meus documentos</h1>
        <p className="text-gray-500 text-sm mb-8">
          Acompanhe os contratos e as revisões enviadas para sua análise.
        </p>

        <PortalInbox
          inbox={inbox}
          isLoading={isInboxLoading}
          onRefresh={refreshPortal}
        />

        {isLoading && (
          <div className="flex items-center gap-2 text-gray-500">
            <Loader2 className="w-5 h-5 animate-spin" />
            Carregando o portal...
          </div>
        )}

        {error && (
          <div className="bg-white border border-red-200 rounded-xl p-6 text-red-600">{error}</div>
        )}

        {!isLoading && !error && clients.length === 0 && (
          <div className="bg-white border border-dashed border-gray-300 rounded-xl p-10 text-center">
            <Building2 className="w-10 h-10 text-gray-400 mx-auto mb-3" />
            <p className="text-gray-600 font-medium">Seu acesso ainda não está vinculado a um cliente.</p>
            <p className="text-gray-500 text-sm mt-1">
              Solicite ao administrador da consultoria um novo convite ou a vinculação do seu e-mail.
            </p>
          </div>
        )}

        <div className="space-y-8">
          {clients.map((entry) => (
            <section key={entry.client.id}>
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h2 className="text-lg font-bold text-gray-800">{entry.client.nome}</h2>
                  <p className="text-xs text-gray-500">
                    {entry.organization.nome} · {portalRoleLabel(entry.role)}
                  </p>
                </div>
              </div>

              {entry.contracts.length === 0 ? (
                <div className="bg-white border border-gray-200 rounded-xl p-6 text-sm text-gray-500">
                  Nenhum contrato disponível no portal.
                </div>
              ) : (
                <div className="space-y-3">
                  {entry.contracts.map((contract) => {
                    const isExpanded = expandedContractId === contract.id;
                    const documents = documentsByContract[contract.id];
                    const isLoadingDocs = loadingContractId === contract.id;

                    return (
                      <div
                        key={contract.id}
                        className="bg-white border border-gray-200 rounded-xl shadow-sm overflow-hidden"
                      >
                        <button
                          type="button"
                          onClick={() => handleToggleContract(contract.id)}
                          className="w-full flex items-center justify-between gap-4 p-5 text-left hover:bg-gray-50 transition"
                          aria-expanded={isExpanded}
                        >
                          <div className="flex items-start gap-3">
                            <div className="p-2 bg-blue-50 rounded-lg">
                              <FileText className="w-5 h-5 text-blue-600" />
                            </div>
                            <div>
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="px-2 py-0.5 bg-blue-100 text-blue-800 text-[11px] font-semibold rounded">
                                  {contract.codigo}
                                </span>
                                <span className="font-semibold text-gray-800">{contract.nome}</span>
                                {contract.pendingClientApprovals > 0 && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-amber-100 text-amber-800 text-[11px] font-semibold rounded">
                                    <Clock3 className="w-3 h-3" />
                                    {contract.pendingClientApprovals} aguardando sua análise
                                  </span>
                                )}
                              </div>
                              {contract.descricao && (
                                <p className="text-sm text-gray-500 mt-1">{contract.descricao}</p>
                              )}
                              <p className="text-xs text-gray-400 mt-1">
                                {contract.totalDocuments} documento
                                {contract.totalDocuments !== 1 ? 's' : ''} no contrato
                              </p>
                            </div>
                          </div>
                          {isExpanded ? (
                            <ChevronDown className="w-5 h-5 text-gray-400 shrink-0" />
                          ) : (
                            <ChevronRight className="w-5 h-5 text-gray-400 shrink-0" />
                          )}
                        </button>

                        {isExpanded && (
                          <div className="border-t border-gray-100 bg-gray-50/60 p-5">
                            {isLoadingDocs && (
                              <div className="flex items-center gap-2 text-sm text-gray-500">
                                <Loader2 className="w-4 h-4 animate-spin" />
                                Carregando documentos...
                              </div>
                            )}

                            {documentsError && !isLoadingDocs && (
                              <p className="text-sm text-red-600">{documentsError}</p>
                            )}

                            {!isLoadingDocs && documents && documents.length === 0 && (
                              <p className="text-sm text-gray-500">
                                Nenhum documento disponível para análise neste contrato.
                              </p>
                            )}

                            {!isLoadingDocs && documents && documents.length > 0 && (
                              <div className="overflow-x-auto">
                                <table className="w-full text-sm">
                                  <thead>
                                    <tr className="text-left text-xs uppercase tracking-wide text-gray-500">
                                      <th className="pb-2 pr-4">Documento</th>
                                      <th className="pb-2 pr-4">Disciplina</th>
                                      <th className="pb-2 pr-4">Revisão</th>
                                      <th className="pb-2">Status</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-gray-100">
                                    {documents.map((document) => {
                                      const latest = document.revisions[document.revisions.length - 1];
                                      return (
                                        <tr key={document.id} className="hover:bg-white">
                                          <td className="py-3 pr-4">
                                            <Link
                                              to={`/portal/documentos/${document.id}`}
                                              className="font-medium text-gray-800 hover:text-blue-600"
                                            >
                                              {document.codigoDocumento} — {document.titulo}
                                            </Link>
                                          </td>
                                          <td className="py-3 pr-4 text-gray-500">
                                            {document.contractDiscipline?.nome ?? '—'}
                                          </td>
                                          <td className="py-3 pr-4 text-gray-600">
                                            {latest?.versionLabel ?? '—'}
                                          </td>
                                          <td className="py-3 text-gray-600">
                                            {latest?.status ?? '—'}
                                          </td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          ))}
        </div>
      </main>
      {branding?.footerText && (
        <footer className="max-w-6xl mx-auto px-6 pb-8 text-xs text-gray-400">
          {branding.footerText}
        </footer>
      )}
    </div>
  );
}
