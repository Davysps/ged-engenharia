import type { MailMessage } from './mailProvider';

/** Escapa texto para interpolação segura em HTML de e-mail. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

interface EmailContent {
  subject: string;
  text: string;
  html: string;
}

function wrapHtml(title: string, bodyHtml: string): string {
  return `<!doctype html>
<html lang="pt-BR">
  <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; line-height: 1.6; color: #1f2937;">
    <div style="max-width: 600px; margin: 0 auto; padding: 24px;">
      <h1 style="color: #1e40af; font-size: 20px;">${escapeHtml(title)}</h1>
      ${bodyHtml}
      <p style="color: #9ca3af; font-size: 12px; margin-top: 32px;">— Bramen Docs</p>
    </div>
  </body>
</html>`;
}

export function buildInvitationEmail(params: {
  clientName: string;
  organizationName: string;
  inviteUrl: string;
  ttlDays: number;
}): EmailContent {
  const { clientName, organizationName, inviteUrl, ttlDays } = params;
  const subject = `Convite para o portal do cliente ${clientName} — ${organizationName}`;
  const text = `Olá,

Você foi convidado a acessar o portal do cliente "${clientName}" da organização "${organizationName}".

Clique no link abaixo para aceitar o convite e definir sua senha:
${inviteUrl}

Este link expira em ${ttlDays} dias.

Se você não solicitou este convite, pode ignorar este e-mail.

— Equipe ${organizationName}`;
  const html = wrapHtml(
    'Convite para o portal do cliente',
    `<p>Olá,</p>
      <p>Você foi convidado a acessar o portal do cliente <strong>${escapeHtml(clientName)}</strong> da organização <strong>${escapeHtml(organizationName)}</strong>.</p>
      <p style="text-align: center; margin: 32px 0;">
        <a href="${escapeHtml(inviteUrl)}" style="background: #1e40af; color: white; padding: 14px 28px; border-radius: 8px; text-decoration: none; font-weight: 600;">
          Aceitar convite e definir senha
        </a>
      </p>
      <p style="color: #6b7280; font-size: 14px;">Este link expira em ${ttlDays} dias.</p>`
  );
  return { subject, text, html };
}

export function buildGrdAcknowledgmentEmail(params: {
  recipientName: string;
  transmittalCode: string;
  transmittalSubject: string;
  contractName: string;
  acknowledgmentUrl: string;
  dueAt?: Date | null;
}): EmailContent {
  const { recipientName, transmittalCode, transmittalSubject, contractName, acknowledgmentUrl, dueAt } =
    params;
  const dueLine = dueAt ? `\nPrazo para confirmação: ${dueAt.toISOString()}` : '';
  const subject = `GRD ${transmittalCode} — confirmação de recebimento`;
  const text = `Olá ${recipientName},

Foi emitida a Guia de Remessa ${transmittalCode} (${transmittalSubject}) do contrato ${contractName}.
Confirme o recebimento pelo link abaixo (não é necessário login):
${acknowledgmentUrl}${dueLine}

— Bramen Docs`;
  const html = wrapHtml(
    `GRD ${transmittalCode} — confirmação de recebimento`,
    `<p>Olá ${escapeHtml(recipientName)},</p>
      <p>Foi emitida a Guia de Remessa <strong>${escapeHtml(transmittalCode)}</strong> (${escapeHtml(transmittalSubject)}) do contrato <strong>${escapeHtml(contractName)}</strong>.</p>
      <p style="text-align: center; margin: 32px 0;">
        <a href="${escapeHtml(acknowledgmentUrl)}" style="background: #1e40af; color: white; padding: 14px 28px; border-radius: 8px; text-decoration: none; font-weight: 600;">
          Confirmar recebimento
        </a>
      </p>
      ${dueAt ? `<p style="color: #6b7280; font-size: 14px;">Prazo para confirmação: ${escapeHtml(dueAt.toISOString())}</p>` : ''}`
  );
  return { subject, text, html };
}

export function buildPendingClientApprovalEmail(params: {
  recipientName: string;
  contractName: string;
  transmittalCode: string;
  documentCodes: string[];
  portalUrl: string;
}): EmailContent {
  const { recipientName, contractName, transmittalCode, documentCodes, portalUrl } = params;
  const docs = documentCodes.length > 0 ? documentCodes.join(', ') : 'documentos do lote';
  const subject = `Documentos aguardando sua análise — ${contractName}`;
  const text = `Olá ${recipientName},

A GRD ${transmittalCode} do contrato ${contractName} foi emitida e os documentos abaixo aguardam sua análise no portal do cliente:
${docs}

Acesse o portal:
${portalUrl}

— Bramen Docs`;
  const html = wrapHtml(
    'Documentos aguardando sua análise',
    `<p>Olá ${escapeHtml(recipientName)},</p>
      <p>A GRD <strong>${escapeHtml(transmittalCode)}</strong> do contrato <strong>${escapeHtml(contractName)}</strong> foi emitida e os documentos abaixo aguardam sua análise no portal do cliente:</p>
      <p><strong>${escapeHtml(docs)}</strong></p>
      <p style="text-align: center; margin: 32px 0;">
        <a href="${escapeHtml(portalUrl)}" style="background: #1e40af; color: white; padding: 14px 28px; border-radius: 8px; text-decoration: none; font-weight: 600;">
          Abrir portal do cliente
        </a>
      </p>`
  );
  return { subject, text, html };
}

export function buildClientDecisionEmail(params: {
  recipientName: string;
  contractName: string;
  documentCode: string;
  revisionLabel: string;
  status: string;
  portalUrl: string;
}): EmailContent {
  const { recipientName, contractName, documentCode, revisionLabel, status, portalUrl } = params;
  const subject = `Análise do cliente concluída — ${documentCode} ${revisionLabel}`;
  const text = `Olá ${recipientName},

O cliente concluiu a análise do documento ${documentCode} (${revisionLabel}) do contrato ${contractName} com o status ${status}.

Consulte os detalhes:
${portalUrl}

— Bramen Docs`;
  const html = wrapHtml(
    'Análise do cliente concluída',
    `<p>Olá ${escapeHtml(recipientName)},</p>
      <p>O cliente concluiu a análise do documento <strong>${escapeHtml(documentCode)}</strong> (${escapeHtml(revisionLabel)}) do contrato <strong>${escapeHtml(contractName)}</strong> com o status <strong>${escapeHtml(status)}</strong>.</p>
      <p style="text-align: center; margin: 32px 0;">
        <a href="${escapeHtml(portalUrl)}" style="background: #1e40af; color: white; padding: 14px 28px; border-radius: 8px; text-decoration: none; font-weight: 600;">
          Abrir documento
        </a>
      </p>`
  );
  return { subject, text, html };
}

export type { EmailContent, MailMessage };
