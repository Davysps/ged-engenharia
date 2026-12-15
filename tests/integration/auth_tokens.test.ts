import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { generateKeyPairSync } from 'node:crypto';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';
import { createApp } from '../../src/app';
import { prisma } from '../../src/prisma';
import { generateInvitationToken } from '../../src/lib/mail/mailProvider';
import { signAccessToken, verifyAccessToken } from '../../src/lib/auth/tokens';
import { purgeUsersByEmailPrefix } from '../helpers/testData';

const app = createApp();
const EMAIL_PREFIX = 'auth-token-';
const PASSWORD = 'Senha123!';

function getRefreshCookie(res: request.Response): string | null {
  const raw = res.headers['set-cookie'] as unknown;
  const list = Array.isArray(raw) ? raw : raw ? [String(raw)] : [];
  for (const cookie of list) {
    if (cookie.startsWith('bramen_refresh=')) {
      return cookie.split(';')[0];
    }
  }
  return null;
}

function cookieValue(cookie: string): string {
  return cookie.split('=').slice(1).join('=');
}

describe('Auth tokens — RS256, refresh rotativo, logout e reset (Fase 1B)', () => {
  let userId: number;
  let email: string;

  beforeAll(async () => {
    await purgeUsersByEmailPrefix(EMAIL_PREFIX);

    const senhaHash = await bcrypt.hash(PASSWORD, 10);
    email = `${EMAIL_PREFIX}user-${Date.now()}@exemplo.com`;
    const user = await prisma.user.create({
      data: { nome: 'Usuario Auth Tokens', email, senhaHash },
    });
    userId = user.id;
  });

  afterAll(async () => {
    await purgeUsersByEmailPrefix(EMAIL_PREFIX);
  });

  it('login devolve access token e cookie HttpOnly de refresh', async () => {
    const res = await request(app).post('/auth/login').send({ email, senha: PASSWORD });

    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.expiresIn).toBeGreaterThan(0);
    expect(res.body.user.email).toBe(email);

    const cookie = getRefreshCookie(res);
    expect(cookie).toBeTruthy();
    expect(String(res.headers['set-cookie'])).toContain('HttpOnly');

    // O access token funciona em rota protegida.
    const protectedRes = await request(app)
      .get('/projects')
      .set('Authorization', `Bearer ${res.body.token}`);
    expect(protectedRes.status).toBe(200);
  });

  it('rejeita credenciais inválidas', async () => {
    const res = await request(app).post('/auth/login').send({ email, senha: 'senha-errada' });
    expect(res.status).toBe(401);
  });

  it('refresh rotaciona o token e detecta replay revogando a sessão', async () => {
    const login = await request(app).post('/auth/login').send({ email, senha: PASSWORD });
    const firstCookie = getRefreshCookie(login);
    expect(firstCookie).toBeTruthy();

    const rotated = await request(app).post('/auth/refresh').set('Cookie', firstCookie!);
    expect(rotated.status).toBe(200);
    expect(typeof rotated.body.token).toBe('string');

    const secondCookie = getRefreshCookie(rotated);
    expect(secondCookie).toBeTruthy();
    expect(cookieValue(secondCookie!)).not.toBe(cookieValue(firstCookie!));

    // Reutilizar o token antigo (replay) falha e revoga todas as sessões.
    const replay = await request(app).post('/auth/refresh').set('Cookie', firstCookie!);
    expect(replay.status).toBe(401);
    expect(replay.body.code).toBe('REFRESH_TOKEN_INVALID');

    const afterReplay = await request(app).post('/auth/refresh').set('Cookie', secondCookie!);
    expect(afterReplay.status).toBe(401);
  });

  it('refresh sem cookie retorna 401', async () => {
    const res = await request(app).post('/auth/refresh');
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('REFRESH_TOKEN_MISSING');
  });

  it('logout revoga o refresh token e limpa o cookie', async () => {
    const login = await request(app).post('/auth/login').send({ email, senha: PASSWORD });
    const cookie = getRefreshCookie(login);
    expect(cookie).toBeTruthy();

    const logout = await request(app).post('/auth/logout').set('Cookie', cookie!);
    expect(logout.status).toBe(200);
    expect(String(logout.headers['set-cookie'])).toContain('bramen_refresh=;');

    const refresh = await request(app).post('/auth/refresh').set('Cookie', cookie!);
    expect(refresh.status).toBe(401);
  });

  it('forgot-password responde neutro e cria token apenas para e-mail existente', async () => {
    const before = await prisma.passwordResetToken.count({ where: { userId } });

    const existing = await request(app).post('/auth/forgot-password').send({ email });
    expect(existing.status).toBe(202);

    const after = await prisma.passwordResetToken.count({ where: { userId } });
    expect(after).toBe(before + 1);

    const ghost = await request(app)
      .post('/auth/forgot-password')
      .send({ email: `${EMAIL_PREFIX}ghost-${Date.now()}@exemplo.com` });
    expect(ghost.status).toBe(202);
  });

  it('reset-password recusa token expirado', async () => {
    const { token, tokenHash } = generateInvitationToken();
    await prisma.passwordResetToken.create({
      data: {
        userId,
        tokenHash,
        expiresAt: new Date(Date.now() - 60 * 1000),
      },
    });

    const res = await request(app)
      .post('/auth/reset-password')
      .send({ token, novaSenha: 'OutraSenha123!' });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('PASSWORD_RESET_TOKEN_INVALID');
  });

  it('reset-password troca a senha, revoga sessões e invalida o token', async () => {
    // Sessão aberta antes do reset deve ser revogada.
    const login = await request(app).post('/auth/login').send({ email, senha: PASSWORD });
    const sessionCookie = getRefreshCookie(login);
    expect(sessionCookie).toBeTruthy();

    const { token, tokenHash } = generateInvitationToken();
    await prisma.passwordResetToken.create({
      data: { userId, tokenHash, expiresAt: new Date(Date.now() + 60 * 60 * 1000) },
    });

    const newPassword = 'NovaSenha123!';
    const reset = await request(app)
      .post('/auth/reset-password')
      .send({ token, novaSenha: newPassword });
    expect(reset.status).toBe(200);

    const oldLogin = await request(app).post('/auth/login').send({ email, senha: PASSWORD });
    expect(oldLogin.status).toBe(401);

    const newLogin = await request(app).post('/auth/login').send({ email, senha: newPassword });
    expect(newLogin.status).toBe(200);

    const revokedSession = await request(app).post('/auth/refresh').set('Cookie', sessionCookie!);
    expect(revokedSession.status).toBe(401);

    const reuse = await request(app)
      .post('/auth/reset-password')
      .send({ token, novaSenha: 'OutraSenha123!' });
    expect(reuse.status).toBe(400);
  });

  it('assina e verifica access token com RS256 quando as chaves estão configuradas', () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const previousPrivate = process.env.JWT_PRIVATE_KEY;
    const previousPublic = process.env.JWT_PUBLIC_KEY;

    try {
      process.env.JWT_PRIVATE_KEY = privateKey;
      process.env.JWT_PUBLIC_KEY = publicKey;

      const { token } = signAccessToken({ userId: 42, globalRole: 'USER' });
      const decoded = jwt.decode(token, { complete: true });
      expect(decoded?.header.alg).toBe('RS256');

      const payload = verifyAccessToken(token);
      expect(payload.userId).toBe(42);
      expect(payload.globalRole).toBe('USER');
      expect(payload.type).toBe('access');
    } finally {
      if (previousPrivate === undefined) delete process.env.JWT_PRIVATE_KEY;
      else process.env.JWT_PRIVATE_KEY = previousPrivate;

      if (previousPublic === undefined) delete process.env.JWT_PUBLIC_KEY;
      else process.env.JWT_PUBLIC_KEY = previousPublic;
    }
  });
});
