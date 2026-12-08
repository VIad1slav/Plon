import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    // Каждый файл поднимает свой экземпляр PGlite — тесты не мешают друг другу.
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
    env: {
      NODE_ENV: 'test',
      DB_DRIVER: 'pglite',
      JWT_SECRET: 'test-secret-test-secret-test-secret',
      ACCESS_TOKEN_TTL: '15m',
      LOG_LEVEL: 'silent',
      // В тестах лимиты не нужны: они бьют по одному и тому же адресу.
      RATE_LIMIT_MAX: '100000',
      AUTH_RATE_LIMIT_MAX: '100000',
      // Загруженные в тестах прайсы складываем отдельно от рабочей папки.
      UPLOAD_DIR: './storage/test-uploads',
    },
  },
});
