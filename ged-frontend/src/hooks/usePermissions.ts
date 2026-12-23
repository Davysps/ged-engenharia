import { useAuth } from '../contexts/AuthContext';
import { useContract } from '../contexts/ContractContext';
import type { ApprovalStage } from '../types/prisma-types';

/**
 * Hook de PermissÃµes (RBAC) â€” Etapa 2.6
 *
 * Consome o usuÃ¡rio autenticado + o papel dele no contrato ativo e expÃµe
 * funÃ§Ãµes auxiliares para restringir a interface de forma condicional.
 *
 * Papeis reais de engenharia:
 *   GESTOR        â†’ acesso total (cria, aprova e gerencia)
 *   COORDENADOR   â†’ acesso total (cria, aprova e gerencia)
 *   ENGENHEIRO    â†’ nÃ£o cria documentos; vizualiza, aponta horas e decide
 *                   tecnicamente (VerificaÃ§Ã£o) nos documentos atribuÃ­dos
 *   PLANEJADOR    â†’ foco em Planejamento e Pacotes de Trabalho; nÃ£o aprova
 *                   documento tÃ©cnico
 *   LEITOR        â†’ somente visualiza / baixa
 */
export function usePermissions() {
  const { user } = useAuth();
  const { role, contract } = useContract();

  const isClient = user?.isClient ?? false;

  // â”€â”€ Documentos â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const canCreateDocument = role === 'GESTOR' || role === 'COORDENADOR';
  const canUploadRevision = canCreateDocument;

  // ENGENHEIRO decide tecnicamente (VerificaÃ§Ã£o); GESTOR/COORDENADOR decidem tudo.
  const canApproveDocument =
    role === 'GESTOR' || role === 'COORDENADOR' || role === 'ENGENHEIRO';

  // â”€â”€ GRD / Transmittals â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const canEmitTransmittal = role === 'GESTOR' || role === 'COORDENADOR';

  // â”€â”€ Planejamento e GestÃ£o â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const canManagePlanning =
    role === 'GESTOR' || role === 'COORDENADOR' || role === 'PLANEJADOR';
  const canManageUsers = role === 'GESTOR';
  const canManageWorkPackages = role === 'GESTOR' || role === 'COORDENADOR';

  // Fase 6.4: colaboracao interna (comentarios/presenca) - membros internos do contrato
  const canCollaborate = !isClient && ['GESTOR', 'COORDENADOR', 'ENGENHEIRO', 'PLANEJADOR', 'DOC_CONTROL'].includes(role ?? '');

  // â”€â”€ AprovaÃ§Ãµes â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const canViewApprovals = canApproveDocument;

  /**
   * DecisÃ£o por estÃ¡gio da MÃ¡quina de Estados de Engenharia:
   *   VERIFICACAO â†’ Time interno (ENGENHEIRO/GESTOR/COORDENADOR)
   *   APROVACAO   â†’ CoordenaÃ§Ã£o (GESTOR/COORDENADOR apenas)
   *   CLIENTE     â†’ Atores externos (isClient) apenas
   */
  const canDecideAtStage = (stage?: ApprovalStage | null): boolean => {
    if (isClient) return stage === 'CLIENTE';
    if (stage === 'CLIENTE') return false;
    if (stage === 'APROVACAO') return role === 'GESTOR' || role === 'COORDENADOR';
    return canApproveDocument; // VERIFICACAO
  };

  return {
    role,
    contract,
    isClient,
    canCreateDocument,
    canUploadRevision,
    canApproveDocument,
    canEmitTransmittal,
    canManagePlanning,
    canManageUsers,
    canManageWorkPackages,
    canViewApprovals,
    canCollaborate,
    canDecideAtStage,
  };
}
