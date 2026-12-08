import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { paginationSchema, parse, uuidSchema } from '../../lib/validate.js';
import type { SupplierService } from './service.js';

const supplierBase = {
  name: z.string().trim().min(1).max(200),
  isActive: z.boolean().optional(),
  priority: z.number().int().min(0).max(10_000).optional(),
  currency: z.string().trim().length(3).toUpperCase().optional(),
  defaultMarkupPercent: z.number().min(-100).max(10_000).optional(),
  autoCreateProducts: z.boolean().optional(),
  columnMapping: z.record(z.string(), z.string()).optional(),
  contactEmail: z.string().email().nullable().optional(),
  contactPhone: z.string().trim().max(32).nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
  isLocal: z.boolean().optional(),
  city: z.string().trim().max(120).nullable().optional(),
  // Шаг округления розничной цены: 1 — до гроша/копейки, 100 — до целой единицы валюты.
  priceRoundMinor: z.number().int().min(1).max(100_000).optional(),
};

const createSchema = z.object({
  code: z.string().trim().min(2).max(50).regex(/^[a-zA-Z0-9_-]+$/, 'Код: латиница, цифры, дефис'),
  ...supplierBase,
});

const updateSchema = z.object({
  code: createSchema.shape.code.optional(),
  ...supplierBase,
  name: supplierBase.name.optional(),
});

const pricingRuleSchema = z.object({
  name: z.string().trim().min(1).max(200),
  supplierId: uuidSchema.nullable().optional(),
  categoryId: uuidSchema.nullable().optional(),
  brand: z.string().trim().min(1).max(200).nullable().optional(),
  markupPercent: z.number().min(-100).max(10_000),
  roundToMinor: z.number().int().min(1).max(100_000).optional(),
  priority: z.number().int().min(0).max(10_000).optional(),
  isActive: z.boolean().optional(),
});

export function supplierRoutes(suppliers: SupplierService) {
  return async function routes(app: FastifyInstance) {
    // Читать справочник поставщиков могут менеджеры, менять — только администратор.
    const staff = { preHandler: app.requireRole('manager', 'admin') };
    const adminOnly = { preHandler: app.requireRole('admin') };

    app.get('/suppliers', staff, async (request) => {
      const page = parse(paginationSchema, request.query);
      return suppliers.list(page);
    });

    app.get('/suppliers/:id', staff, async (request) => {
      const { id } = parse(z.object({ id: uuidSchema }), request.params);
      const [supplier, stats] = await Promise.all([suppliers.get(id), suppliers.stats(id)]);
      return { supplier, stats };
    });

    app.post('/suppliers', adminOnly, async (request, reply) => {
      const body = parse(createSchema, request.body);
      return reply.code(201).send({ supplier: await suppliers.create(body) });
    });

    app.patch('/suppliers/:id', adminOnly, async (request) => {
      const { id } = parse(z.object({ id: uuidSchema }), request.params);
      const body = parse(updateSchema, request.body);
      return { supplier: await suppliers.update(id, body) };
    });

    app.delete('/suppliers/:id', adminOnly, async (request, reply) => {
      const { id } = parse(z.object({ id: uuidSchema }), request.params);
      await suppliers.remove(id);
      return reply.code(204).send();
    });

    // ---------------------------- Правила наценки ----------------------------

    app.get('/pricing-rules', staff, async () => ({ items: await suppliers.listPricingRules() }));

    app.post('/pricing-rules', adminOnly, async (request, reply) => {
      const body = parse(pricingRuleSchema, request.body);
      return reply.code(201).send(await suppliers.createPricingRule(body));
    });

    app.delete('/pricing-rules/:id', adminOnly, async (request, reply) => {
      const { id } = parse(z.object({ id: uuidSchema }), request.params);
      await suppliers.removePricingRule(id);
      return reply.code(204).send();
    });
  };
}
