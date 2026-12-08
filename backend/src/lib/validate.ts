import { z } from 'zod';
import { badRequest } from './errors.js';

/** Разбирает данные схемой zod и превращает ошибку в 400 с понятным списком полей. */
export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data);
  if (!result.success) {
    const details = result.error.issues.map((issue) => ({
      field: issue.path.join('.') || '(корень)',
      message: issue.message,
    }));
    throw badRequest('Некорректные данные запроса', details);
  }
  return result.data;
}

export const uuidSchema = z.string().uuid('Ожидается UUID');

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type Pagination = z.infer<typeof paginationSchema>;

export const offsetOf = (p: Pagination) => (p.page - 1) * p.limit;

export function pageMeta(p: Pagination, total: number) {
  return {
    page: p.page,
    limit: p.limit,
    total,
    pages: Math.max(1, Math.ceil(total / p.limit)),
  };
}
