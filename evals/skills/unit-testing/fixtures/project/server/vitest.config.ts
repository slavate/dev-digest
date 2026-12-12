import { defineConfig } from 'vitest/config';

export default defineConfig({
  cacheDir: '.cache',
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
  },
});
