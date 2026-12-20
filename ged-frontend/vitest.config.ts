import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./tests/setup.ts'],
    testTimeout: 15000,
    hookTimeout: 15000,
    include: ['tests/**/*.test.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      reporter: ['text'],
      include: [
        'src/ui/**/*.{ts,tsx}',
        'src/contexts/ThemeContext.tsx',
      ],
      exclude: ['src/ui/**/*.test.tsx'],
    },
  },
});
