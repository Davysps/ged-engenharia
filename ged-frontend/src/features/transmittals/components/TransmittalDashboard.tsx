import React, { useState, useEffect, useMemo } from 'react';
import { useParams } from 'react-router-dom';
import axios from 'axios';
import { ChevronDown, ChevronUp, Link2 } from 'lucide-react';
import {
  transmittalService,
  type AcknowledgmentLink,
  type Transmittal,
  type RealApprovedRevision,
} from '../services/transmittal.service';
import { useAuth } from '../../../contexts/AuthContext';
import { RecipientEditor } from './RecipientEditor';
import { AcknowledgmentLinksPanel } from './AcknowledgmentLinksPanel';
import { GrdDetailPanel } from './GrdDetailPanel';
import {
  buildRecipientsPayload,
  buildSupersededRevisionsPayload,
  getSupersedableTransmittals,
  parseLocalDateTimeToIso,
  summarizeRecipients,
  type RecipientDraft,
} from '../lib/grd';

export const TransmittalDashboard: React.FC = () => {
  const { contractId } = useParams<{ contractId: string }>();
  // PATCH 10.4: Isolamento do Portal do Cliente — a tela vira "Caixa de Entrada":
  // sem emissão de GRD, apenas leitura das guias recebidas e seus documentos.
  const { user } = useAuth();
  const isClient = user?.isClient === true;

  const [activeTab, setActiveTab] = useState<'NOVA_GUIA' | 'HISTORICO'>(isClient ? 'HISTORICO' : 'NOVA_GUIA');
  const [transmittals, setTransmittals] = useState<Transmittal[]>([]);

  const [approvedRevisions, setApprovedRevisions] = useState<RealApprovedRevision[]>([]);
  const [selectedRevisionIds, setSelectedRevisionIds] = useState<number[]>([]);

  const [assunto, setAssunto] = useState('');
  const [mensagem, setMensagem] = useState('');
  const [recipients, setRecipients] = useState<RecipientDraft[]>([]);
  const [proposito, setProposito] = useState('PARA_CONHECIMENTO');
  const [acknowledgmentDueAt, setAcknowledgmentDueAt] = useState('');
  const [supersedesTransmittalId, setSupersedesTransmittalId] = useState('');
  const [supersededByRevision, setSupersededByRevision] = useState<Record<number, string>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [createdLinks, setCreatedLinks] = useState<AcknowledgmentLink[] | null>(null);
  const [createdCodigo, setCreatedCodigo] = useState<string | null>(null);

  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<Transmittal | null>(null);
  const [loadingDetailId, setLoadingDetailId] = useState<number | null>(null);

  const fetchTransmittals = async () => {
    try {
      const data = await transmittalService.list(Number(contractId));
      setTransmittals(data);
    } catch (error) {
      console.error('Erro ao buscar histórico das GRDs:', error);
    }
  };

  const fetchRealApprovedRevisions = async () => {
    try {
      const data = await transmittalService.getApprovedRevisions(Number(contractId));
      setApprovedRevisions(data);
    } catch (error) {
      console.error('Erro crítico ao buscar documentos reais:', error);
    }
  };

  useEffect(() => {
    // PATCH 10.4: o Cliente nunca carrega o acervo interno de emissão
    if (isClient || activeTab === 'HISTORICO') {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- carregamento por aba
      void fetchTransmittals();
    } else {
      void fetchRealApprovedRevisions();
      void fetchTransmittals();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- carregamento por aba/contrato
  }, [activeTab, contractId, isClient]);

  const handleToggleSelection = (id: number) => {
    if (!id) return; // PROTEÇÃO: Impede injeção de nulls no array
    // ÉPICO 10.1: só permite selecionar revisões com status final APROVADO
    const revision = approvedRevisions.find(r => r.id === id);
    if (!revision || revision.status !== 'APROVADO') return;
    setSelectedRevisionIds(prev =>
      prev.includes(id) ? prev.filter(rId => rId !== id) : [...prev, id]
    );
  };

  // ÉPICO 10.1: filtragem dupla (backend + frontend) — apenas documentos APROVADOS
  const selectableRevisions = approvedRevisions.filter(rev => rev.status === 'APROVADO');
  const approvedByRevisionId = useMemo(
    () => new Map(approvedRevisions.map((rev) => [rev.id, rev])),
    [approvedRevisions]
  );
  const supersedableTransmittals = useMemo(
    () => getSupersedableTransmittals(transmittals),
    [transmittals]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedRevisionIds.length === 0) {
      alert('Selecione pelo menos um documento aprovado.');
      return;
    }

    // ÉPICO 10.1: defesa em profundidade — nenhum item fora do status APROVADO no lote
    const allApproved = selectedRevisionIds.every(id =>
      approvedRevisions.find(r => r.id === id)?.status === 'APROVADO'
    );
    if (!allApproved) {
      alert('GATEKEEPER GRD: Apenas documentos com status "APROVADO" podem ser emitidos na Guia de Remessa.');
      setSelectedRevisionIds([]);
      return;
    }

    const { recipients: recipientPayload, error: recipientError } = buildRecipientsPayload(recipients);
    if (recipientError) {
      alert(recipientError);
      return;
    }

    const dueAtIso = parseLocalDateTimeToIso(acknowledgmentDueAt);
    if (acknowledgmentDueAt.trim() && !dueAtIso) {
      alert('Informe um prazo de acknowledgment válido.');
      return;
    }
    if (dueAtIso && new Date(dueAtIso).getTime() <= Date.now()) {
      alert('O prazo de acknowledgment deve ser uma data/hora futura.');
      return;
    }

    const selectedSet = new Set(selectedRevisionIds);
    const supersededRevisions = buildSupersededRevisionsPayload(supersededByRevision).filter((pair) =>
      selectedSet.has(pair.revisionId)
    );

    setIsSubmitting(true);
    try {
      const response = await transmittalService.create(Number(contractId), {
        assunto,
        mensagem,
        proposito,
        revisionIds: selectedRevisionIds,
        destinatarios: recipientPayload,
        ...(supersededRevisions.length > 0 ? { supersededRevisions } : {}),
        ...(supersedesTransmittalId ? { supersedesTransmittalId: Number(supersedesTransmittalId) } : {}),
        ...(dueAtIso ? { acknowledgmentDueAt: dueAtIso } : {}),
      });

      setCreatedCodigo(response.transmittal.codigo);
      setCreatedLinks(response.acknowledgmentLinks ?? []);
      setAssunto('');
      setMensagem('');
      setRecipients([]);
      setProposito('PARA_CONHECIMENTO');
      setAcknowledgmentDueAt('');
      setSupersedesTransmittalId('');
      setSupersededByRevision({});
      setSelectedRevisionIds([]);
      await fetchTransmittals();
    } catch (error) {
      if (axios.isAxiosError(error)) {
        alert(error.response?.data?.error || 'Erro ao gerar GRD.');
      } else {
        alert('Erro inesperado no servidor.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const toggleDetail = async (transmittalId: number) => {
    if (expandedId === transmittalId) {
      setExpandedId(null);
      setDetail(null);
      return;
    }
    setExpandedId(transmittalId);
    setDetail(null);
    setLoadingDetailId(transmittalId);
    try {
      const data = await transmittalService.detail(Number(contractId), transmittalId);
      setDetail(data);
    } catch (error) {
      console.error('Erro ao consultar detalhe da GRD:', error);
    } finally {
      setLoadingDetailId(null);
    }
  };

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex justify-between items-center border-b border-gray-200 pb-4">
        <h1 className="text-2xl font-bold text-gray-800">
          {isClient ? 'Caixa de Entrada (GRDs)' : 'Guias de Remessa de Documentos (GRD)'}
        </h1>
        {!isClient && (
          <div className="space-x-2">
            <button onClick={() => setActiveTab('NOVA_GUIA')} className={`px-4 py-2 rounded-md font-medium transition-colors ${activeTab === 'NOVA_GUIA' ? 'bg-blue-600 text-white shadow-sm' : 'bg-white text-gray-600 border border-gray-300 hover:bg-gray-50'}`}>
              Emitir Nova GRD
            </button>
            <button onClick={() => setActiveTab('HISTORICO')} className={`px-4 py-2 rounded-md font-medium transition-colors ${activeTab === 'HISTORICO' ? 'bg-blue-600 text-white shadow-sm' : 'bg-white text-gray-600 border border-gray-300 hover:bg-gray-50'}`}>
              Histórico Oficial
            </button>
          </div>
        )}
      </div>

      {activeTab === 'NOVA_GUIA' && !isClient && (
        <div className="space-y-4">
          {createdLinks !== null && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 space-y-3">
              <p className="text-sm font-bold text-emerald-800">
                GRD {createdCodigo ?? ''} emitida com sucesso. Copie os links de acknowledgment agora — eles não serão exibidos novamente.
              </p>
              <AcknowledgmentLinksPanel links={createdLinks} />
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 bg-white rounded-lg shadow border border-gray-200 overflow-hidden h-fit">
              <div className="p-4 border-b border-gray-200 bg-gray-50 flex justify-between items-center">
                <h2 className="font-semibold text-gray-700">Documentos Físicos (Aprovados)</h2>
                <span className="text-xs bg-green-100 text-green-800 px-2 py-1 rounded font-bold">{selectableRevisions.length} Disponíveis</span>
              </div>
              <table className="min-w-full divide-y divide-gray-200">
                <thead className="bg-gray-50 text-xs text-gray-500 uppercase tracking-wider text-left">
                  <tr><th className="px-6 py-3">Sel.</th><th className="px-6 py-3">Código</th><th className="px-6 py-3">Título</th><th className="px-6 py-3">Rev</th><th className="px-6 py-3">Substitui</th></tr>
                </thead>
                <tbody className="bg-white divide-y divide-gray-200">
                  {selectableRevisions.map(rev => {
                    const previous = approvedByRevisionId.get(rev.id)?.previousRevisions ?? [];
                    const isSelected = selectedRevisionIds.includes(rev.id);
                    return (
                      <tr key={`doc-real-${rev.id}`} className="hover:bg-gray-50 transition-colors">
                        <td className="px-6 py-4">
                          <input
                            type="checkbox"
                            aria-label={`Selecionar ${rev.codigoDocumento}`}
                            className="h-4 w-4 text-blue-600 rounded border-gray-300 focus:ring-blue-500 cursor-pointer"
                            checked={isSelected}
                            onChange={() => handleToggleSelection(rev.id)}
                          />
                        </td>
                        <td className="px-6 py-4 text-sm font-medium text-gray-900">{rev.codigoDocumento}</td>
                        <td className="px-6 py-4 text-sm text-gray-500">{rev.titulo}</td>
                        <td className="px-6 py-4 text-sm font-bold"><span className="px-2 py-1 bg-green-100 text-green-800 rounded-full text-xs">{rev.versionLabel}</span></td>
                        <td className="px-6 py-4 text-sm">
                          {isSelected && previous.length > 0 ? (
                            <select
                              aria-label={`Revisão substituída de ${rev.codigoDocumento}`}
                              value={supersededByRevision[rev.id] ?? ''}
                              onChange={(e) =>
                                setSupersededByRevision((prev) => ({ ...prev, [rev.id]: e.target.value }))
                              }
                              className="border border-gray-300 rounded-md px-2 py-1 text-xs bg-white"
                            >
                              <option value="">Não substitui</option>
                              {previous.map((prevRev) => (
                                <option key={prevRev.id} value={String(prevRev.id)}>
                                  Rev {prevRev.versionLabel} ({prevRev.status})
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="text-xs text-gray-400">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {selectableRevisions.length === 0 && (
                    <tr><td colSpan={5} className="px-6 py-8 text-center text-sm text-gray-500">O acervo técnico ainda não possui documentos com o status de aprovação final.</td></tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="bg-white rounded-lg shadow border border-gray-200 p-6 h-fit">
              <h2 className="font-semibold text-gray-700 mb-4">Metadados da GRD</h2>
              <form onSubmit={handleSubmit} className="space-y-4">
                <RecipientEditor value={recipients} onChange={setRecipients} />
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Motivo da Emissão *</label>
                  <select required value={proposito} onChange={e => setProposito(e.target.value)} className="w-full border border-gray-300 rounded-md p-2 text-sm focus:ring-blue-500 focus:border-blue-500 bg-white">
                    <option value="PARA_CONHECIMENTO">Para Conhecimento</option>
                    <option value="PARA_APROVACAO">Para Aprovação</option>
                    <option value="PARA_CONSTRUCAO">Para Construção</option>
                    <option value="AS_BUILT">As-Built</option>
                    <option value="OUTRO">Outro / Geral</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="dash-grd-due" className="block text-sm font-medium text-gray-700 mb-1">Prazo de acknowledgment</label>
                  <input
                    id="dash-grd-due"
                    type="datetime-local"
                    value={acknowledgmentDueAt}
                    onChange={e => setAcknowledgmentDueAt(e.target.value)}
                    className="w-full border border-gray-300 rounded-md p-2 text-sm focus:ring-blue-500 focus:border-blue-500"
                  />
                </div>
                {supersedableTransmittals.length > 0 && (
                  <div>
                    <label htmlFor="dash-grd-supersedes" className="block text-sm font-medium text-gray-700 mb-1">Substitui a GRD</label>
                    <select
                      id="dash-grd-supersedes"
                      value={supersedesTransmittalId}
                      onChange={e => setSupersedesTransmittalId(e.target.value)}
                      className="w-full border border-gray-300 rounded-md p-2 text-sm focus:ring-blue-500 focus:border-blue-500 bg-white"
                    >
                      <option value="">Não substitui outra GRD</option>
                      {supersedableTransmittals.map(t => (
                        <option key={t.id} value={String(t.id)}>{t.codigo} — {t.assunto}</option>
                      ))}
                    </select>
                  </div>
                )}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Assunto / Descrição *</label>
                  <input type="text" required value={assunto} onChange={e => setAssunto(e.target.value)} className="w-full border border-gray-300 rounded-md p-2 text-sm focus:ring-blue-500 focus:border-blue-500" placeholder="Ex: Envio do Lote 3 de Estruturas" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Observações Internas</label>
                  <textarea rows={3} value={mensagem} onChange={e => setMensagem(e.target.value)} className="w-full border border-gray-300 rounded-md p-2 text-sm focus:ring-blue-500 focus:border-blue-500" placeholder="Detalhes adicionais do pacote..." />
                </div>
                <div className="pt-4 border-t border-gray-200 space-y-2">
                  <p className="text-[11px] text-gray-500 inline-flex items-center gap-1">
                    <Link2 className="w-3.5 h-3.5" />
                    {recipients.length > 0
                      ? `${recipients.length} link(s) de acknowledgment serão gerados`
                      : 'Sem destinatários, nenhum link será gerado'}
                  </p>
                  <button type="submit" disabled={isSubmitting || selectedRevisionIds.length === 0} className="w-full bg-blue-800 hover:bg-blue-900 text-white font-bold py-2.5 rounded-md disabled:opacity-50 transition-colors shadow-sm">
                    {isSubmitting ? 'A Processar...' : 'Registrar Intenção de GRD'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'HISTORICO' && (
        <div className="bg-white rounded-lg shadow border border-gray-200 overflow-hidden">
          <table className="min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50 text-xs text-gray-500 uppercase text-left tracking-wider">
              <tr><th className="px-6 py-3">Nº GRD</th><th className="px-6 py-3">Assunto</th><th className="px-6 py-3">Propósito</th><th className="px-6 py-3">Destinatários</th><th className="px-6 py-3">Status</th><th className="px-6 py-3 text-center">Ações</th></tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-200">
              {transmittals.map(t => {
                const summary = summarizeRecipients(t.destinatarios);
                const isExpanded = expandedId === t.id;
                return (
                  <React.Fragment key={`grd-hist-${t.id}`}>
                    <tr className="hover:bg-gray-50 transition-colors">
                      <td className="px-6 py-4 text-sm font-bold text-gray-900">
                        {t.codigo}
                        {t.supersedesTransmittal && (
                          <span className="block text-[10px] font-semibold text-amber-700">
                            Substitui {t.supersedesTransmittal.codigo}
                          </span>
                        )}
                        {t.supersededByTransmittals && t.supersededByTransmittals.length > 0 && (
                          <span className="block text-[10px] font-semibold text-gray-400">
                            Substituída por {t.supersededByTransmittals.map((s) => s.codigo).join(', ')}
                          </span>
                        )}
                      </td>
                      <td className="px-6 py-4 text-sm text-gray-700 truncate max-w-xs">{t.assunto}</td>
                      <td className="px-6 py-4 text-xs font-semibold text-gray-500">{t.proposito?.replace('_', ' ')}</td>
                      <td className="px-6 py-4 text-xs text-gray-600">
                        {summary.total > 0 ? (
                          <>
                            <span className="font-semibold text-emerald-700">{summary.confirmado}</span>
                            /{summary.total} confirmados
                            {summary.pendente > 0 && (
                              <span className="block text-amber-700">{summary.pendente} pendente(s)</span>
                            )}
                          </>
                        ) : (
                          <span className="text-gray-400">—</span>
                        )}
                      </td>
                      <td className="px-6 py-4">
                        {t.status === 'EM_PROCESSAMENTO' && <span className="px-3 py-1 bg-yellow-100 text-yellow-800 rounded-full text-xs font-medium animate-pulse">Aguardando Worker (Python)</span>}
                        {t.status === 'CONCLUIDO' && <span className="px-3 py-1 bg-green-100 text-green-800 rounded-full text-xs font-medium">Pronto</span>}
                        {t.status === 'ERRO' && <span className="px-3 py-1 bg-red-100 text-red-800 rounded-full text-xs font-medium">Falha no Worker</span>}
                      </td>
                      <td className="px-6 py-4 text-center space-x-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => void toggleDetail(t.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-gray-300 hover:bg-gray-50 text-gray-700 text-xs font-medium rounded transition-colors"
                        >
                          {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                          Detalhes
                        </button>
                        {t.status === 'CONCLUIDO' ? (
                          <>
                            {/* PATCH 10.4: é por aqui que o Cliente acessa os documentos do lote */}
                            <a href={t.pdfCapaUrl!} target="_blank" rel="noreferrer" className="inline-block px-3 py-1 bg-gray-800 hover:bg-gray-700 text-white text-xs font-medium rounded transition-colors shadow-sm">Capa PDF</a>
                            <a href={t.zipUrl!} target="_blank" rel="noreferrer" className="inline-block px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium rounded transition-colors shadow-sm">Pacote ZIP</a>
                          </>
                        ) : <span className="text-xs text-gray-400 italic">Pendente...</span>}
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr>
                        <td colSpan={6} className="p-0">
                          {loadingDetailId === t.id ? (
                            <div className="p-5 text-xs text-gray-500">Carregando detalhes da GRD...</div>
                          ) : detail && detail.id === t.id ? (
                            <GrdDetailPanel detail={detail} />
                          ) : (
                            <div className="p-5 text-xs text-red-600">Não foi possível carregar os detalhes.</div>
                          )}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
              {transmittals.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-6 py-8 text-center text-sm text-gray-500">
                    {isClient
                      ? 'Nenhuma GRD recebida até o momento. Os documentos enviados pela equipe aparecerão aqui.'
                      : 'Nenhuma Guia de Remessa foi emitida para este contrato.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
