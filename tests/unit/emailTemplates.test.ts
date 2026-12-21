import { describe, expect, it } from 'vitest';
import {
  buildClientDecisionEmail,
  buildGrdAcknowledgmentEmail,
  buildInvitationEmail,
  buildPendingClientApprovalEmail,
  escapeHtml,
} from '../../src/lib/mail/emailTemplates';

describe('Templates de e-mail transacional (Fase 4.4)', () => {
  it('escapa caracteres HTML para evitar injeção nos e-mails', () => {
    expect(escapeHtml(`<script>alert("x")</script> & 'a'`)).toBe(
      '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;a&#39;'
    );
  });

  it('convite inclui link e TTL no texto e no HTML', () => {
    const email = buildInvitationEmail({
      clientName: 'Cliente <A>',
      organizationName: 'Org & B',
      inviteUrl: 'https://app.exemplo.com/convite/abc',
      ttlDays: 7,
    });
    expect(email.subject).toContain('Cliente <A>');
    expect(email.text).toContain('https://app.exemplo.com/convite/abc');
    expect(email.text).toContain('7 dias');
    expect(email.html).toContain('Cliente &lt;A&gt;');
    expect(email.html).toContain('Org &amp; B');
    expect(email.html).toContain('https://app.exemplo.com/convite/abc');
    expect(email.html).not.toContain('<A>');
  });

  it('confirmação de GRD inclui código, link e prazo quando informado', () => {
    const dueAt = new Date('2026-12-31T12:00:00.000Z');
    const email = buildGrdAcknowledgmentEmail({
      recipientName: 'Fulano <b>',
      transmittalCode: 'GRD-0001',
      transmittalSubject: 'Emissão <final>',
      contractName: 'Contrato X',
      acknowledgmentUrl: 'https://app.exemplo.com/grd/confirmar/token',
      dueAt,
    });
    expect(email.subject).toBe('GRD GRD-0001 — confirmação de recebimento');
    expect(email.text).toContain('https://app.exemplo.com/grd/confirmar/token');
    expect(email.text).toContain(dueAt.toISOString());
    expect(email.html).toContain('Fulano &lt;b&gt;');
    expect(email.html).toContain('Emissão &lt;final&gt;');
    expect(email.html).toContain(dueAt.toISOString());

    const withoutDue = buildGrdAcknowledgmentEmail({
      recipientName: 'Fulano',
      transmittalCode: 'GRD-0002',
      transmittalSubject: 'Sem prazo',
      contractName: 'Contrato X',
      acknowledgmentUrl: 'https://app.exemplo.com/grd/confirmar/token2',
    });
    expect(withoutDue.text).not.toContain('Prazo para confirmação');
    expect(withoutDue.html).not.toContain('Prazo para confirmação');
  });

  it('pendência de análise lista documentos e usa fallback quando lote vazio', () => {
    const email = buildPendingClientApprovalEmail({
      recipientName: 'Revisor',
      contractName: 'Contrato X',
      transmittalCode: 'GRD-0003',
      documentCodes: ['DOC-1', 'DOC-2'],
      portalUrl: 'https://app.exemplo.com/portal',
    });
    expect(email.subject).toContain('Documentos aguardando sua análise');
    expect(email.text).toContain('DOC-1, DOC-2');
    expect(email.html).toContain('DOC-1, DOC-2');

    const empty = buildPendingClientApprovalEmail({
      recipientName: 'Revisor',
      contractName: 'Contrato X',
      transmittalCode: 'GRD-0004',
      documentCodes: [],
      portalUrl: 'https://app.exemplo.com/portal',
    });
    expect(empty.text).toContain('documentos do lote');
  });

  it('decisão do cliente informa documento, revisão e status', () => {
    const email = buildClientDecisionEmail({
      recipientName: 'Gestor',
      contractName: 'Contrato X',
      documentCode: 'DOC-9',
      revisionLabel: 'R1',
      status: 'APROVADO',
      portalUrl: 'https://app.exemplo.com/portal',
    });
    expect(email.subject).toBe('Análise do cliente concluída — DOC-9 R1');
    expect(email.text).toContain('APROVADO');
    expect(email.html).toContain('<strong>APROVADO</strong>');
    expect(email.html).toContain('https://app.exemplo.com/portal');
  });
});
