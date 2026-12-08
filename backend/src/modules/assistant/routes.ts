import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { parse } from '../../lib/validate.js';
import type { AssistantService } from './service.js';

const messageSchema = z.object({
  text: z.string().trim().min(1, 'Пустое сообщение').max(500, 'Сообщение слишком длинное'),
  language: z.enum(['PL', 'UA', 'RU', 'EN']).default('PL'),
});

export function assistantRoutes(assistant: AssistantService) {
  return async function routes(app: FastifyInstance) {
    // Помощник отвечает и гостю; роль вошедшего пользователя влияет на ответ
    // (например, «мой склад» доступен только фермеру).
    app.post('/message', { preHandler: app.optionalAuth }, async (request) => {
      const { text, language } = parse(messageSchema, request.body);
      return assistant.answer(text, language, request.user ? { id: request.user.id, role: request.user.role } : null);
    });
  };
}
