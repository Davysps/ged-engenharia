import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    // O CI roda os testes contra o Neon (latência de rede): hooks de setup
    // criam vários registros sequenciais e podem passar dos 10s padrão.
    hookTimeout: 60000,
    testTimeout: 30000,
    // Os testes de integração compartilham o mesmo banco: executar arquivos
    // em paralelo cria corrida na limpeza/contagem de registros.
    fileParallelism: false,
    // Exclude frontend tests (they have their own vitest config)
    exclude: ['ged-frontend/**', 'node_modules/**', 'dist/**'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
    },
  },
});