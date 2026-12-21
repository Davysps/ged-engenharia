import type {
  SupersededRevisionInput,
  Transmittal,
  TransmittalRecipient,
  TransmittalRecipientInput,
  TransmittalRecipientStatus,
  TransmittalRecipientType,
} from '../services/transmittal.service';

export interface RecipientDraft {
  nome: string;
  email: string;
  organizacao: string;
  tipo: TransmittalRecipientType;
}

export const EMPTY_RECIPIENT_DRAFT: RecipientDraft = {
  nome: '',
  email: '',
  organizacao: '',
  tipo: 'EXTERNO',
};

export interface RecipientSummary {
  total: number;
  confirmado: number;
  pendente: number;
  expirado: number;
  revogado: number;
}

const RECIPIENT_STATUS_LABELS: Record<TransmittalRecipientStatus, string> = {
  PENDENTE: 'Pendente',
  CONFIRMADO: 'Confirmado',
  EXPIRADO: 'Expirado',
  REVOGADO: 'Revogado',
};

export function recipientStatusLabel(status: TransmittalRecipientStatus): string {
  return RECIPIENT_STATUS_LABELS[status] ?? status;
}

const DISTRIBUTION_ACTION_LABELS: Record<string, string> = {
  CREATED: 'GRD emitida',
  VIEWED: 'Link visualizado',
  ACKNOWLEDGED: 'Recebimento confirmado',
  EXPIRED: 'Link expirado',
  SUPERSEDED: 'GRD substituída',
  WORKER_COMPLETED: 'Capa e pacote gerados',
  WORKER_FAILED: 'Falha no processamento',
};

export function distributionActionLabel(action: string): string {
  return DISTRIBUTION_ACTION_LABELS[action] ?? action;
}

export function summarizeRecipients(recipients: TransmittalRecipient[] | null | undefined): RecipientSummary {
  const summary: RecipientSummary = {
    total: 0,
    confirmado: 0,
    pendente: 0,
    expirado: 0,
    revogado: 0,
  };
  for (const recipient of recipients ?? []) {
    summary.total += 1;
    if (recipient.status === 'CONFIRMADO') summary.confirmado += 1;
    else if (recipient.status === 'PENDENTE') summary.pendente += 1;
    else if (recipient.status === 'EXPIRADO') summary.expirado += 1;
    else if (recipient.status === 'REVOGADO') summary.revogado += 1;
  }
  return summary;
}

/**
 * Converte os rascunhos do formulário em payload de destinatários.
 * Linhas totalmente vazias são ignoradas; qualquer linha parcialmente
 * preenchida sem nome é rejeitada com mensagem legível.
 */
export function buildRecipientsPayload(
  drafts: RecipientDraft[]
): { recipients: TransmittalRecipientInput[]; error: string | null } {
  const recipients: TransmittalRecipientInput[] = [];
  for (let index = 0; index < drafts.length; index++) {
    const draft = drafts[index];
    const nome = draft.nome.trim();
    const email = draft.email.trim();
    const organizacao = draft.organizacao.trim();
    if (!nome && !email && !organizacao) continue;
    if (!nome) {
      return {
        recipients: [],
        error: `Informe o nome do destinatário na linha ${index + 1}.`,
      };
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return {
        recipients: [],
        error: `E-mail inválido na linha ${index + 1}.`,
      };
    }
    recipients.push({
      nome,
      email: email || null,
      organizacao: organizacao || null,
      tipo: draft.tipo,
    });
  }
  return { recipients, error: null };
}

export function buildSupersededRevisionsPayload(
  selection: Record<number, string | number | '' | null | undefined>
): SupersededRevisionInput[] {
  return Object.entries(selection)
    .map(([revisionId, supersededRevisionId]) => ({
      revisionId: Number(revisionId),
      supersededRevisionId: Number(supersededRevisionId),
    }))
    .filter(
      (pair) =>
        Number.isInteger(pair.revisionId) &&
        Number.isInteger(pair.supersededRevisionId) &&
        pair.supersededRevisionId > 0 &&
        pair.revisionId !== pair.supersededRevisionId
    );
}

/** Converte datetime-local (sem timezone) em ISO 8601; vazio/inválido vira null. */
export function parseLocalDateTimeToIso(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

export function formatGrdDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function getSupersedableTransmittals(transmittals: Transmittal[]): Transmittal[] {
  return transmittals.filter(
    (transmittal) => (transmittal.supersededByTransmittals?.length ?? 0) === 0
  );
}

export function shortSnapshotHash(hash: string | null | undefined): string {
  if (!hash) return '—';
  if (hash.length <= 16) return hash;
  return `${hash.slice(0, 10)}…${hash.slice(-6)}`;
}
