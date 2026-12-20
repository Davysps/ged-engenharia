import { prisma } from '../../prisma';
import { getMailProvider, generateInvitationToken, type MailMessage } from '../../lib/mail/mailProvider';
import type { ClientRole, Prisma, InvitationStatus } from '@prisma/client';
import { createHash } from 'node:crypto';
import { runWithTenant } from '../../lib/tenantContext';
import {
  findUserMembershipInfoByEmail,
  resolveClientInvitationOrganizationId,
  userHasOrganizationMembership,
} from '../../lib/db/adminBootstrap';

export class ClientInvitationNotFoundError extends Error {
  constructor() {
    super('Convite não encontrado ou já processado.');
    this.name = 'ClientInvitationNotFoundError';
  }
}

export class InvitedClientNotFoundError extends Error {
  constructor() {
    super('Cliente não encontrado nesta organização.');
    this.name = 'InvitedClientNotFoundError';
  }
}

export class ClientInvitationExpiredError extends Error {
  constructor() {
    super('Convite expirado.');
    this.name = 'ClientInvitationExpiredError';
  }
}

export class ClientInvitationAlreadyAcceptedError extends Error {
  constructor() {
    super('Convite já foi aceito.');
    this.name = 'ClientInvitationAlreadyAcceptedError';
  }
}

export class ClientMemberAlreadyExistsError extends Error {
  constructor() {
    super('Este usuário já é membro do portal deste cliente.');
    this.name = 'ClientMemberAlreadyExistsError';
  }
}

export class InternalUserCannotBeClientError extends Error {
  constructor() {
    super('Usuários internos da organização não podem acessar o portal do cliente.');
    this.name = 'InternalUserCannotBeClientError';
  }
}

export interface CreateInvitationInput {
  email: string;
  role?: ClientRole;
  nome?: string | null | undefined;
}

export interface AcceptInvitationInput {
  nome: string;
  senha: string;
}

export interface InvitationPreview {
  id: number;
  email: string;
  role: ClientRole;
  status: InvitationStatus;
  expiresAt: Date;
  client: { id: number; nome: string; cnpj: string | null };
  organization: { id: number; nome: string; slug: string };
}

export interface CreatedInvitationResult {
  invitation: {
    id: number;
    email: string;
    role: ClientRole;
    status: InvitationStatus;
    expiresAt: Date;
  };
  inviteUrl: string;
  emailSent: boolean;
}

export class ClientInvitationService {
  static INVITE_TTL_DAYS = 7;

  static getAppUrl(): string {
    return process.env.APP_URL ?? 'http://localhost:5173';
  }

  /**
   * Cria um convite para o portal do cliente.
   * Revoga convites PENDING existentes para o mesmo e-mail/cliente.
   * Tenta enviar e-mail (não falha se falhar).
   */
  static async createInvitation(
    organizationId: number,
    clientId: number,
    invitedByUserId: number,
    input: CreateInvitationInput
  ): Promise<CreatedInvitationResult> {
    return runWithTenant({ organizationId }, async () => {
      // Valida cliente na organização
      const client = await prisma.client.findFirst({
        where: { id: clientId, organizationId },
        select: { id: true, nome: true, organizationId: true, organization: { select: { id: true, nome: true, slug: true } } },
      });
      if (!client) throw new InvitedClientNotFoundError();

      const normalizedEmail = input.email.trim().toLowerCase();

      // Verifica se o e-mail já é membro
      const existingMember = await prisma.clientMembership.findFirst({
        where: { clientId, user: { email: normalizedEmail } },
        select: { userId: true },
      });
      if (existingMember) throw new ClientMemberAlreadyExistsError();

      // Usuário interno da consultoria não pode ser convidado para o portal.
      // Checagem global (qualquer organização) via bootstrap privilegiado.
      const internalUser = await findUserMembershipInfoByEmail(normalizedEmail);
      if (internalUser?.hasOrganizationMembership) throw new InternalUserCannotBeClientError();

      // Revoga convites pendentes anteriores para o mesmo e-mail/cliente
      await prisma.clientInvitation.updateMany({
        where: { clientId, email: normalizedEmail, status: 'PENDING' },
        data: { status: 'REVOKED' },
      });

      // Gera token + hash
      const { token, tokenHash } = generateInvitationToken();
      const expiresAt = new Date(Date.now() + this.INVITE_TTL_DAYS * 24 * 60 * 60 * 1000);

      const invitation = await prisma.clientInvitation.create({
        data: {
          clientId,
          email: normalizedEmail,
          role: input.role ?? 'CLIENT_VIEWER',
          tokenHash,
          expiresAt,
          invitedByUserId,
        },
        select: { id: true, email: true, role: true, status: true, expiresAt: true },
      });

      const inviteUrl = `${this.getAppUrl()}/convite/${token}`;

      // Tenta enviar e-mail (não bloqueia se falhar)
      let emailSent = false;
      try {
        const mail = getMailProvider();
        // NoopMailProvider apenas loga; se for outro provedor, envia de verdade.
        if (mail.name !== 'noop') {
          const message = this.buildInvitationMail(client.nome, client.organization.nome, normalizedEmail, inviteUrl);
          await mail.send(message);
          emailSent = true;
        }
      } catch (err) {
        console.error('[ClientInvitation] Falha ao enviar e-mail de convite:', err);
        // Não falha a criação do convite; o admin recebe o link na resposta.
      }

      return { invitation, inviteUrl, emailSent };
    });
  }

  private static buildInvitationMail(
    clientName: string,
    orgName: string,
    email: string,
    inviteUrl: string
  ): MailMessage {
    const subject = `Convite para o portal do cliente ${clientName} — ${orgName}`;
    const text = `Olá,\n\nVocê foi convidado a acessar o portal do cliente "${clientName}" da organização "${orgName}".\n\nClique no link abaixo para aceitar o convite e definir sua senha:\n${inviteUrl}\n\nEste link expira em ${this.INVITE_TTL_DAYS} dias.\n\nSe você não solicitou este convite, pode ignorar este e-mail.\n\n— Equipe ${orgName}`;
    const html = `
<!doctype html>
<html lang="pt-BR">
  <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; line-height: 1.6; color: #1f2937;">
    <div style="max-width: 600px; margin: 0 auto; padding: 24px;">
      <h1 style="color: #1e40af;">Convite para o portal do cliente</h1>
      <p>Olá,</p>
      <p>Você foi convidado a acessar o portal do cliente <strong>${clientName}</strong> da organização <strong>${orgName}</strong>.</p>
      <p style="text-align: center; margin: 32px 0;">
        <a href="${inviteUrl}" style="background: #1e40af; color: white; padding: 14px 28px; border-radius: 8px; text-decoration: none; font-weight: 600;">
          Aceitar convite e definir senha
        </a>
      </p>
      <p style="color: #6b7280; font-size: 14px;">
        Este link expira em ${this.INVITE_TTL_DAYS} dias.
      </p>
      <p style="color: #9ca3af; font-size: 12px; margin-top: 32px;">
        Se você não solicitou este convite, pode ignorar este e-mail.<br>
        — Equipe ${orgName}
      </p>
    </div>
  </body>
</html>
`;
    return { to: email, subject, text, html };
  }

  /**
   * Retorna dados públicos do convite (sem expor token/hash) para a página de aceite.
   */
  static async preview(token: string): Promise<InvitationPreview> {
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const organizationId = await resolveClientInvitationOrganizationId(tokenHash);
    if (organizationId === null) throw new ClientInvitationNotFoundError();

    const invitation = await runWithTenant({ organizationId }, () =>
      prisma.clientInvitation.findUnique({
        where: { tokenHash },
        select: {
          id: true,
          email: true,
          role: true,
          status: true,
          expiresAt: true,
          client: {
            select: {
              id: true,
              nome: true,
              cnpj: true,
              organization: { select: { id: true, nome: true, slug: true } },
            },
          },
        },
      })
    );

    if (!invitation) throw new ClientInvitationNotFoundError();

    return {
      id: invitation.id,
      email: invitation.email,
      role: invitation.role,
      status: invitation.status,
      expiresAt: invitation.expiresAt,
      client: invitation.client,
      organization: invitation.client.organization,
    };
  }

  /**
   * Aceita o convite: cria/atualiza usuário, vincula ao cliente, marca convite como aceito.
   */
  static async accept(
    token: string,
    input: AcceptInvitationInput,
    senhaHash: string
  ): Promise<{ user: { id: number; nome: string; email: string; isClient: boolean } }> {
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const organizationId = await resolveClientInvitationOrganizationId(tokenHash);
    if (organizationId === null) throw new ClientInvitationNotFoundError();

    return runWithTenant({ organizationId }, async () => {
      const invitation = await prisma.clientInvitation.findUnique({
        where: { tokenHash },
        select: {
          id: true,
          clientId: true,
          email: true,
          role: true,
          status: true,
          expiresAt: true,
        },
      });

      if (!invitation) throw new ClientInvitationNotFoundError();
      if (invitation.status !== 'PENDING') throw new ClientInvitationAlreadyAcceptedError();
      if (invitation.expiresAt < new Date()) throw new ClientInvitationExpiredError();

      let user = await prisma.user.findUnique({
        where: { email: invitation.email },
        select: { id: true, nome: true, email: true, isClient: true, senhaHash: true },
      });

      let userId: number;

      if (user) {
        // Usuário interno (em qualquer organização) não pode virar cliente
        if (await userHasOrganizationMembership(user.id)) throw new InternalUserCannotBeClientError();

        userId = user.id;

        // Se não é cliente, marca como cliente e atualiza nome/senha se fornecidos
        if (!user.isClient) {
          await prisma.user.update({
            where: { id: user.id },
            data: {
              isClient: true,
              nome: input.nome ?? user.nome,
              senhaHash,
            },
          });
        }
        // Se já é cliente, apenas garante a membership (o nome/senha não mudam via convite)
      } else {
        // Cria novo usuário externo
        const created = await prisma.user.create({
          data: {
            nome: input.nome,
            email: invitation.email,
            senhaHash,
            isClient: true,
          },
          select: { id: true },
        });
        userId = created.id;
      }

      // Cria/atualiza a membership no cliente
      await prisma.clientMembership.upsert({
        where: { clientId_userId: { clientId: invitation.clientId, userId } },
        update: { role: invitation.role },
        create: { clientId: invitation.clientId, userId, role: invitation.role },
      });

      // Marca convite como aceito
      await prisma.clientInvitation.update({
        where: { id: invitation.id },
        data: { status: 'ACCEPTED', acceptedAt: new Date() },
      });

      const finalUser = await prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: { id: true, nome: true, email: true, isClient: true },
      });

      return { user: finalUser };
    });
  }
}
