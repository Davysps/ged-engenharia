import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app';

/**
 * O frontend usa `withCredentials` (cookie HttpOnly do refresh token). Sem
 * `Access-Control-Allow-Credentials: true` o preflight é bloqueado pelo browser
 * e o login falha do lado do cliente — regressão encontrada ao rodar a aplicação.
 */
describe('CORS com credenciais (cookie de refresh)', () => {
  const app = createApp();

  it('responde ao preflight de origem permitida liberando credenciais', async () => {
    const res = await request(app)
      .options('/auth/login')
      .set('Origin', 'http://localhost:5173')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type');

    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  it('não libera credenciais para origem não permitida', async () => {
    const res = await request(app)
      .options('/auth/login')
      .set('Origin', 'http://malicioso.example')
      .set('Access-Control-Request-Method', 'POST');

    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});
