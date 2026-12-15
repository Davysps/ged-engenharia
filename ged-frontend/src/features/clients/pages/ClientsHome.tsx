import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Building2, Plus, Pencil, FolderKanban, LogOut, Users } from 'lucide-react';
import { useAuth } from '../../../contexts/AuthContext';
import { useOrganization } from '../../../contexts/OrganizationContext';
import { getApiErrorMessage } from '../../../lib/errors';
import {
  clientService,
  type ClientListItem,
} from '../services/client.service';

export function ClientsHome() {
  const { logout } = useAuth();
  const { activeOrganization, isLoading: isLoadingOrganization } = useOrganization();
  const organizationId = activeOrganization?.id ?? null;
  const isAdmin = activeOrganization?.role === 'ORG_ADMIN';

  const [clients, setClients] = useState<ClientListItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [search, setSearch] = useState('');

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingClient, setEditingClient] = useState<ClientListItem | null>(null);
  const [nome, setNome] = useState('');
  const [cnpj, setCnpj] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // Carrega a lista dentro do efeito; todos os setState acontecem após o await
  // (exigência do React Compiler: nada de setState síncrono no corpo do efeito).
  // Só dispara depois que a organização ativa está resolvida: o header
  // x-organization-id é obrigatório e, sem ele, a API responde 400.
  useEffect(() => {
    if (!organizationId) return;

    let active = true;
    clientService
      .list()
      .then((data) => {
        if (active) setClients(data);
      })
      .catch((err: unknown) => {
        if (active) setError(getApiErrorMessage(err, 'Não foi possível carregar a carteira de clientes.'));
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reloadKey, organizationId]);

  const filteredClients = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return clients;
    return clients.filter(
      (client) =>
        client.nome.toLowerCase().includes(term) ||
        (client.cnpj ?? '').toLowerCase().includes(term)
    );
  }, [clients, search]);

  const openCreateForm = () => {
    setEditingClient(null);
    setNome('');
    setCnpj('');
    setFormError(null);
    setIsFormOpen(true);
  };

  const openEditForm = (client: ClientListItem) => {
    setEditingClient(client);
    setNome(client.nome);
    setCnpj(client.cnpj ?? '');
    setFormError(null);
    setIsFormOpen(true);
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (nome.trim().length < 2) {
      setFormError('Informe o nome do cliente (mínimo 2 caracteres).');
      return;
    }

    setIsSaving(true);
    setFormError(null);
    try {
      const payload = { nome: nome.trim(), cnpj: cnpj.trim() || null };
      if (editingClient) {
        await clientService.update(editingClient.id, payload);
      } else {
        await clientService.create(payload);
      }
      setIsFormOpen(false);
      setReloadKey((key) => key + 1);
    } catch (err) {
      setFormError(getApiErrorMessage(err, 'Não foi possível salvar o cliente.'));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 p-8">
      <header className="max-w-7xl mx-auto flex justify-between items-center mb-8 bg-white p-6 rounded-xl shadow-sm border border-gray-100">
        <div className="flex items-center gap-4">
          <div className="p-3 bg-blue-600 rounded-lg">
            <Building2 className="w-6 h-6 text-white" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-gray-800">Clientes</h1>
            <p className="text-gray-500 text-sm">
              Carteira da {activeOrganization?.nome ?? 'organização'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <Link
            to="/dashboard"
            className="px-4 py-2 text-gray-600 hover:bg-gray-100 font-medium rounded-lg transition"
          >
            Meus contratos
          </Link>
          {isAdmin && (
            <button
              onClick={openCreateForm}
              className="flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-medium rounded-lg transition"
            >
              <Plus className="w-4 h-4" />
              Novo cliente
            </button>
          )}
          <button
            onClick={logout}
            className="flex items-center gap-2 px-4 py-2 text-red-600 hover:bg-red-50 font-medium rounded-lg transition"
          >
            <LogOut className="w-5 h-5" />
            Sair
          </button>
        </div>
      </header>

      <main className="max-w-7xl mx-auto">
        <div className="flex items-center justify-between mb-6">
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Buscar por nome ou CNPJ..."
            className="w-72 px-4 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
          />
          <p className="text-sm text-gray-500">
            {filteredClients.length} cliente{filteredClients.length !== 1 ? 's' : ''}
          </p>
        </div>

        {isLoadingOrganization || isLoading ? (
          <p className="text-gray-500 animate-pulse">Carregando clientes...</p>
        ) : !organizationId ? (
          <div className="bg-white rounded-xl border border-amber-200 p-6 text-amber-800">
            Sua conta não está vinculada a nenhuma organização. Peça a um administrador da
            consultoria para incluir seu e-mail no time.
          </div>
        ) : error ? (
          <div className="bg-white rounded-xl border border-red-200 p-6 text-red-600">{error}</div>
        ) : filteredClients.length === 0 ? (
          <div className="text-center py-20 bg-white rounded-xl border border-dashed border-gray-300">
            <FolderKanban className="w-12 h-12 text-gray-400 mx-auto mb-4" />
            <h3 className="text-lg font-medium text-gray-900">
              {search ? 'Nenhum cliente encontrado' : 'Nenhum cliente cadastrado'}
            </h3>
            <p className="text-gray-500 mb-6">
              {isAdmin
                ? 'Cadastre o primeiro cliente da consultoria para começar.'
                : 'Peça a um administrador para cadastrar clientes da consultoria.'}
            </p>
            {isAdmin && !search && (
              <button
                onClick={openCreateForm}
                className="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-medium rounded-lg transition"
              >
                <Plus className="w-4 h-4" />
                Novo cliente
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredClients.map((client) => (
              <div
                key={client.id}
                className="bg-white rounded-xl p-5 shadow-sm border border-gray-200 hover:shadow-md transition flex flex-col"
              >
                <div className="flex justify-between items-start mb-3">
                  <h3 className="text-lg font-bold text-gray-800">{client.nome}</h3>
                  {isAdmin && (
                    <button
                      onClick={() => openEditForm(client)}
                      className="p-2 text-gray-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition"
                      aria-label={`Editar ${client.nome}`}
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                  )}
                </div>
                {client.cnpj && <p className="text-gray-500 text-sm mb-4">CNPJ: {client.cnpj}</p>}

                <div className="flex gap-4 text-xs text-gray-500 mb-5">
                  <span className="inline-flex items-center gap-1">
                    <FolderKanban className="w-3.5 h-3.5" />
                    {client._count.contracts} contrato{client._count.contracts !== 1 ? 's' : ''}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Users className="w-3.5 h-3.5" />
                    {client._count.memberships} usuário
                    {client._count.memberships !== 1 ? 's' : ''} do portal
                  </span>
                </div>

                <Link
                  to={`/clients/${client.id}`}
                  className="mt-auto block text-center w-full py-2 bg-white hover:bg-blue-50 text-blue-600 font-medium rounded-lg border border-gray-200 hover:border-blue-200 transition"
                >
                  Abrir detalhes
                </Link>
              </div>
            ))}
          </div>
        )}
      </main>

      {isFormOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form
            onSubmit={handleSave}
            className="bg-white rounded-xl shadow-xl w-full max-w-md p-6 space-y-4"
          >
            <h2 className="text-lg font-bold text-gray-800">
              {editingClient ? 'Editar cliente' : 'Novo cliente'}
            </h2>

            <div>
              <label htmlFor="client-nome" className="block text-sm font-medium text-gray-700 mb-1">
                Nome *
              </label>
              <input
                id="client-nome"
                value={nome}
                onChange={(event) => setNome(event.target.value)}
                className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                placeholder="Ex.: Vale S.A."
                required
              />
            </div>

            <div>
              <label htmlFor="client-cnpj" className="block text-sm font-medium text-gray-700 mb-1">
                CNPJ
              </label>
              <input
                id="client-cnpj"
                value={cnpj}
                onChange={(event) => setCnpj(event.target.value)}
                className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                placeholder="00.000.000/0000-00"
              />
            </div>

            {formError && <p className="text-sm text-red-600">{formError}</p>}

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setIsFormOpen(false)}
                className="px-4 py-2 text-gray-600 hover:bg-gray-100 rounded-lg font-medium transition"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white rounded-lg font-medium transition"
              >
                {isSaving ? 'Salvando...' : 'Salvar'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
