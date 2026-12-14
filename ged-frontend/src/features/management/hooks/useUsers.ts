import { useState, useCallback } from 'react';
import { managementService } from '../services/management.service';
import type { ContractUser, UserInviteInput } from '../types/management.types';
import { getApiErrorMessage } from '../../../lib/errors';

/**
 * Hook customizado para gerenciar o ciclo de vida dos usuários
 * (membros) de um contrato (tenant).
 *
 * Encapsula: fetch, invite e loading states,
 * delegando as chamadas HTTP ao managementService.
 */
export function useUsers(contractId: number) {
  const [users, setUsers] = useState<ContractUser[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchUsers = useCallback(async () => {
    if (!contractId) return;
    setIsLoading(true);
    setError(null);
    try {
      const data = await managementService.listUsers(contractId);
      setUsers(data);
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, 'Erro ao carregar usuários.'));
    } finally {
      setIsLoading(false);
    }
  }, [contractId]);

  const inviteUser = useCallback(
    async (inviteData: UserInviteInput) => {
      setIsLoading(true);
      setError(null);
      try {
        const created = await managementService.inviteUser(contractId, inviteData);
        setUsers((prev) => [created, ...prev]);
        return created;
      } catch (err: unknown) {
        const msg = getApiErrorMessage(err, 'Erro ao convidar usuário.');
        setError(msg);
        throw new Error(msg, { cause: err });
      } finally {
        setIsLoading(false);
      }
    },
    [contractId]
  );

  return {
    users,
    isLoading,
    error,
    fetchUsers,
    inviteUser,
  };
}
