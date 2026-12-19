import React, { createContext, useContext, useState, useEffect } from 'react';
import { api } from '../lib/axios';
import { getApiErrorMessage } from '../lib/errors';

// Tipagem rigorosa para o RBAC
export type ContractRole = 'GESTOR' | 'COORDENADOR' | 'ENGENHEIRO' | 'PLANEJADOR' | 'LEITOR' | 'DOC_CONTROL';

export interface Contract {
  id: string;
  name: string;
  status: string;
}

interface ContractContextData {
  contract: Contract | null;
  role: ContractRole | null;
  isLoading: boolean;
  error: string | null;
}

const ContractContext = createContext<ContractContextData>({} as ContractContextData);

interface ContractProviderProps {
  contractId: string;
  children: React.ReactNode;
}

export const ContractProvider: React.FC<ContractProviderProps> = ({ contractId, children }) => {
  const [contract, setContract] = useState<Contract | null>(null);
  const [role, setRole] = useState<ContractRole | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const fetchContractData = async () => {
      setIsLoading(true);
      setError(null);
      try {
        // A rota da API é /projects; o backend devolve `nome` e `memberships`.
        const response = await api.get(`/projects/${contractId}`);
        const data = response.data;

        setContract({
          id: data.id.toString(),
          name: data.nome,
          status: 'Ativo',
        });

        const userRole = data.memberships?.[0]?.role || 'LEITOR';
        setRole(userRole as ContractRole);
      } catch (err: unknown) {
        console.error('Erro ao carregar contexto do contrato:', err);
        setError(
          getApiErrorMessage(
            err,
            'Erro ao carregar os dados do contrato. Verifique suas permissões.'
          )
        );
      } finally {
        setIsLoading(false);
      }
    };

    if (contractId) {
      void fetchContractData();
    }
  }, [contractId]);

  return (
    <ContractContext.Provider value={{ contract, role, isLoading, error }}>
      {children}
    </ContractContext.Provider>
  );
};

// eslint-disable-next-line react-refresh/only-export-components -- hook do contexto co-locado ao provider
export const useContract = (): ContractContextData => {
  const context = useContext(ContractContext);
  if (Object.keys(context).length === 0) {
    throw new Error('useContract deve ser usado dentro de um ContractProvider');
  }
  return context;
};
