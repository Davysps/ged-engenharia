import { Request, Response } from 'express';
import { z } from 'zod';
import {
  AuthService,
  InvalidCredentialsError,
  InvalidPasswordResetTokenError,
  InvalidRefreshTokenError,
} from './auth.service';
import {
  clearRefreshCookie,
  readRefreshToken,
  setRefreshCookie,
} from '../../lib/auth/tokens';

const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  senha: z.string().min(1).max(128),
});

const forgotPasswordSchema = z.object({
  email: z.string().trim().email().max(254),
});

const resetPasswordSchema = z.object({
  token: z.string().min(20).max(512),
  novaSenha: z.string().min(12, 'A nova senha deve ter pelo menos 12 caracteres.').max(128),
});

export const login = async (req: Request, res: Response): Promise<void> => {
  try {
    const credentials = loginSchema.safeParse(req.body);
    if (!credentials.success) {
      res.status(400).json({ error: 'E-mail ou senha em formato inválido.' });
      return;
    }

    const result = await AuthService.login(credentials.data.email, credentials.data.senha, {
      userAgent: req.headers['user-agent'] ?? null,
      ipAddress: req.ip ?? null,
    });

    setRefreshCookie(res, result.refreshToken);

    res.status(200).json({
      message: 'Login bem-sucedido',
      token: result.accessToken,
      expiresIn: result.expiresIn,
      // PATCH 10.2: isClient exposto para a UI habilitar a Análise do Cliente pós-emissão
      user: result.user,
    });
  } catch (error) {
    if (error instanceof InvalidCredentialsError) {
      res.status(401).json({ error: error.message });
      return;
    }
    console.error('[GED Engenharia] Erro no login:', error);
    res.status(500).json({ error: 'Erro interno ao tentar fazer login.' });
  }
};

export const refresh = async (req: Request, res: Response): Promise<void> => {
  const rawToken = readRefreshToken(req);
  if (!rawToken) {
    clearRefreshCookie(res);
    res.status(401).json({ error: 'Sessão ausente. Faça login novamente.', code: 'REFRESH_TOKEN_MISSING' });
    return;
  }

  try {
    const result = await AuthService.rotateRefreshToken(rawToken);
    setRefreshCookie(res, result.refreshToken);
    res.status(200).json({ token: result.accessToken, expiresIn: result.expiresIn });
  } catch (error) {
    if (error instanceof InvalidRefreshTokenError) {
      clearRefreshCookie(res);
      res.status(401).json({ error: error.message, code: 'REFRESH_TOKEN_INVALID' });
      return;
    }
    console.error('[GED Engenharia] Erro ao renovar sessão:', error);
    res.status(500).json({ error: 'Erro interno ao renovar a sessão.' });
  }
};

export const logout = async (req: Request, res: Response): Promise<void> => {
  try {
    await AuthService.logout(readRefreshToken(req));
  } catch (error) {
    // Logout é idempotente: falha ao revogar não deve impedir a limpeza do cookie.
    console.error('[GED Engenharia] Erro ao revogar sessão:', error);
  }
  clearRefreshCookie(res);
  res.status(200).json({ message: 'Sessão encerrada.' });
};

export const forgotPassword = async (req: Request, res: Response): Promise<void> => {
  const parsed = forgotPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'E-mail em formato inválido.' });
    return;
  }

  try {
    await AuthService.requestPasswordReset(parsed.data.email);
  } catch (error) {
    // Resposta neutra mesmo em erro interno: não revela existência do e-mail.
    console.error('[GED Engenharia] Erro ao solicitar redefinição de senha:', error);
  }

  res.status(202).json({
    message: 'Se o e-mail estiver cadastrado, enviaremos as instruções de redefinição.',
  });
};

export const resetPassword = async (req: Request, res: Response): Promise<void> => {
  const parsed = resetPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Dados inválidos.', details: parsed.error.format() });
    return;
  }

  try {
    await AuthService.resetPassword(parsed.data.token, parsed.data.novaSenha);
    res.status(200).json({ message: 'Senha redefinida com sucesso. Faça login novamente.' });
  } catch (error) {
    if (error instanceof InvalidPasswordResetTokenError) {
      res.status(400).json({ error: error.message, code: 'PASSWORD_RESET_TOKEN_INVALID' });
      return;
    }
    console.error('[GED Engenharia] Erro ao redefinir senha:', error);
    res.status(500).json({ error: 'Erro interno ao redefinir a senha.' });
  }
};
