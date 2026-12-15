import { createHash, randomBytes } from 'node:crypto';
import jwt, { type JwtPayload, type SignOptions } from 'jsonwebtoken';
import type { Request, Response } from 'express';
import type { GlobalRole } from '@prisma/client';

/**
 * Fase 1B — Emissão e verificação de tokens.
 *
 * Access token: JWT RS256 (15 min) quando `JWT_PRIVATE_KEY`/`JWT_PUBLIC_KEY`
 * estão configurados. Em desenvolvimento/testes sem chaves, cai para HS256 com
 * `JWT_SECRET` (compatibilidade com tokens legados e suítes existentes).
 * Em produção, a ausência das chaves RSA é erro fatal (fail-closed).
 *
 * Refresh token: string aleatória opaca (32 bytes base64url). O banco guarda
 * apenas o hash SHA-256; a rotação é responsabilidade do auth.service.
 */

export const ACCESS_TOKEN_TTL_SECONDS = Number(process.env.ACCESS_TOKEN_TTL_SECONDS ?? 15 * 60);
export const REFRESH_TOKEN_TTL_DAYS = Number(process.env.REFRESH_TOKEN_TTL_DAYS ?? 30);
export const REFRESH_COOKIE_NAME = 'bramen_refresh';
export const REFRESH_COOKIE_PATH = '/auth';

export interface AccessTokenPayload extends JwtPayload {
  userId: number;
  globalRole: GlobalRole;
  type?: 'access' | 'refresh';
}

function normalizePem(value: string | undefined): string | null {
  if (!value) return null;
  // Permite chaves em uma linha com \n escapado (comum em secrets de CI).
  return value.includes('\\n') ? value.replace(/\\n/g, '\n') : value;
}

interface SigningConfig {
  algorithm: 'RS256' | 'HS256';
  signKey: string;
  verifyKey: string;
}

/**
 * Resolve a configuração de assinatura. RS256 tem prioridade; HS256 só é
 * aceito fora de produção (dev/test) ou com `JWT_ALLOW_HS256=true` explícito.
 */
export function getSigningConfig(): SigningConfig {
  const privateKey = normalizePem(process.env.JWT_PRIVATE_KEY);
  const publicKey = normalizePem(process.env.JWT_PUBLIC_KEY);

  if (privateKey && publicKey) {
    return { algorithm: 'RS256', signKey: privateKey, verifyKey: publicKey };
  }

  const secret = process.env.JWT_SECRET;
  const isProduction = process.env.NODE_ENV === 'production';
  const hs256Allowed = !isProduction || process.env.JWT_ALLOW_HS256 === 'true';

  if (secret && hs256Allowed) {
    return { algorithm: 'HS256', signKey: secret, verifyKey: secret };
  }

  throw new Error(
    'Configuração de JWT ausente: defina JWT_PRIVATE_KEY/JWT_PUBLIC_KEY (RS256). ' +
      'HS256 com JWT_SECRET é aceito apenas fora de produção.'
  );
}

export function signAccessToken(input: { userId: number; globalRole: GlobalRole }): {
  token: string;
  expiresIn: number;
} {
  const { algorithm, signKey } = getSigningConfig();
  const options: SignOptions = {
    algorithm,
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
  };
  const token = jwt.sign(
    { userId: input.userId, globalRole: input.globalRole, type: 'access' },
    signKey,
    options
  );
  return { token, expiresIn: ACCESS_TOKEN_TTL_SECONDS };
}

/**
 * Verifica um access token. Tokens legados (HS256, sem claim `type`) são
 * aceitos até o fim da migração; tokens de refresh nunca são aceitos aqui.
 */
export function verifyAccessToken(token: string): AccessTokenPayload {
  const { algorithm, verifyKey } = getSigningConfig();
  const payload = jwt.verify(token, verifyKey, { algorithms: [algorithm] }) as AccessTokenPayload;

  if (payload.type === 'refresh') {
    throw new Error('Tipo de token inválido para autenticação.');
  }
  if (!payload.userId) {
    throw new Error('Token sem userId.');
  }
  return payload;
}

/** Hash SHA-256 hex de um token opaco (refresh ou reset de senha). */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Gera refresh token opaco + hash + expiração. */
export function createRefreshToken(): { token: string; tokenHash: string; expiresAt: Date } {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
  return { token, tokenHash: hashToken(token), expiresAt };
}

/** Lê o refresh token do cookie HttpOnly ou, como fallback, do corpo/header. */
export function readRefreshToken(req: Request): string | null {
  const cookieHeader = req.headers.cookie;
  if (cookieHeader) {
    for (const part of cookieHeader.split(';')) {
      const [name, ...rest] = part.trim().split('=');
      if (name === REFRESH_COOKIE_NAME) {
        const value = rest.join('=');
        return value ? decodeURIComponent(value) : null;
      }
    }
  }

  const fromBody = (req.body as { refreshToken?: unknown } | undefined)?.refreshToken;
  if (typeof fromBody === 'string' && fromBody.length > 0) return fromBody;

  const fromHeader = req.headers['x-refresh-token'];
  if (typeof fromHeader === 'string' && fromHeader.length > 0) return fromHeader;

  return null;
}

export function setRefreshCookie(res: Response, token: string): void {
  res.cookie(REFRESH_COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: REFRESH_COOKIE_PATH,
    maxAge: REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
  });
}

export function clearRefreshCookie(res: Response): void {
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: REFRESH_COOKIE_PATH,
  });
}
