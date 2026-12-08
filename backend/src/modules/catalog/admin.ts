import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../../db/index.js';
import { conflict, notFound } from '../../lib/errors.js';
import { slugify } from '../../lib/slug.js';
import { parse, uuidSchema } from '../../lib/validate.js';

/** Ручное ведение каталога: то, что не приходит из прайс-листов. */
export class CatalogAdminService {
  constructor(private readonly db: Db) {}

  async createCategory(input: { name: string; slug?: string; parentId?: string | null; sortOrder?: number }) {
    const slug = input.slug ?? slugify(input.name);
    const exists = await this.db.query('SELECT 1 FROM categories WHERE slug = $1', [slug]);
    if (exists.rows.length > 0) throw conflict(`Категория со slug «${slug}» уже существует`);

    const { rows } = await this.db.query<{ id: string }>(
      `INSERT INTO categories (slug, name, parent_id, sort_order)
       VALUES ($1, $2, $3, COALESCE($4, 0)) RETURNING id`,
      [slug, input.name, input.parentId ?? null, input.sortOrder ?? null],
    );
    return { id: rows[0]!.id, slug };
  }

  async updateCategory(
    id: string,
    input: { name?: string; slug?: string; parentId?: string | null; sortOrder?: number; isActive?: boolean },
  ) {
    const { rows } = await this.db.query<{ id: string }>(
      `UPDATE categories SET
         name       = COALESCE($2, name),
         slug       = COALESCE($3, slug),
         parent_id  = CASE WHEN $4::boolean THEN $5::uuid ELSE parent_id END,
         sort_order = COALESCE($6, sort_order),
         is_active  = COALESCE($7, is_active),
         updated_at = now()
       WHERE id = $1 RETURNING id`,
      [
        id,
        input.name ?? null,
        input.slug ?? null,
        input.parentId !== undefined,
        input.parentId ?? null,
        input.sortOrder ?? null,
        input.isActive ?? null,
      ],
    );
    if (!rows[0]) throw notFound('Категория не найдена');
    return { id };
  }

  async deleteCategory(id: string) {
    const res = await this.db.query('DELETE FROM categories WHERE id = $1', [id]);
    if (res.rowCount === 0) throw notFound('Категория не найдена');
  }

  async createProduct(input: {
    sku: string;
    name: string;
    slug?: string;
    description?: string | null;
    brand?: string | null;
    barcode?: string | null;
    categoryId?: string | null;
    unit?: string;
    images?: string[];
    attributes?: Record<string, unknown>;
    status?: 'draft' | 'active' | 'archived';
  }) {
    const slug = input.slug ?? slugify(`${input.name}-${input.sku}`);
    const exists = await this.db.query('SELECT 1 FROM products WHERE sku = $1 OR slug = $2', [input.sku, slug]);
    if (exists.rows.length > 0) throw conflict('Товар с таким артикулом или slug уже существует');

    const { rows } = await this.db.query<{ id: string }>(
      `INSERT INTO products (sku, slug, name, description, brand, barcode, category_id, unit, images, attributes, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, COALESCE($8, 'шт'), COALESCE($9::jsonb, '[]'::jsonb),
               COALESCE($10::jsonb, '{}'::jsonb), COALESCE($11, 'active'))
       RETURNING id`,
      [
        input.sku,
        slug,
        input.name,
        input.description ?? null,
        input.brand ?? null,
        input.barcode ?? null,
        input.categoryId ?? null,
        input.unit ?? null,
        input.images ? JSON.stringify(input.images) : null,
        input.attributes ? JSON.stringify(input.attributes) : null,
        input.status ?? null,
      ],
    );
    return { id: rows[0]!.id, slug };
  }

  async updateProduct(
    id: string,
    input: {
      name?: string;
      description?: string | null;
      brand?: string | null;
      barcode?: string | null;
      categoryId?: string | null;
      unit?: string;
      images?: string[];
      attributes?: Record<string, unknown>;
      status?: 'draft' | 'active' | 'archived';
    },
  ) {
    const { rows } = await this.db.query<{ id: string }>(
      `UPDATE products SET
         name        = COALESCE($2, name),
         description = COALESCE($3, description),
         brand       = COALESCE($4, brand),
         barcode     = COALESCE($5, barcode),
         category_id = CASE WHEN $6::boolean THEN $7::uuid ELSE category_id END,
         unit        = COALESCE($8, unit),
         images      = COALESCE($9::jsonb, images),
         attributes  = COALESCE($10::jsonb, attributes),
         status      = COALESCE($11, status),
         updated_at  = now()
       WHERE id = $1 RETURNING id`,
      [
        id,
        input.name ?? null,
        input.description ?? null,
        input.brand ?? null,
        input.barcode ?? null,
        input.categoryId !== undefined,
        input.categoryId ?? null,
        input.unit ?? null,
        input.images ? JSON.stringify(input.images) : null,
        input.attributes ? JSON.stringify(input.attributes) : null,
        input.status ?? null,
      ],
    );
    if (!rows[0]) throw notFound('Товар не найден');
    return { id };
  }

  async deleteProduct(id: string) {
    const res = await this.db.query('DELETE FROM products WHERE id = $1', [id]);
    if (res.rowCount === 0) throw notFound('Товар не найден');
  }

  /** Привязать предложение поставщика к товару вручную (когда автосопоставление не сработало). */
  async linkOffer(offerId: string, productId: string | null) {
    const res = await this.db.query('UPDATE supplier_offers SET product_id = $2, updated_at = now() WHERE id = $1', [
      offerId,
      productId,
    ]);
    if (res.rowCount === 0) throw notFound('Предложение не найдено');
  }

  /** Предложения, которые импорт не смог сопоставить с товарами. */
  async unmatchedOffers(limit = 50) {
    const { rows } = await this.db.query<{
      id: string;
      supplier_sku: string;
      name_raw: string | null;
      brand_raw: string | null;
      barcode: string | null;
      price_minor: string | number;
      currency: string;
      supplier_code: string;
    }>(
      `SELECT o.id, o.supplier_sku, o.name_raw, o.brand_raw, o.barcode, o.price_minor, o.currency,
              s.code AS supplier_code
         FROM supplier_offers o
         JOIN suppliers s ON s.id = o.supplier_id
        WHERE o.product_id IS NULL AND o.is_active
        ORDER BY o.last_seen_at DESC
        LIMIT $1`,
      [limit],
    );

    return rows.map((r) => ({
      id: r.id,
      supplierCode: r.supplier_code,
      supplierSku: r.supplier_sku,
      name: r.name_raw,
      brand: r.brand_raw,
      barcode: r.barcode,
      cost: { minor: Number(r.price_minor), amount: Number(r.price_minor) / 100, currency: r.currency.trim() },
    }));
  }
}

const categorySchema = z.object({
  name: z.string().trim().min(1).max(200),
  slug: z.string().trim().min(1).max(200).optional(),
  parentId: uuidSchema.nullable().optional(),
  sortOrder: z.number().int().optional(),
});

const productSchema = z.object({
  sku: z.string().trim().min(1).max(100),
  name: z.string().trim().min(1).max(500),
  slug: z.string().trim().min(1).max(300).optional(),
  description: z.string().max(20_000).nullable().optional(),
  brand: z.string().trim().max(200).nullable().optional(),
  barcode: z.string().trim().max(64).nullable().optional(),
  categoryId: uuidSchema.nullable().optional(),
  unit: z.string().trim().max(32).optional(),
  images: z.array(z.string().url()).optional(),
  attributes: z.record(z.string(), z.unknown()).optional(),
  status: z.enum(['draft', 'active', 'archived']).optional(),
});

export function catalogAdminRoutes(admin: CatalogAdminService) {
  return async function routes(app: FastifyInstance) {
    const staff = { preHandler: app.requireRole('manager', 'admin') };
    const idParam = z.object({ id: uuidSchema });

    app.post('/categories', staff, async (request, reply) =>
      reply.code(201).send(await admin.createCategory(parse(categorySchema, request.body))),
    );

    app.patch('/categories/:id', staff, async (request) => {
      const { id } = parse(idParam, request.params);
      return admin.updateCategory(id, parse(categorySchema.partial().extend({ isActive: z.boolean().optional() }), request.body));
    });

    app.delete('/categories/:id', staff, async (request, reply) => {
      const { id } = parse(idParam, request.params);
      await admin.deleteCategory(id);
      return reply.code(204).send();
    });

    app.post('/products', staff, async (request, reply) =>
      reply.code(201).send(await admin.createProduct(parse(productSchema, request.body))),
    );

    app.patch('/products/:id', staff, async (request) => {
      const { id } = parse(idParam, request.params);
      return admin.updateProduct(id, parse(productSchema.partial().omit({ sku: true, slug: true }), request.body));
    });

    app.delete('/products/:id', staff, async (request, reply) => {
      const { id } = parse(idParam, request.params);
      await admin.deleteProduct(id);
      return reply.code(204).send();
    });

    app.get('/offers/unmatched', staff, async () => ({ items: await admin.unmatchedOffers() }));

    app.patch('/offers/:id/link', staff, async (request, reply) => {
      const { id } = parse(idParam, request.params);
      const { productId } = parse(z.object({ productId: uuidSchema.nullable() }), request.body);
      await admin.linkOffer(id, productId);
      return reply.code(204).send();
    });
  };
}
