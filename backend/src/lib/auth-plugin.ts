import type { FastifyInstance, FastifyReply, FastifyRequest, preHandlerHookHandler } from 'fastify';
import { forbidden, unauthorized } from './errors.js';
import { verifyAccessToken } from '../modules/auth/tokens.js';
import type { Role } from '../modules/auth/service.js';

export interface AuthUser {
  id: string;
  email: string;
  role: Role;
}

declare module 'fastify' {
  interface FastifyRequest {
    user: AuthUser | null;
  }
  interface FastifyInstance {
    /** Требует валидный access-токен. */
    authenticate: preHandlerHookHandler;
    /** Читает токен, если он есть, но не требует его. */
    optionalAuth: preHandlerHookHandler;
    /** Требует одну из ролей (подразумевает authenticate). */
    requireRole(...roles: Role[]): preHandlerHookHandler;
  }
}

function extractBearer(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  if (!header) return null;
  const [scheme, token] = header.split(' ');
  if (!token || scheme?.toLowerCase() !== 'bearer') return null;
  return token.trim();
}

/**
 * Регистрируется на корневом инстансе (обычной функцией, не через register),
 * поэтому декораторы видны во всех вложенных плагинах маршрутов.
 */
async function authenticateRequest(request: FastifyRequest): Promise<AuthUser> {
  const token = extractBearer(request);
  if (!token) throw unauthorized('Отсутствует заголовок Authorization: Bearer <token>');
  const claims = await verifyAccessToken(token);
  const user: AuthUser = { id: claims.sub, email: claims.email, role: claims.role };
  request.user = user;
  return user;
}

export function registerAuthDecorators(app: FastifyInstance): void {
  app.decorateRequest('user', null);

  app.decorate('authenticate', async function (request: FastifyRequest, _reply: FastifyReply) {
    await authenticateRequest(request);
  });

  app.decorate('optionalAuth', async function (request: FastifyRequest, _reply: FastifyReply) {
    const token = extractBearer(request);
    if (!token) return;
    try {
      const claims = await verifyAccessToken(token);
      request.user = { id: claims.sub, email: claims.email, role: claims.role };
    } catch {
      // Битый токен на публичном маршруте — просто считаем гостем.
      request.user = null;
    }
  });

  app.decorate('requireRole', function (...roles: Role[]): preHandlerHookHandler {
    return async function (request: FastifyRequest, _reply: FastifyReply) {
      const user = request.user ?? (await authenticateRequest(request));
      if (!roles.includes(user.role)) {
        throw forbidden(`Требуется роль: ${roles.join(' или ')}`);
      }
    };
  });
}
