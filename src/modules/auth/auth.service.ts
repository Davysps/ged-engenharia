import bcrypt from 'bcrypt';
import { prisma } from '../../prisma';
import { getMailProvider, generateInvitationToken, type MailMessage } from '../../lib/mail/mailProvider';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  createRefreshToken,
  hashToken,
  signAccessToken,
} from '../../lib/auth/tokens';

export class InvalidCredentialsError extends Error {
  constructor() {
    super('Credenciais inválidas.');
    this.name = 'InvalidCredentialsError';
  }
}

export class InvalidRefreshTokenError extends Error {
  constructor() {
    super('Sessão inválida ou expirada. Faça login novamente.');
    this.name = 'InvalidRefreshTokenError';
  }
}

export class InvalidPasswordResetTokenError extends Error {
  constructor() {
    super('Link de redefinição inválido ou expirado.');
    this.name = 'InvalidPasswordResetTokenError';
  }
}

export const PASSWORD_RESET_TTL_MINUTES = 60;

export interface AuthUser {
  id: number;
  nome: string;
  email: string;
  role: string;
  isClient: boolean;
}

export interface LoginResult {
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
  user: AuthUser;
}

export interface SessionMetadata {
  userAgent?: string | null;
  ipAddress?: string | null;
}

function toAuthUser(user: {
  id: number;
  nome: string;
  email: string;
  globalRole: string;
  isClient: boolean;
}): AuthUser {
  return {
    id: user.id,
    nome: user.nome,
    email: user.email,
    role: user.globalRole,
    isClient: user.isClient,
  };
}

export class AuthService {
  /** Valida credenciais e abre uma sessão (access + refresh rotativo). */
  static async login(email: string, senha: string, meta: SessionMetadata = {}): Promise<LoginResult> {
    const user = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });
    if (!user) throw new InvalidCredentialsError();

    let isPasswordValid = false;
    try {
      isPasswordValid = await bcrypt.compare(senha, user.senhaHash);
    } catch {
      // Hash legado/inválido não deve virar 500; apenas credencial inválida.
    }
    if (!isPasswordValid) throw new InvalidCredentialsError();

    const { token: accessToken, expiresIn } = signAccessToken({
      userId: user.id,
      globalRole: user.globalRole,
    });
    const refresh = createRefreshToken();

    await prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: refresh.tokenHash,
        expiresAt: refresh.expiresAt,
        userAgent: meta.userAgent ?? null,
        ipAddress: meta.ipAddress ?? null,
      },
    });

    return {
      accessToken,
      expiresIn,
      refreshToken: refresh.token,
      user: toAuthUser(user),
    };
  }

  /**
   * Rotaciona o refresh token. Reutilização de token já revogado revoga todas
   * as sessões do usuário (possível roubo de token).
   */
  static async rotateRefreshToken(rawToken: string): Promise<{
    accessToken: string;
    expiresIn: number;
    refreshToken: string;
  }> {
    const tokenHash = hashToken(rawToken);
    const stored = await prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: { select: { id: true, globalRole: true } } },
    });

    if (!stored) throw new InvalidRefreshTokenError();

    if (stored.revokedAt) {
      await prisma.refreshToken.updateMany({
        where: { userId: stored.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      throw new InvalidRefreshTokenError();
    }

    if (stored.expiresAt.getTime() <= Date.now()) {
      await prisma.refreshToken.update({
        where: { id: stored.id },
        data: { revokedAt: new Date() },
      });
      throw new InvalidRefreshTokenError();
    }

    const next = createRefreshToken();

    await prisma.$transaction([
      prisma.refreshToken.update({
        where: { id: stored.id },
        data: { revokedAt: new Date(), replacedByHash: next.tokenHash },
      }),
      prisma.refreshToken.create({
        data: {
          userId: stored.userId,
          tokenHash: next.tokenHash,
          expiresAt: next.expiresAt,
        },
      }),
    ]);

    const { token: accessToken, expiresIn } = signAccessToken({
      userId: stored.user.id,
      globalRole: stored.user.globalRole,
    });

    return { accessToken, expiresIn, refreshToken: next.token };
  }

  /** Revoga a sessão atual (idempotente). */
  static async logout(rawToken: string | null): Promise<void> {
    if (!rawToken) return;
    await prisma.refreshToken.updateMany({
      where: { tokenHash: hashToken(rawToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /**
   * Cria token de reset e envia e-mail. Resposta é sempre neutra no controller
   * para não revelar se o e-mail existe (anti-enumeração).
   */
  static async requestPasswordReset(email: string): Promise<void> {
    const normalized = email.trim().toLowerCase();
    const user = await prisma.user.findUnique({
      where: { email: normalized },
      select: { id: true, nome: true, email: true },
    });
    if (!user) return;

    // Invalida tokens anteriores não usados.
    await prisma.passwordResetToken.updateMany({
      where: { userId: user.id, usedAt: null },
      data: { usedAt: new Date() },
    });

    const { token, tokenHash } = generateInvitationToken();
    await prisma.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash,
        expiresAt: new Date(Date.now() + PASSWORD_RESET_TTL_MINUTES * 60 * 1000),
      },
    });

    const appUrl = process.env.APP_URL ?? 'http://localhost:5173';
    const resetUrl = `${appUrl}/redefinir-senha/${token}`;

    try {
      const mail = getMailProvider();
      if (mail.name !== 'noop') {
        await mail.send(this.buildPasswordResetMail(user.nome, user.email, resetUrl));
      }
    } catch (error) {
      console.error('[Auth] Falha ao enviar e-mail de redefinição de senha:', error);
      // Não propaga: evita revelar existência do e-mail por erro de SMTP.
    }
  }

  /**
   * Consome o token de reset: troca a senha, invalida o token e revoga todas as
   * sessões do usuário (força novo login em todos os dispositivos).
   */
  static async resetPassword(rawToken: string, novaSenha: string): Promise<void> {
    const tokenHash = hashToken(rawToken);
    const stored = await prisma.passwordResetToken.findUnique({
      where: { tokenHash },
      select: { id: true, userId: true, usedAt: true, expiresAt: true },
    });

    if (!stored || stored.usedAt || stored.expiresAt.getTime() <= Date.now()) {
      throw new InvalidPasswordResetTokenError();
    }

    const senhaHash = await bcrypt.hash(novaSenha, 12);

    await prisma.$transaction([
      prisma.user.update({ where: { id: stored.userId }, data: { senhaHash } }),
      prisma.passwordResetToken.update({
        where: { id: stored.id },
        data: { usedAt: new Date() },
      }),
      prisma.refreshToken.updateMany({
        where: { userId: stored.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
  }

  private static buildPasswordResetMail(nome: string, email: string, resetUrl: string): MailMessage {
    const subject = 'Redefinição de senha — Bramen Docs';
    const text = `Olá, ${nome}.\n\nRecebemos um pedido de redefinição de senha da sua conta (${email}) no Bramen Docs.\n\nAcesse o link para definir uma nova senha:\n${resetUrl}\n\nO link expira em ${PASSWORD_RESET_TTL_MINUTES} minutos e só pode ser usado uma vez.\n\nSe você não solicitou, ignore este e-mail — sua senha atual continua válida.\n\n— Equipe Bramen Tech`;
    const html = `
<!doctype html>
<html lang="pt-BR">
  <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; line-height: 1.6; color: #1f2937;">
    <div style="max-width: 600px; margin: 0 auto; padding: 24px;">
      <h1 style="color: #1e40af;">Redefinição de senha</h1>
      <p>Olá, ${nome}.</p>
      <p>Recebemos um pedido de redefinição de senha da sua conta (<strong>${email}</strong>) no Bramen Docs.</p>
      <p style="text-align: center; margin: 32px 0;">
        <a href="${resetUrl}" style="background: #1e40af; color: white; padding: 14px 28px; border-radius: 8px; text-decoration: none; font-weight: 600;">
          Definir nova senha
        </a>
      </p>
      <p style="color: #6b7280; font-size: 14px;">
        O link expira em ${PASSWORD_RESET_TTL_MINUTES} minutos e só pode ser usado uma vez.
      </p>
      <p style="color: #9ca3af; font-size: 12px; margin-top: 32px;">
        Se você não solicitou, ignore este e-mail — sua senha atual continua válida.<br>
        — Equipe Bramen Tech
      </p>
    </div>
  </body>
</html>
`;
    return { to: email, subject, text, html };
  }
}

export const ACCESS_TOKEN_EXPIRES_IN = ACCESS_TOKEN_TTL_SECONDS;
