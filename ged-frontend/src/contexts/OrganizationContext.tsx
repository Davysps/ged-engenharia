import { createContext, useContext, useState, useEffect } from 'react';
import type { ReactNode } from 'react';
import { api } from '../lib/axios';
import { useAuth } from './AuthContext';

export interface Organization {
  id: number;
  nome: string;
  slug: string;
  cnpj?: string | null;
  role: 'ORG_ADMIN' | 'ORG_MEMBER' | 'ORG_BILLING';
}

interface OrganizationContextData {
  organizations: Organization[];
  activeOrganization: Organization | null;
  setActiveOrganization: (org: Organization) => void;
  isLoading: boolean;
  reloadOrganizations: () => Promise<void>;
}

const OrganizationContext = createContext<OrganizationContextData>({} as OrganizationContextData);

export function OrganizationProvider({ children }: { children: ReactNode }) {
  const { isAuthenticated } = useAuth();
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [activeOrganization, setActiveOrgState] = useState<Organization | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(() =>
    Boolean(localStorage.getItem('@GED:token'))
  );

  const fetchOrganizations = async () => {
    const token = localStorage.getItem('@GED:token');
    if (!token) return;

    try {
      const res = await api.get('/organizations');
      const list: Organization[] = res.data?.organizations ?? [];
      setOrganizations(list);

      const storedOrgId = localStorage.getItem('@GED:activeOrganizationId');
      if (storedOrgId) {
        const found = list.find((o) => o.id === Number(storedOrgId));
        if (found) {
          setActiveOrgState(found);
          return;
        }
      }

      // Se não havia ou não achou a selecionada, seleciona a primeira da lista
      if (list.length > 0) {
        setActiveOrgState(list[0]);
        localStorage.setItem('@GED:activeOrganizationId', String(list[0].id));
      } else {
        setActiveOrgState(null);
        localStorage.removeItem('@GED:activeOrganizationId');
      }
    } catch (error) {
      console.error('[OrganizationContext] Erro ao carregar organizações:', error);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (!isAuthenticated) {
      // Logout: o tenant ativo não pode sobreviver à sessão.
      // eslint-disable-next-line react-hooks/set-state-in-effect -- limpeza intencional no logout
      setOrganizations([]);
      setActiveOrgState(null);
      localStorage.removeItem('@GED:activeOrganizationId');
      return;
    }

    // O provider é montado antes do login; sem esta dependência a lista de
    // organizações nunca era buscada após autenticar (bug encontrado ao rodar).
    setIsLoading(true);
    void fetchOrganizations();
  }, [isAuthenticated]);

  const setActiveOrganization = (org: Organization) => {
    setActiveOrgState(org);
    localStorage.setItem('@GED:activeOrganizationId', String(org.id));
    // Forçar recarga para que todas as queries adotem o novo tenant context
    window.location.reload();
  };

  return (
    <OrganizationContext.Provider
      value={{
        organizations,
        activeOrganization,
        setActiveOrganization,
        isLoading,
        reloadOrganizations: fetchOrganizations,
      }}
    >
      {children}
    </OrganizationContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components -- hook do contexto co-locado ao provider
export function useOrganization() {
  return useContext(OrganizationContext);
}
