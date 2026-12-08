import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { paginationSchema, parse, uuidSchema } from '../../lib/validate.js';
import type { CatalogService } from './service.js';

const booleanish = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
  .transform((v) => v === true || v === 'true' || v === '1');

/** «a,b,c» или повторяющийся параметр -> массив непустых строк. */
const listParam = z
  .union([z.string(), z.array(z.string())])
  .transform((v) => (Array.isArray(v) ? v : v.split(',')).map((s) => s.trim()).filter(Boolean))
  .pipe(z.array(z.string().min(1).max(100)).max(30));

const listQuerySchema = paginationSchema.extend({
  q: z.string().trim().min(1).max(200).optional(),
  /** Одна категория — прежний параметр, оставлен для совместимости. */
  category: z.string().trim().min(1).max(200).optional(),
  categories: listParam.optional(),
  tags: listParam.optional(),
  brand: z.string().trim().min(1).max(200).optional(),
  supplierId: uuidSchema.optional(),
  minPrice: z.coerce.number().min(0).optional(),
  maxPrice: z.coerce.number().min(0).optional(),
  inStock: booleanish.optional(),
  hasPrice: booleanish.optional(),
  sort: z.enum(['relevance', 'price_asc', 'price_desc', 'name', 'new']).optional(),
});

/** Закупочные цены и предложения поставщиков видят только сотрудники площадки. */
const isStaff = (role?: string) => role === 'manager' || role === 'admin';

export function catalogRoutes(catalog: CatalogService) {
  return async function routes(app: FastifyInstance) {
    app.get('/categories', async () => ({ items: await catalog.listCategories() }));

    app.get('/brands', async () => ({ items: await catalog.listBrands() }));

    app.get('/products', { preHandler: app.optionalAuth }, async (request) => {
      const query = parse(listQuerySchema, request.query);
      const categories = [...(query.categories ?? []), ...(query.category ? [query.category] : [])];
      return catalog.listProducts(
        {
          q: query.q,
          categories: categories.length ? categories : undefined,
          tags: query.tags,
          brand: query.brand,
          supplierId: query.supplierId,
          minPrice: query.minPrice,
          maxPrice: query.maxPrice,
          inStock: query.inStock,
          hasPrice: query.hasPrice,
          sort: query.sort,
        },
        { page: query.page, limit: query.limit },
        isStaff(request.user?.role),
      );
    });

    // Карточка доступна и по slug, и по id: интерфейс хранит в корзине id.
    app.get('/products/:slug', { preHandler: app.optionalAuth }, async (request) => {
      const { slug } = parse(z.object({ slug: z.string().min(1).max(300) }), request.params);
      return catalog.getProduct(slug, isStaff(request.user?.role));
    });

    // Динамика розничной цены — публичная: её видит покупатель на карточке товара.
    app.get('/products/:id/price-trend', async (request) => {
      const { id } = parse(z.object({ id: uuidSchema }), request.params);
      const { days } = parse(z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }), request.query);
      return catalog.priceTrend(id, days);
    });

    app.get(
      '/products/:id/price-history',
      { preHandler: app.requireRole('manager', 'admin') },
      async (request) => {
        const { id } = parse(z.object({ id: uuidSchema }), request.params);
        return { items: await catalog.priceHistory(id) };
      },
    );
  };
}
