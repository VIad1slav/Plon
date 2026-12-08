import { config as loadEnv } from 'dotenv';
import { z } from 'zod';

loadEnv();

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default('0.0.0.0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  CORS_ORIGIN: z.string().default('*'),

  // Ограничение частоты запросов: общий лимит и более строгий для /auth.
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),

  DB_DRIVER: z.enum(['postgres', 'pglite']).default('postgres'),
  DATABASE_URL: z.string().default('postgres://plon:plon@localhost:5432/plon'),
  PGLITE_PATH: z.string().default('./.pglite'),

  JWT_SECRET: z.string().min(16, 'JWT_SECRET должен быть не короче 16 символов'),
  ACCESS_TOKEN_TTL: z.string().default('15m'),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),

  UPLOAD_DIR: z.string().default('./storage/price-lists'),
  // Собранное React-приложение Plon (путь относительно папки backend).
  FRONTEND_DIST: z.string().default('../frontend/dist'),
  MAX_UPLOAD_MB: z.coerce.number().int().positive().default(64),

  SEED_ADMIN_EMAIL: z.string().email().default('admin@plon.local'),
  SEED_ADMIN_PASSWORD: z.string().default('Admin12345!'),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
  // Падаем сразу: неверная конфигурация не должна доживать до первого запроса.
  throw new Error(`Некорректные переменные окружения:\n${issues}`);
}

export const config = parsed.data;
export type Config = typeof config;

export const isProduction = config.NODE_ENV === 'production';

if (isProduction && config.JWT_SECRET.startsWith('dev-only')) {
  throw new Error('В production нужен настоящий JWT_SECRET (openssl rand -base64 48)');
}
