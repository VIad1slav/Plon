import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { parse } from '../../lib/validate.js';
import type { AuthService, RequestContext } from './service.js';

const emailSchema = z.string().trim().email('Некорректный email').max(254);
const passwordSchema = z.string().min(10, 'Пароль должен быть не короче 10 символов').max(200);

// Данные профиля, зависящие от роли, — плоский объект с простыми значениями.
const profileSchema = z
  .record(z.string().max(60), z.union([z.string().max(500), z.number(), z.boolean(), z.array(z.string().max(100)).max(30)]))
  .refine((value) => Object.keys(value).length <= 30, 'Слишком много полей профиля');

const registerSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  fullName: z.string().trim().min(1).max(200).optional(),
  phone: z.string().trim().min(5).max(32).optional(),
  companyName: z.string().trim().min(2).max(200).optional(),
  nip: z.string().trim().min(10).max(16).optional(),
  // Сотрудником площадки (manager/admin) через регистрацию стать нельзя.
  role: z.enum(['restaurant', 'farmer', 'logistics']).optional(),
  profile: profileSchema.optional(),
});

const loginSchema = z.object({ email: emailSchema, password: z.string().min(1).max(200) });
const refreshSchema = z.object({ refreshToken: z.string().min(10) });
const verifyEmailSchema = z.object({ token: z.string().min(10) });
const resetRequestSchema = z.object({ email: emailSchema });
const resetSchema = z.object({ token: z.string().min(10), password: passwordSchema });
const changePasswordSchema = z.object({ currentPassword: z.string().min(1), newPassword: passwordSchema });
const updateProfileSchema = z.object({
  fullName: z.string().trim().min(1).max(200).optional(),
  phone: z.string().trim().min(5).max(32).optional(),
  companyName: z.string().trim().min(2).max(200).optional(),
  profile: profileSchema.optional(),
});

const contextOf = (request: FastifyRequest): RequestContext => ({
  userAgent: request.headers['user-agent'],
  ip: request.ip,
});

export function authRoutes(auth: AuthService) {
  return async function routes(app: FastifyInstance) {
    app.post('/register', async (request, reply) => {
      const body = parse(registerSchema, request.body);
      const result = await auth.register(body);
      return reply.code(201).send(result);
    });

    app.post('/login', async (request) => {
      const body = parse(loginSchema, request.body);
      return auth.login(body, contextOf(request));
    });

    app.post('/refresh', async (request) => {
      const { refreshToken } = parse(refreshSchema, request.body);
      return auth.refresh(refreshToken, contextOf(request));
    });

    app.post('/logout', async (request, reply) => {
      const { refreshToken } = parse(refreshSchema, request.body);
      await auth.logout(refreshToken);
      return reply.code(204).send();
    });

    app.post('/logout-all', { preHandler: app.authenticate }, async (request, reply) => {
      await auth.logoutAll(request.user!.id);
      return reply.code(204).send();
    });

    app.get('/me', { preHandler: app.authenticate }, async (request) => {
      return { user: await auth.getUser(request.user!.id) };
    });

    app.patch('/me', { preHandler: app.authenticate }, async (request) => {
      const body = parse(updateProfileSchema, request.body);
      return { user: await auth.updateProfile(request.user!.id, body) };
    });

    app.post('/change-password', { preHandler: app.authenticate }, async (request, reply) => {
      const body = parse(changePasswordSchema, request.body);
      await auth.changePassword(request.user!.id, body.currentPassword, body.newPassword);
      return reply.code(204).send();
    });

    app.post('/verify-email', async (request, reply) => {
      const { token } = parse(verifyEmailSchema, request.body);
      await auth.verifyEmail(token);
      return reply.code(204).send();
    });

    app.post('/request-password-reset', async (request) => {
      const { email } = parse(resetRequestSchema, request.body);
      const token = await auth.requestPasswordReset(email);
      // Ответ не зависит от того, есть ли такой email в базе.
      return { message: 'Если адрес зарегистрирован, на него отправлено письмо', resetToken: token };
    });

    app.post('/reset-password', async (request, reply) => {
      const body = parse(resetSchema, request.body);
      await auth.resetPassword(body.token, body.password);
      return reply.code(204).send();
    });
  };
}
