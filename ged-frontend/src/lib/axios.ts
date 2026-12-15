import axios, { type AxiosError, type InternalAxiosRequestConfig } from 'axios';

export const api = axios.create({
  // Configure VITE_API_URL por ambiente para desenvolvimento, staging e produção.
  baseURL: import.meta.env.VITE_API_URL || 'http://localhost:3000',
  // Fase 1B: o refresh token vive em cookie HttpOnly (path=/auth); o browser
  // só o envia se a requisição permitir credenciais.
  withCredentials: true,
});

const TOKEN_KEY = '@GED:token';
const USER_KEY = '@GED:user';

/** Rotas que nunca devem disparar a renovação automática (evita loop). */
const REFRESH_EXEMPT = [
  '/auth/login',
  '/auth/refresh',
  '/auth/logout',
  '/auth/forgot-password',
  '/auth/reset-password',
];

function isRefreshExempt(url: string | undefined): boolean {
  if (!url) return true;
  return REFRESH_EXEMPT.some((path) => url.includes(path));
}

function clearSessionStorage(): void {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

function redirectToLogin(): void {
  if (window.location.pathname !== '/login') {
    window.location.href = '/login';
  }
}

// INTERCEPTOR DE REQUISIÇÃO: Injeta o Token limpo e a Organização Ativa (x-organization-id)
api.interceptors.request.use(
  (config) => {
    let token = localStorage.getItem(TOKEN_KEY);

    if (token) {
      // Saneamento de segurança: remove aspas que o localStorage possa adicionar acidentalmente
      token = token.replace(/['"]+/g, '');
      config.headers.Authorization = `Bearer ${token}`;
    }

    const activeOrgId = localStorage.getItem('@GED:activeOrganizationId');
    if (activeOrgId) {
      config.headers['x-organization-id'] = activeOrgId;
    }

    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

// Uma única renovação por vez: requisições concorrentes aguardam o mesmo pedido.
let refreshInFlight: Promise<string | null> | null = null;

async function requestNewAccessToken(): Promise<string | null> {
  try {
    // Usa uma instância crua para não reentrar nos interceptores.
    const response = await axios.post<{ token: string }>(
      `${api.defaults.baseURL}/auth/refresh`,
      {},
      { withCredentials: true }
    );
    const token = response.data?.token;
    if (!token) return null;
    localStorage.setItem(TOKEN_KEY, token);
    return token;
  } catch {
    return null;
  }
}

// INTERCEPTOR DE RESPOSTA: Gestão de Sessão Inteligente
api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const original = error.config as (InternalAxiosRequestConfig & { _retried?: boolean }) | undefined;
    const status = error.response?.status;

    // 401 fora do fluxo de autenticação: tenta renovar o access token uma vez.
    if (status === 401 && original && !original._retried && !isRefreshExempt(original.url)) {
      original._retried = true;

      if (!refreshInFlight) {
        refreshInFlight = requestNewAccessToken().finally(() => {
          refreshInFlight = null;
        });
      }

      const newToken = await refreshInFlight;
      if (newToken) {
        original.headers = original.headers ?? {};
        original.headers.Authorization = `Bearer ${newToken}`;
        return api.request(original);
      }

      console.warn('[Axios] Sessão inválida ou expirada em rota protegida. Forçando logout...');
      clearSessionStorage();
      redirectToLogin();
      return Promise.reject(error);
    }

    // 401 em rota de autenticação: apenas limpa a sessão local.
    if (status === 401 && isRefreshExempt(original?.url)) {
      clearSessionStorage();
    }

    return Promise.reject(error);
  }
);
