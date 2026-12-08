import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { parse, uuidSchema } from '../../lib/validate.js';
import type { FarmerService } from './service.js';

const i18nSchema = z
  .object({
    PL: z.string().trim().max(200).optional(),
    UA: z.string().trim().max(200).optional(),
    RU: z.string().trim().max(200).optional(),
    EN: z.string().trim().max(200).optional(),
  })
  .strict();

const productFields = {
  name: z.string().trim().min(2, 'Название — минимум 2 символа').max(200),
  nameI18n: i18nSchema.optional(),
  emoji: z.string().trim().max(16).optional(),
  categorySlug: z.string().trim().min(1).max(100).optional(),
  description: z.string().trim().max(5000).optional(),
  unit: z.string().trim().min(1).max(16),
  price: z.number().positive('Цена должна быть больше нуля').max(1_000_000),
  stock: z.number().int().min(0).max(10_000_000),
  minOrder: z.number().int().min(1).max(1_000_000).optional(),
  maxOrder: z.number().int().min(1).max(10_000_000).nullable().optional(),
  isAvailable: z.boolean().optional(),
};

const orderLimits = (v: { minOrder?: number | undefined; maxOrder?: number | null | undefined }) =>
  v.maxOrder === undefined || v.maxOrder === null || v.minOrder === undefined || v.maxOrder >= v.minOrder;

const createSchema = z
  .object({ productId: uuidSchema.optional(), ...productFields })
  .refine(orderLimits, { message: 'Максимальный заказ не может быть меньше минимального', path: ['maxOrder'] });
const patchSchema = z
  .object(productFields)
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Нечего менять')
  .refine(orderLimits, { message: 'Максимальный заказ не может быть меньше минимального', path: ['maxOrder'] });

export function farmerRoutes(farmer: FarmerService) {
  return async function routes(app: FastifyInstance) {
    const onlyFarmer = { preHandler: app.requireRole('farmer') };
    const offerParam = z.object({ id: uuidSchema });

    app.get('/products', onlyFarmer, async (request) => farmer.listProducts(request.user!.id));

    app.get('/products/:id', onlyFarmer, async (request) => {
      const { id } = parse(offerParam, request.params);
      return { item: await farmer.getProduct(request.user!.id, id) };
    });

    app.post('/products', onlyFarmer, async (request, reply) => {
      const body = parse(createSchema, request.body);
      return reply.code(201).send({ item: await farmer.createProduct(request.user!.id, body) });
    });

    app.patch('/products/:id', onlyFarmer, async (request) => {
      const { id } = parse(offerParam, request.params);
      const body = parse(patchSchema, request.body);
      return { item: await farmer.updateProduct(request.user!.id, id, body) };
    });

    app.delete('/products/:id', onlyFarmer, async (request, reply) => {
      const { id } = parse(offerParam, request.params);
      await farmer.deleteProduct(request.user!.id, id);
      return reply.code(204).send();
    });
  };
}
