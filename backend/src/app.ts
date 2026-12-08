import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { config, isProduction } from './config.js';
import type { Db } from './db/index.js';
import { registerAuthDecorators } from './lib/auth-plugin.js';
import { AppError } from './lib/errors.js';
import { LogMailer, type Mailer } from './lib/mailer.js';
import { CatalogAdminService, catalogAdminRoutes } from './modules/catalog/admin.js';
import { assistantRoutes } from './modules/assistant/routes.js';
import { AssistantService } from './modules/assistant/service.js';
import { catalogRoutes } from './modules/catalog/routes.js';
import { farmerRoutes } from './modules/farmer/routes.js';
import { FarmerService } from './modules/farmer/service.js';
import { CatalogService } from './modules/catalog/service.js';
import { authRoutes } from './modules/auth/routes.js';
import { AuthService } from './modules/auth/service.js';
import { importRoutes } from './modules/imports/routes.js';
import { ImportService } from './modules/imports/service.js';
import { supplierRoutes } from './modules/suppliers/routes.js';
import { SupplierService } from './modules/suppliers/service.js';

export interface BuildOptions {
  db: Db;
  mailer?: Mailer;
  logger?: boolean;
}

export async function buildApp({ db, mailer, logger = true }: BuildOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: logger
      ? {
          level: config.LOG_LEVEL,
          ...(isProduction ? {} : { transport: { target: 'pino-pretty', options: { translateTime: 'HH:MM:ss' } } }),
        }
      : false,
    trustProxy: true,
    bodyLimit: 2 * 1024 * 1024,
  });

  const services = {
    auth: new AuthService(db, mailer ?? new LogMailer(app.log)),
    catalog: new CatalogService(db),
    catalogAdmin: new CatalogAdminService(db),
    suppliers: new SupplierService(db),
    imports: new ImportService(db),
    farmer: new FarmerService(db),
    assistant: new AssistantService(db),
  };

  await app.register(cors, {
    origin: config.CORS_ORIGIN === '*' ? true : config.CORS_ORIGIN.split(',').map((o) => o.trim()),
    credentials: true,
  });

  await app.register(multipart, {
    limits: { fileSize: config.MAX_UPLOAD_MB * 1024 * 1024, files: 1 },
  });

  await app.register(rateLimit, {
    global: true,
    max: config.RATE_LIMIT_MAX,
    timeWindow: '1 minute',
    // Ключ — пользователь, если он известен, иначе IP.
    keyGenerator: (request) => request.user?.id ?? request.ip,
  });

  registerAuthDecorators(app);

  app.setErrorHandler((error: unknown, request, reply) => {
    if (error instanceof AppError) {
      return reply.code(error.statusCode).send({
        error: { code: error.code, message: error.message, details: error.details },
      });
    }

    const fastifyError = error as { statusCode?: number; code?: string; message?: string };
    const message = fastifyError.message ?? 'Внутренняя ошибка сервера';

    // Ошибки самого Fastify (лимит запросов, разбор тела, размер файла и т.п.).
    const status = fastifyError.statusCode ?? 500;
    if (status < 500) {
      return reply.code(status).send({ error: { code: fastifyError.code ?? 'bad_request', message } });
    }

    request.log.error({ err: error }, 'Необработанная ошибка');
    return reply.code(500).send({
      error: {
        code: 'internal_error',
        message: isProduction ? 'Внутренняя ошибка сервера' : message,
      },
    });
  });

  // ---------------------------- Веб-интерфейсы ----------------------------
  // /       — приложение Plon (React, собирается из ../frontend в frontend/dist);
  // /admin/ — служебная консоль: поставщики, загрузка прайсов, наценки.
  const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const adminRoot = path.join(backendRoot, 'admin-ui');
  const appRoot = path.resolve(backendRoot, config.FRONTEND_DIST);
  const hasApp = existsSync(path.join(appRoot, 'index.html'));

  // В разработке правки должны быть видны сразу после перезагрузки страницы.
  // В зависимости от версии плагина сюда приходит либо ответ Fastify, либо сырой res.
  const noStore = (target: unknown) => {
    const sink = target as {
      setHeader?: (key: string, value: string) => void;
      header?: (key: string, value: string) => void;
    };
    sink.setHeader?.('Cache-Control', 'no-store');
    sink.header?.('Cache-Control', 'no-store');
  };

  await app.register(fastifyStatic, {
    root: adminRoot,
    prefix: '/admin/',
    index: ['index.html'],
    cacheControl: isProduction,
    ...(isProduction ? {} : { setHeaders: noStore }),
  });

  if (hasApp) {
    await app.register(fastifyStatic, {
      root: appRoot,
      prefix: '/',
      index: ['index.html'],
      // Хэшированные ассеты Vite можно кэшировать надолго, index.html — нет.
      decorateReply: false,
      cacheControl: isProduction,
      ...(isProduction ? {} : { setHeaders: noStore }),
    });
  } else {
    app.log.warn(`Сборка интерфейса не найдена (${appRoot}). Выполните npm run build в frontend/.`);
  }

  app.get('/admin', (_request, reply) => reply.redirect('/admin/'));

  app.setNotFoundHandler((request, reply) => {
    // Обновление страницы на внутреннем адресе интерфейса не должно упираться в 404 API.
    const wantsPage = request.method === 'GET' && (request.headers.accept ?? '').includes('text/html');
    if (wantsPage && !request.url.startsWith('/api')) {
      if (request.url.startsWith('/admin')) return reply.sendFile('index.html', adminRoot);
      if (hasApp) return reply.sendFile('index.html', appRoot);
    }
    return reply
      .code(404)
      .send({ error: { code: 'not_found', message: `Маршрут ${request.method} ${request.url} не найден` } });
  });

  // Тот же корень для программ (curl, fetch): краткий список маршрутов в JSON.
  app.get('/api', { config: { rateLimit: false } }, async () => ({
    service: 'plon-backend',
    version: '0.1.0',
    ui: '/',
    admin: '/admin/',
    endpoints: {
      health: '/health',
      categories: '/api/v1/catalog/categories',
      brands: '/api/v1/catalog/brands',
      products: '/api/v1/catalog/products?limit=20&sort=price_asc',
      login: 'POST /api/v1/auth/login',
      farmer: '/api/v1/farmer/products (роль farmer)',
      admin: '/api/v1/admin/* (роль manager или admin)',
    },
  }));

  app.get('/health', { config: { rateLimit: false } }, async () => {
    const started = Date.now();
    await db.query('SELECT 1');
    return { status: 'ok', db: 'ok', latencyMs: Date.now() - started, uptime: Math.round(process.uptime()) };
  });

  // Вход и восстановление пароля ограничиваем жёстче остального API.
  await app.register(
    async (scope) => {
      await scope.register(rateLimit, {
        max: config.AUTH_RATE_LIMIT_MAX,
        timeWindow: '1 minute',
        keyGenerator: (r) => r.ip,
      });
      await scope.register(authRoutes(services.auth));
    },
    { prefix: '/api/v1/auth' },
  );

  await app.register(catalogRoutes(services.catalog), { prefix: '/api/v1/catalog' });
  await app.register(supplierRoutes(services.suppliers), { prefix: '/api/v1/admin' });
  await app.register(importRoutes(services.imports), { prefix: '/api/v1/admin' });
  await app.register(catalogAdminRoutes(services.catalogAdmin), { prefix: '/api/v1/admin' });
  await app.register(farmerRoutes(services.farmer), { prefix: '/api/v1/farmer' });
  await app.register(assistantRoutes(services.assistant), { prefix: '/api/v1/assistant' });

  return app;
}
