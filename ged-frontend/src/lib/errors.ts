import axios from 'axios';

type ApiErrorBody = {
  error?: string;
  message?: string;
};

/**
 * Extrai uma mensagem legível de erros da API sem recorrer a `any`.
 * Prioriza o contrato atual do backend (`{ error }`) e aceita `{ message }`
 * para rotas legadas.
 */
export function getApiErrorMessage(error: unknown, fallback: string): string {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data as ApiErrorBody | undefined;
    return data?.error ?? data?.message ?? fallback;
  }

  if (error instanceof Error && error.message) {
    return error.message;
  }

  return fallback;
}
