import type { Db } from '../../db/index.js';
import { conflict, forbidden, notFound } from '../../lib/errors.js';
import { shortHash, slugify } from '../../lib/slug.js';
import { money, type I18nName } from '../catalog/service.js';
import { recordRetailPrices } from '../catalog/price-snapshots.js';
import { createOwnedSupplier, type SupplierRow } from '../suppliers/service.js';

/**
 * Склад фермера. Фермер на Plon — поставщик: каждая его позиция — это предложение
 * (supplier_offers) на товар каталога. Цена, которую он ставит, участвует в выборе
 * лучшего предложения наравне с прайс-листами оптовиков.
 */

export interface FarmerProductInput {
  /** Продавать уже существующий товар каталога вместо заведения нового. */
  productId?: string;
  name: string;
  nameI18n?: I18nName;
  emoji?: string;
  categorySlug?: string;
  description?: string;
  unit: string;
  /** Цена в основных единицах валюты (злотых): 12.5 = 12,50 zł. */
  price: number;
  stock: number;
  minOrder?: number;
  /** Максимум в одном заказе; null — без ограничения. */
  maxOrder?: number | null;
  isAvailable?: boolean;
}

export type FarmerProductPatch = Partial<Omit<FarmerProductInput, 'productId'>>;

interface FarmerRow {
  offer_id: string;
  product_id: string;
  slug: string;
  sku: string;
  name: string;
  name_i18n: unknown;
  emoji: string | null;
  description: string | null;
  unit: string;
  owner_supplier_id: string | null;
  category_slug: string | null;
  category_name: string | null;
  category_name_i18n: unknown;
  price_minor: string | number;
  currency: string;
  stock: number;
  min_order: number;
  max_order: number | null;
  is_active: boolean;
  updated_at: Date | string;
  retail_minor: string | number | null;
  retail_currency: string | null;
  best_supplier_id: string | null;
}

const toI18n = (value: unknown): I18nName => (value && typeof value === 'object' ? (value as I18nName) : {});
const toMinor = (amount: number) => Math.round(amount * 100);

export class FarmerService {
  constructor(private readonly db: Db) {}

  /** Карточка поставщика фермера; если её почему-то нет (учётку завели вручную) — создаём. */
  async supplierOf(userId: string, db: Db = this.db): Promise<SupplierRow> {
    const found = await db.query<SupplierRow>('SELECT * FROM suppliers WHERE owner_user_id = $1', [userId]);
    if (found.rows[0]) return found.rows[0];

    const user = await db.query<{ email: string; company_name: string | null; phone: string | null; role: string }>(
      'SELECT email, company_name, phone, role FROM users WHERE id = $1',
      [userId],
    );
    const row = user.rows[0];
    if (!row) throw notFound('Пользователь не найден');
    if (row.role !== 'farmer') throw forbidden('Склад доступен только фермерам');

    return createOwnedSupplier(db, {
      userId,
      name: row.company_name ?? row.email,
      contactEmail: row.email,
      contactPhone: row.phone,
    });
  }

  async listProducts(userId: string) {
    const supplier = await this.supplierOf(userId);
    const { rows } = await this.db.query<FarmerRow>(`${this.selectSql()} WHERE o.supplier_id = $1 ORDER BY p.name`, [
      supplier.id,
    ]);
    return { supplier: this.mapSupplier(supplier), items: rows.map((r) => this.mapRow(r, supplier.id)) };
  }

  async getProduct(userId: string, offerId: string) {
    const supplier = await this.supplierOf(userId);
    return this.mapRow(await this.loadOwnRow(this.db, supplier.id, offerId), supplier.id);
  }

  async createProduct(userId: string, input: FarmerProductInput) {
    return this.db.transaction(async (tx) => {
      const supplier = await this.supplierOf(userId, tx);
      const productId = input.productId
        ? await this.requireProduct(tx, input.productId)
        : ((await this.findProductByName(tx, input)) ?? (await this.createCatalogProduct(tx, supplier, input)));

      const duplicate = await tx.query('SELECT 1 FROM supplier_offers WHERE supplier_id = $1 AND product_id = $2', [
        supplier.id,
        productId,
      ]);
      if (duplicate.rows.length > 0) {
        throw conflict('Этот товар уже есть на вашем складе — измените существующую позицию');
      }

      const product = await tx.query<{ sku: string }>('SELECT sku FROM products WHERE id = $1', [productId]);
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO supplier_offers
           (supplier_id, product_id, supplier_sku, name_raw, price_minor, currency, stock, min_order, max_order, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING id`,
        [
          supplier.id,
          productId,
          product.rows[0]!.sku,
          input.name,
          toMinor(input.price),
          supplier.currency.trim(),
          input.stock,
          Math.max(1, input.minOrder ?? 1),
          input.maxOrder ?? null,
          input.isAvailable ?? true,
        ],
      );
      const offerId = rows[0]!.id;

      await this.recordCost(tx, offerId);
      await recordRetailPrices(tx, [productId]);
      return this.mapRow(await this.loadOwnRow(tx, supplier.id, offerId), supplier.id);
    });
  }

  async updateProduct(userId: string, offerId: string, patch: FarmerProductPatch) {
    return this.db.transaction(async (tx) => {
      const supplier = await this.supplierOf(userId, tx);
      const current = await this.loadOwnRow(tx, supplier.id, offerId);

      const touchesProduct =
        patch.name !== undefined ||
        patch.nameI18n !== undefined ||
        patch.emoji !== undefined ||
        patch.categorySlug !== undefined ||
        patch.description !== undefined ||
        patch.unit !== undefined;

      if (touchesProduct) {
        // Карточку товара меняет только тот, кто её завёл; общий товар каталога — нет.
        if (current.owner_supplier_id !== supplier.id) {
          throw forbidden('Этот товар ведёт площадка — можно менять только цену, остаток и доступность');
        }
        const categoryId = patch.categorySlug !== undefined ? await this.categoryId(tx, patch.categorySlug) : undefined;
        await tx.query(
          `UPDATE products SET
             name        = COALESCE($2, name),
             name_i18n   = COALESCE($3::jsonb, name_i18n),
             emoji       = COALESCE($4, emoji),
             description = COALESCE($5, description),
             unit        = COALESCE($6, unit),
             category_id = CASE WHEN $7::boolean THEN $8::uuid ELSE category_id END,
             updated_at  = now()
           WHERE id = $1`,
          [
            current.product_id,
            patch.name ?? null,
            patch.nameI18n ? JSON.stringify(patch.nameI18n) : null,
            patch.emoji ?? null,
            patch.description ?? null,
            patch.unit ?? null,
            categoryId !== undefined,
            categoryId ?? null,
          ],
        );
      }

      await tx.query(
        `UPDATE supplier_offers SET
           price_minor = COALESCE($2, price_minor),
           stock       = COALESCE($3, stock),
           min_order   = COALESCE($4, min_order),
           is_active   = COALESCE($5, is_active),
           name_raw    = COALESCE($6, name_raw),
           max_order   = CASE WHEN $7::boolean THEN $8::integer ELSE max_order END,
           updated_at  = now()
         WHERE id = $1`,
        [
          offerId,
          patch.price !== undefined ? toMinor(patch.price) : null,
          patch.stock ?? null,
          patch.minOrder !== undefined ? Math.max(1, patch.minOrder) : null,
          patch.isAvailable ?? null,
          patch.name ?? null,
          patch.maxOrder !== undefined,
          patch.maxOrder ?? null,
        ],
      );

      const priceChanged = patch.price !== undefined && toMinor(patch.price) !== Number(current.price_minor);
      const stockChanged = patch.stock !== undefined && patch.stock !== current.stock;
      if (priceChanged || stockChanged) await this.recordCost(tx, offerId);

      await recordRetailPrices(tx, [current.product_id]);
      return this.mapRow(await this.loadOwnRow(tx, supplier.id, offerId), supplier.id);
    });
  }

  async deleteProduct(userId: string, offerId: string) {
    await this.db.transaction(async (tx) => {
      const supplier = await this.supplierOf(userId, tx);
      const current = await this.loadOwnRow(tx, supplier.id, offerId);

      await tx.query('DELETE FROM supplier_offers WHERE id = $1', [offerId]);

      // Свой товар без других продавцов убираем из каталога, чтобы не висела пустая карточка.
      if (current.owner_supplier_id === supplier.id) {
        await tx.query(
          `UPDATE products SET status = 'archived', updated_at = now()
            WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM supplier_offers WHERE product_id = $1)`,
          [current.product_id],
        );
      }
      await recordRetailPrices(tx, [current.product_id]);
    });
  }

  // ------------------------------ Вспомогательное ------------------------------

  private selectSql() {
    return `
      SELECT o.id AS offer_id, p.id AS product_id, p.slug, p.sku, p.name, p.name_i18n, p.emoji,
             p.description, p.unit, p.owner_supplier_id,
             c.slug AS category_slug, c.name AS category_name, c.name_i18n AS category_name_i18n,
             o.price_minor, o.currency, o.stock, o.min_order, o.max_order, o.is_active, o.updated_at,
             v.price_minor AS retail_minor, v.currency AS retail_currency, v.supplier_id AS best_supplier_id
        FROM supplier_offers o
        JOIN products p          ON p.id = o.product_id
        LEFT JOIN categories c   ON c.id = p.category_id
        LEFT JOIN v_product_price v ON v.product_id = p.id`;
  }

  private async loadOwnRow(db: Db, supplierId: string, offerId: string): Promise<FarmerRow> {
    const { rows } = await db.query<FarmerRow & { supplier_id: string }>(
      `${this.selectSql().replace('SELECT o.id AS offer_id', 'SELECT o.supplier_id, o.id AS offer_id')} WHERE o.id = $1`,
      [offerId],
    );
    const row = rows[0];
    // Чужое предложение и несуществующее неразличимы: не раскрываем, что у кого на складе.
    if (!row || row.supplier_id !== supplierId) throw notFound('Позиция не найдена на вашем складе');
    return row;
  }

  private mapRow(row: FarmerRow, supplierId: string) {
    return {
      offerId: row.offer_id,
      productId: row.product_id,
      slug: row.slug,
      sku: row.sku,
      name: row.name,
      nameI18n: toI18n(row.name_i18n),
      emoji: row.emoji,
      description: row.description,
      unit: row.unit,
      category: row.category_slug
        ? { slug: row.category_slug, name: row.category_name ?? '', nameI18n: toI18n(row.category_name_i18n) }
        : null,
      price: money(row.price_minor, row.currency)!,
      stock: row.stock,
      minOrder: row.min_order,
      maxOrder: row.max_order,
      isAvailable: row.is_active,
      /** Цена, которую сейчас видит ресторан (с учётом наценки площадки). */
      retailPrice: money(row.retail_minor, row.retail_currency),
      /** Именно это предложение сейчас определяет цену в каталоге. */
      isBestOffer: row.best_supplier_id === supplierId,
      /** Можно ли менять карточку товара (название, категорию) или только цену и остаток. */
      canEditProduct: row.owner_supplier_id === supplierId,
      updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
    };
  }

  private mapSupplier(row: SupplierRow) {
    return { id: row.id, name: row.name, code: row.code, currency: row.currency.trim(), isLocal: row.is_local };
  }

  private async recordCost(db: Db, offerId: string) {
    await db.query(
      `INSERT INTO offer_price_history (offer_id, price_minor, currency, stock)
       SELECT id, price_minor, currency, stock FROM supplier_offers WHERE id = $1`,
      [offerId],
    );
  }

  private async requireProduct(db: Db, productId: string): Promise<string> {
    const { rows } = await db.query<{ id: string }>("SELECT id FROM products WHERE id = $1 AND status <> 'archived'", [
      productId,
    ]);
    if (!rows[0]) throw notFound('Товар каталога не найден');
    return rows[0].id;
  }

  /** Тот же товар уже есть в каталоге под этим названием на любом языке — продаём его, а не дублируем. */
  private async findProductByName(db: Db, input: FarmerProductInput): Promise<string | null> {
    const names = [input.name, ...Object.values(input.nameI18n ?? {})].filter((n): n is string => Boolean(n?.trim()));
    const { rows } = await db.query<{ id: string }>(
      `SELECT id FROM products
        WHERE status <> 'archived'
          AND (lower(name) = ANY ($1::text[])
               OR EXISTS (SELECT 1 FROM jsonb_each_text(name_i18n) e WHERE lower(e.value) = ANY ($1::text[])))
        LIMIT 1`,
      [names.map((n) => n.trim().toLowerCase())],
    );
    return rows[0]?.id ?? null;
  }

  private async createCatalogProduct(db: Db, supplier: SupplierRow, input: FarmerProductInput): Promise<string> {
    const count = await db.query<{ n: string }>('SELECT count(*) AS n FROM products WHERE owner_supplier_id = $1', [
      supplier.id,
    ]);
    const sku = `FARM-${shortHash(supplier.id).toUpperCase()}-${Number(count.rows[0]?.n ?? 0) + 1}`;
    const slug = `${slugify(input.name, 90)}-${shortHash(sku)}`;
    const categoryId = input.categorySlug ? await this.categoryId(db, input.categorySlug) : null;

    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO products (sku, slug, name, name_i18n, emoji, description, unit, category_id, owner_supplier_id, tags)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9, $10::text[])
       RETURNING id`,
      [
        sku,
        slug,
        input.name,
        JSON.stringify(input.nameI18n ?? {}),
        input.emoji ?? null,
        input.description ?? null,
        input.unit,
        categoryId,
        supplier.id,
        supplier.is_local ? ['local-farmers'] : [],
      ],
    );
    return rows[0]!.id;
  }

  private async categoryId(db: Db, slug: string): Promise<string | null> {
    if (!slug) return null;
    const { rows } = await db.query<{ id: string }>('SELECT id FROM categories WHERE slug = $1', [slug]);
    if (!rows[0]) throw notFound(`Категория «${slug}» не найдена`);
    return rows[0].id;
  }
}
