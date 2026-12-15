import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Building2,
  ChevronLeft,
  Copy,
  FolderKanban,
  MailPlus,
  Plus,
  Users,
  Trash2,
  ArrowLeftRight,
} from 'lucide-react';
import { useOrganization } from '../../../contexts/OrganizationContext';
import { getApiErrorMessage } from '../../../lib/errors';
import {
  CLIENT_ROLE_LABELS,
  clientService,
  type ClientDetail,
  type ClientMemberItem,
  type ClientRole,
  type ContractListItem,
  type CreatedInvitation,
} from '../services/client.service';

export function ClientDetail() {
  const { clientId } = useParams();
  const navigate = useNavigate();
  const { activeOrganization } = useOrganization();
  const isAdmin = activeOrganization?.role === 'ORG_ADMIN';

  const [client, setClient] = useState<ClientDetail | null>(null);
  const [contracts, setContracts] = useState<ContractListItem[]>([]);
  const [members, setMembers] = useState<ClientMemberItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [isContractFormOpen, setIsContractFormOpen] = useState(false);
  const [contractNome, setContractNome] = useState('');
  const [contractCodigo, setContractCodigo] = useState('');
  const [contractProjectId, setContractProjectId] = useState('');
  const [contractDescricao, setContractDescricao] = useState('');
  const [contractError, setContractError] = useState<string | null>(null);
  const [isCreatingContract, setIsCreatingContract] = useState(false);

  const [memberEmail, setMemberEmail] = useState('');
  const [memberRole, setMemberRole] = useState<ClientRole>('CLIENT_VIEWER');
  const [memberError, setMemberError] = useState<string | null>(null);
  const [memberFeedback, setMemberFeedback] = useState<string | null>(null);
  const [isAddingMember, setIsAddingMember] = useState(false);

  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<ClientRole>('CLIENT_VIEWER');
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviteResult, setInviteResult] = useState<CreatedInvitation | null>(null);
  const [isInviting, setIsInviting] = useState(false);
  const [copied, setCopied] = useState(false);

  // Carrega cliente, contratos e membros; setStates só ocorrem após o await
  // (exigência do React Compiler: nada de setState síncrono no corpo do efeito).
  useEffect(() => {
    if (!clientId) return;
    let active = true;
    const id = Number(clientId);

    Promise.all([
      clientService.get(id),
      clientService.listContracts(id),
      clientService.listMembers(id),
    ])
      .then(([clientData, contractsData, membersData]) => {
        if (!active) return;
        setClient(clientData);
        setContracts(contractsData);
        setMembers(membersData);
      })
      .catch((err: unknown) => {
        if (active) setError(getApiErrorMessage(err, 'Não foi possível carregar o cliente.'));
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [clientId, reloadKey]);

  const handleCreateContract = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!client) return;

    if (contractNome.trim().length < 2 || !contractCodigo.trim()) {
      setContractError('Informe nome e código do contrato.');
      return;
    }

    setIsCreatingContract(true);
    setContractError(null);
    try {
      await clientService.createContract({
        nome: contractNome.trim(),
        codigo: contractCodigo.trim(),
        clientId: client.id,
        projectId: contractProjectId ? Number(contractProjectId) : null,
        descricao: contractDescricao.trim() || null,
      });
      setContractNome('');
      setContractCodigo('');
      setContractProjectId('');
      setContractDescricao('');
      setIsContractFormOpen(false);
      setReloadKey((key) => key + 1);
    } catch (err) {
      setContractError(getApiErrorMessage(err, 'Não foi possível criar o contrato.'));
    } finally {
      setIsCreatingContract(false);
    }
  };

  const handleAddMember = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!client) return;

    if (!memberEmail.trim()) {
      setMemberError('Informe o e-mail do usuário.');
      return;
    }

    setIsAddingMember(true);
    setMemberError(null);
    setMemberFeedback(null);
    try {
      await clientService.addMember(client.id, { email: memberEmail.trim(), role: memberRole });
      setMemberEmail('');
      setMemberRole('CLIENT_VIEWER');
      setMemberFeedback('Usuário vinculado ao portal deste cliente.');
      setReloadKey((key) => key + 1);
    } catch (err) {
      setMemberError(getApiErrorMessage(err, 'Não foi possível vincular o usuário.'));
    } finally {
      setIsAddingMember(false);
    }
  };

  const handleCreateInvitation = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!client) return;

    if (!inviteEmail.trim()) {
      setInviteError('Informe o e-mail do convidado.');
      return;
    }

    setIsInviting(true);
    setInviteError(null);
    setInviteResult(null);
    setCopied(false);
    try {
      const result = await clientService.createInvitation(client.id, {
        email: inviteEmail.trim(),
        role: inviteRole,
      });
      setInviteResult(result);
      setInviteEmail('');
      setInviteRole('CLIENT_VIEWER');
      setReloadKey((key) => key + 1);
    } catch (err) {
      setInviteError(getApiErrorMessage(err, 'Não foi possível criar o convite.'));
    } finally {
      setIsInviting(false);
    }
  };

  const handleCopyInviteUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setInviteError('Não foi possível copiar automaticamente. Copie o link manualmente.');
    }
  };

  const handleChangeRole = async (member: ClientMemberItem, role: ClientRole) => {
    if (!client) return;
    try {
      await clientService.updateMemberRole(client.id, member.userId, role);
      setReloadKey((key) => key + 1);
    } catch (err) {
      setMemberError(getApiErrorMessage(err, 'Não foi possível alterar o papel.'));
    }
  };

  const handleRemoveMember = async (member: ClientMemberItem) => {
    if (!client) return;
    try {
      await clientService.removeMember(client.id, member.userId);
      setReloadKey((key) => key + 1);
    } catch (err) {
      setMemberError(getApiErrorMessage(err, 'Não foi possível remover o usuário.'));
    }
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-slate-50 p-8">
        <p className="text-gray-500 animate-pulse">Carregando cliente...</p>
      </div>
    );
  }

  if (error || !client) {
    return (
      <div className="min-h-screen bg-slate-50 p-8">
        <button
          onClick={() => navigate('/clients')}
          className="inline-flex items-center gap-2 text-blue-600 hover:underline mb-4"
        >
          <ChevronLeft className="w-4 h-4" />
          Voltar para clientes
        </button>
        <div className="bg-white rounded-xl border border-red-200 p-6 text-red-600">
          {error ?? 'Cliente não encontrado.'}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 p-8">
      <button
        onClick={() => navigate('/clients')}
        className="inline-flex items-center gap-2 text-blue-600 hover:underline mb-6"
      >
        <ChevronLeft className="w-4 h-4" />
        Voltar para clientes
      </button>

      <header className="max-w-7xl mx-auto bg-white p-6 rounded-xl shadow-sm border border-gray-100 mb-8">
        <div className="flex items-center gap-4">
          <div className="p-3 bg-blue-600 rounded-lg">
            <Building2 className="w-6 h-6 text-white" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-gray-800">{client.nome}</h1>
            <p className="text-gray-500 text-sm">
              {client.cnpj ? `CNPJ: ${client.cnpj} · ` : ''}
              {client._count.contracts} contrato{client._count.contracts !== 1 ? 's' : ''} ·{' '}
              {client._count.projects} projeto{client._count.projects !== 1 ? 's' : ''}
            </p>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Contratos do cliente */}
        <section className="lg:col-span-2 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-gray-800 flex items-center gap-2">
              <FolderKanban className="w-5 h-5 text-indigo-600" />
              Contratos
            </h2>
            {isAdmin && (
              <button
                onClick={() => setIsContractFormOpen((open) => !open)}
                className="inline-flex items-center gap-2 px-3 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium rounded-lg transition"
              >
                <Plus className="w-4 h-4" />
                Novo contrato
              </button>
            )}
          </div>

          {isContractFormOpen && isAdmin && (
            <form
              onSubmit={handleCreateContract}
              className="bg-white rounded-xl border border-gray-200 p-5 space-y-4"
            >
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="contract-nome"
                    className="block text-sm font-medium text-gray-700 mb-1"
                  >
                    Nome *
                  </label>
                  <input
                    id="contract-nome"
                    value={contractNome}
                    onChange={(event) => setContractNome(event.target.value)}
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    placeholder="Ex.: Linha de Transmissão Tucuruí"
                    required
                  />
                </div>
                <div>
                  <label
                    htmlFor="contract-codigo"
                    className="block text-sm font-medium text-gray-700 mb-1"
                  >
                    Código *
                  </label>
                  <input
                    id="contract-codigo"
                    value={contractCodigo}
                    onChange={(event) => setContractCodigo(event.target.value)}
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
                    placeholder="Ex.: VALE-LT-2026-001"
                    required
                  />
                </div>
                <div>
                  <label
                    htmlFor="contract-projeto"
                    className="block text-sm font-medium text-gray-700 mb-1"
                  >
                    Projeto
                  </label>
                  <select
                    id="contract-projeto"
                    value={contractProjectId}
                    onChange={(event) => setContractProjectId(event.target.value)}
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="">Sem projeto (legado)</option>
                    {client.projects.map((project) => (
                      <option key={project.id} value={project.id}>
                        {project.nome}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="contract-descricao"
                    className="block text-sm font-medium text-gray-700 mb-1"
                  >
                    Descrição
                  </label>
                  <input
                    id="contract-descricao"
                    value={contractDescricao}
                    onChange={(event) => setContractDescricao(event.target.value)}
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    placeholder="Opcional"
                  />
                </div>
              </div>

              {contractError && <p className="text-sm text-red-600">{contractError}</p>}

              <div className="flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setIsContractFormOpen(false)}
                  className="px-4 py-2 text-gray-600 hover:bg-gray-100 rounded-lg font-medium transition"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isCreatingContract}
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white rounded-lg font-medium transition"
                >
                  {isCreatingContract ? 'Criando...' : 'Criar contrato'}
                </button>
              </div>
            </form>
          )}

          {contracts.length === 0 ? (
            <div className="text-center py-12 bg-white rounded-xl border border-dashed border-gray-300">
              <FolderKanban className="w-10 h-10 text-gray-400 mx-auto mb-3" />
              <p className="text-gray-500">Nenhum contrato para este cliente ainda.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {contracts.map((contract) => (
                <Link
                  key={contract.id}
                  to={`/contracts/${contract.id}`}
                  className="bg-white rounded-xl p-5 shadow-sm border border-gray-200 hover:shadow-md transition block"
                >
                  <span className="inline-block px-2.5 py-1 bg-blue-100 text-blue-800 text-xs font-semibold rounded-md mb-3">
                    {contract.codigo}
                  </span>
                  <h3 className="text-lg font-bold text-gray-800">{contract.nome}</h3>
                  <p className="text-gray-500 text-sm mt-1">
                    {contract.project?.nome ?? 'Sem projeto'} · {contract._count.documents} documento
                    {contract._count.documents !== 1 ? 's' : ''}
                  </p>
                  {contract.myRole && (
                    <p className="text-xs text-gray-400 mt-2">Seu papel: {contract.myRole}</p>
                  )}
                </Link>
              ))}
            </div>
          )}
        </section>

        {/* Portal do cliente */}
        <section className="space-y-4">
          <h2 className="text-lg font-bold text-gray-800 flex items-center gap-2">
            <Users className="w-5 h-5 text-indigo-600" />
            Portal do cliente
          </h2>

          {isAdmin && (
            <form
              onSubmit={handleCreateInvitation}
              className="bg-white rounded-xl border border-gray-200 p-5 space-y-3"
            >
              <h3 className="text-sm font-semibold text-gray-800 flex items-center gap-2">
                <MailPlus className="w-4 h-4 text-indigo-600" />
                Convidar por e-mail
              </h3>
              <div>
                <label
                  htmlFor="invite-email"
                  className="block text-sm font-medium text-gray-700 mb-1"
                >
                  E-mail do convidado
                </label>
                <input
                  id="invite-email"
                  type="email"
                  value={inviteEmail}
                  onChange={(event) => setInviteEmail(event.target.value)}
                  className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                  placeholder="contato@cliente.com"
                  required
                />
              </div>
              <div>
                <label
                  htmlFor="invite-role"
                  className="block text-sm font-medium text-gray-700 mb-1"
                >
                  Papel no portal
                </label>
                <select
                  id="invite-role"
                  value={inviteRole}
                  onChange={(event) => setInviteRole(event.target.value as ClientRole)}
                  className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  {(Object.keys(CLIENT_ROLE_LABELS) as ClientRole[]).map((role) => (
                    <option key={role} value={role}>
                      {CLIENT_ROLE_LABELS[role]}
                    </option>
                  ))}
                </select>
              </div>

              {inviteError && <p className="text-sm text-red-600">{inviteError}</p>}

              <button
                type="submit"
                disabled={isInviting}
                className="w-full px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white rounded-lg text-sm font-medium transition"
              >
                {isInviting ? 'Gerando convite...' : 'Gerar convite'}
              </button>

              {inviteResult && (
                <div className="p-3 bg-green-50 border border-green-100 rounded-lg space-y-2">
                  <p className="text-xs text-green-800">
                    Convite para <strong>{inviteResult.invitation.email}</strong> criado.
                    {inviteResult.emailSent
                      ? ' O e-mail foi enviado.'
                      : ' O e-mail não foi enviado — compartilhe o link abaixo.'}
                  </p>
                  <div className="flex items-center gap-2">
                    <input
                      readOnly
                      value={inviteResult.inviteUrl}
                      onFocus={(event) => event.currentTarget.select()}
                      className="flex-1 px-2 py-1.5 border border-green-200 rounded-md text-[11px] text-gray-600 bg-white"
                      aria-label="Link do convite"
                    />
                    <button
                      type="button"
                      onClick={() => handleCopyInviteUrl(inviteResult.inviteUrl)}
                      className="p-1.5 text-green-700 hover:bg-green-100 rounded-md transition"
                      aria-label="Copiar link do convite"
                    >
                      <Copy className="w-4 h-4" />
                    </button>
                  </div>
                  {copied && <p className="text-[11px] text-green-700">Link copiado.</p>}
                </div>
              )}
            </form>
          )}

          {isAdmin && (
            <form
              onSubmit={handleAddMember}
              className="bg-white rounded-xl border border-gray-200 p-5 space-y-3"
            >
              <h3 className="text-sm font-semibold text-gray-800">Vincular usuário existente</h3>
              <div>
                <label
                  htmlFor="member-email"
                  className="block text-sm font-medium text-gray-700 mb-1"
                >
                  E-mail do usuário
                </label>
                <input
                  id="member-email"
                  type="email"
                  value={memberEmail}
                  onChange={(event) => setMemberEmail(event.target.value)}
                  className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                  placeholder="cliente@empresa.com"
                  required
                />
                <p className="text-xs text-gray-400 mt-1">
                  Use quando a pessoa já tem conta no Bramen Docs. Para novos usuários, prefira o
                  convite por e-mail acima.
                </p>
              </div>
              <div>
                <label
                  htmlFor="member-role"
                  className="block text-sm font-medium text-gray-700 mb-1"
                >
                  Papel no portal
                </label>
                <select
                  id="member-role"
                  value={memberRole}
                  onChange={(event) => setMemberRole(event.target.value as ClientRole)}
                  className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  {(Object.keys(CLIENT_ROLE_LABELS) as ClientRole[]).map((role) => (
                    <option key={role} value={role}>
                      {CLIENT_ROLE_LABELS[role]}
                    </option>
                  ))}
                </select>
              </div>

              {memberError && <p className="text-sm text-red-600">{memberError}</p>}
              {memberFeedback && <p className="text-sm text-green-600">{memberFeedback}</p>}

              <button
                type="submit"
                disabled={isAddingMember}
                className="w-full px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white rounded-lg text-sm font-medium transition"
              >
                {isAddingMember ? 'Vinculando...' : 'Vincular ao portal'}
              </button>
            </form>
          )}

          <div className="bg-white rounded-xl border border-gray-200 divide-y divide-gray-100">
            {members.length === 0 ? (
              <p className="p-5 text-sm text-gray-500">
                Nenhum usuário do portal vinculado a este cliente.
              </p>
            ) : (
              members.map((member) => (
                <div key={member.id} className="p-4">
                  <p className="font-medium text-gray-800 text-sm">{member.user.nome}</p>
                  <p className="text-gray-500 text-xs mb-2">{member.user.email}</p>
                  {isAdmin ? (
                    <div className="flex items-center gap-2">
                      <select
                        value={member.role}
                        onChange={(event) => handleChangeRole(member, event.target.value as ClientRole)}
                        className="flex-1 px-2 py-1.5 border border-gray-200 rounded-lg text-xs bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                        aria-label={`Papel de ${member.user.nome}`}
                      >
                        {(Object.keys(CLIENT_ROLE_LABELS) as ClientRole[]).map((role) => (
                          <option key={role} value={role}>
                            {CLIENT_ROLE_LABELS[role]}
                          </option>
                        ))}
                      </select>
                      <button
                        onClick={() => handleRemoveMember(member)}
                        className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition"
                        aria-label={`Remover ${member.user.nome} do portal`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-xs text-gray-500">
                      <ArrowLeftRight className="w-3 h-3" />
                      {CLIENT_ROLE_LABELS[member.role]}
                    </span>
                  )}
                </div>
              ))
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
