import type { Db } from '../../db/index.js';
import { notFound } from '../../lib/errors.js';
import { offsetOf, pageMeta, type Pagination } from '../../lib/validate.js';

export interface Money {
  minor: number;
  amount: number;
  currency: string;
}

/** Название на языках интерфейса Plon: PL, UA, RU, EN. */
export type I18nName = Partial<Record<'PL' | 'UA' | 'RU' | 'EN', string>>;

export interface CategoryNode {
  id: string;
  parentId: string | null;
  slug: string;
  name: string;
  nameI18n: I18nName;
  icon: string | null;
  sortOrder: number;
  productCount: number;
  children: CategoryNode[];
}

export interface ProductListItem {
  id: string;
  sku: string;
  slug: string;
  name: string;
  nameI18n: I18nName;
  emoji: string | null;
  brand: string | null;
  unit: string;
  images: string[];
  /** Метки витрины: 'ai-recommended', 'local-farmers', 'fast-delivery'. */
  tags: string[];
  category: { id: string; slug: string; name: string; nameI18n: I18nName } | null;
  /** Поставщик, чьё предложение сейчас определяет цену. */
  supplier: { id: string; name: string; isLocal: boolean; city: string | null } | null;
  price: Money | null;
  stock: number;
  inStock: boolean;
  minOrder: number;
  /** Только для сотрудников: закупочная цена лучшего предложения. */
  cost?: Money | null;
}

export interface ProductFilters {
  q?: string | undefined;
  /** Слаги категорий (с вложенными); товар подходит, если попал хотя бы в одну. */
  categories?: string[] | undefined;
  /** Метки; товар подходит, только если у него есть все перечисленные. */
  tags?: string[] | undefined;
  brand?: string | undefined;
  supplierId?: string | undefined;
  minPrice?: number | undefined;
  maxPrice?: number | undefined;
  inStock?: boolean | undefined;
  hasPrice?: boolean | undefined;
  status?: 'draft' | 'active' | 'archived' | undefined;
  sort?: 'relevance' | 'price_asc' | 'price_desc' | 'name' | 'new' | undefined;
}

export const money = (minor: unknown, currency: unknown): Money | null => {
  if (minor === null || minor === undefined) return null;
  const value = typeof minor === 'string' ? Number(minor) : (minor as number);
  if (!Number.isFinite(value)) return null;
  return { minor: value, amount: value / 100, currency: String(currency ?? 'PLN').trim() };
};

const iso = (v: Date | string) => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());

const toStringArray = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];

const toI18n = (value: unknown): I18nName =>
  value && typeof value === 'object' ? (value as I18nName) : {};

interface ProductRow {
  id: string;
  sku: string;
  slug: string;
  name: string;
  name_i18n: unknown;
  emoji: string | null;
  description: string | null;
  brand: string | null;
  barcode: string | null;
  unit: string;
  images: unknown;
  attributes: unknown;
  effective_tags: string[] | null;
  status: string;
  created_at: Date | string;
  category_id: string | null;
  category_slug: string | null;
  category_name: string | null;
  category_name_i18n: unknown;
  price_minor: string | number | null;
  cost_minor: string | number | null;
  currency: string | null;
  stock: number | null;
  min_order: number | null;
  supplier_id: string | null;
  supplier_name: string | null;
  supplier_is_local: boolean | null;
  supplier_city: string | null;
  markup_percent: string | number | null;
}

/**
 * Общая часть запроса витрины. Метка 'local-farmers' вычисляется: товар «от местного
 * фермера», если цену сейчас даёт местный поставщик, — а не потому, что так однажды записали.
 */
const PRODUCT_FROM = `
  FROM products p
  LEFT JOIN v_product_price pr ON pr.product_id = p.id
  LEFT JOIN suppliers bs       ON bs.id = pr.supplier_id
  LEFT JOIN categories c       ON c.id = p.category_id
  CROSS JOIN LATERAL (
    SELECT CASE
             WHEN bs.is_local AND NOT ('local-farmers' = ANY (p.tags)) THEN p.tags || ARRAY['local-farmers']
             ELSE p.tags
           END AS effective_tags
  ) t`;

const PRODUCT_COLUMNS = `
  p.id, p.sku, p.slug, p.name, p.name_i18n, p.emoji, p.description, p.brand, p.barcode, p.unit,
  p.images, p.attributes, p.status, p.created_at, t.effective_tags,
  p.category_id, c.slug AS category_slug, c.name AS category_name, c.name_i18n AS category_name_i18n,
  pr.price_minor, pr.cost_minor, pr.currency, pr.stock, pr.min_order, pr.supplier_id, pr.markup_percent,
  bs.name AS supplier_name, bs.is_local AS supplier_is_local, bs.city AS supplier_city`;

function mapProduct(row: ProductRow, includeCost: boolean): ProductListItem {
  const item: ProductListItem = {
    id: row.id,
    sku: row.sku,
    slug: row.slug,
    name: row.name,
    nameI18n: toI18n(row.name_i18n),
    emoji: row.emoji,
    brand: row.brand,
    unit: row.unit,
    images: toStringArray(row.images),
    tags: row.effective_tags ?? [],
    category: row.category_id
      ? {
          id: row.category_id,
          slug: row.category_slug ?? '',
          name: row.category_name ?? '',
          nameI18n: toI18n(row.category_name_i18n),
        }
      : null,
    supplier: row.supplier_id
      ? {
          id: row.supplier_id,
          name: row.supplier_name ?? '',
          isLocal: Boolean(row.supplier_is_local),
          city: row.supplier_city,
        }
      : null,
    price: money(row.price_minor, row.currency),
    stock: row.stock ?? 0,
    inStock: (row.stock ?? 0) > 0,
    minOrder: row.min_order ?? 1,
  };
  if (includeCost) item.cost = money(row.cost_minor, row.currency);
  return item;
}

export class CatalogService {
  constructor(private readonly db: Db) {}

  async listCategories(): Promise<CategoryNode[]> {
    const { rows } = await this.db.query<{
      id: string;
      parent_id: string | null;
      slug: string;
      name: string;
      name_i18n: unknown;
      icon: string | null;
      sort_order: number;
      product_count: string | number;
    }>(
      `SELECT c.id, c.parent_id, c.slug, c.name, c.name_i18n, c.icon, c.sort_order,
              (SELECT count(*) FROM products p
                WHERE p.category_id = c.id AND p.status = 'active') AS product_count
         FROM categories c
        WHERE c.is_active
        ORDER BY c.sort_order, c.name`,
    );

    const nodes = new Map<string, CategoryNode>();
    for (const r of rows) {
      nodes.set(r.id, {
        id: r.id,
        parentId: r.parent_id,
        slug: r.slug,
        name: r.name,
        nameI18n: toI18n(r.name_i18n),
        icon: r.icon,
        sortOrder: r.sort_order,
        productCount: Number(r.product_count),
        children: [],
      });
    }

    const roots: CategoryNode[] = [];
    for (const node of nodes.values()) {
      const parent = node.parentId ? nodes.get(node.parentId) : undefined;
      if (parent) parent.children.push(node);
      else roots.push(node);
    }
    return roots;
  }

  async listProducts(filters: ProductFilters, page: Pagination, includeCost = false) {
    const params: unknown[] = [];
    const where: string[] = [];
    const push = (value: unknown) => `$${params.push(value)}`;

    where.push(`p.status = ${push(filters.status ?? 'active')}`);

    if (filters.q) {
      const q = push(filters.q);
      // Полнотекстовый поиск по всем языкам плюс поиск по подстроке — для начала слова.
      where.push(
        `(p.search_tsv @@ plainto_tsquery('simple', ${q})
          OR p.name ILIKE '%' || ${q} || '%'
          OR p.sku  ILIKE '%' || ${q} || '%'
          OR p.name_i18n::text ILIKE '%' || ${q} || '%'
          OR bs.name ILIKE '%' || ${q} || '%')`,
      );
    }

    if (filters.categories?.length) {
      where.push(`p.category_id IN (
        WITH RECURSIVE tree AS (
          SELECT id FROM categories WHERE slug = ANY (${push(filters.categories)}::text[])
          UNION ALL
          SELECT c2.id FROM categories c2 JOIN tree ON c2.parent_id = tree.id
        )
        SELECT id FROM tree
      )`);
    }

    if (filters.tags?.length) where.push(`t.effective_tags @> ${push(filters.tags)}::text[]`);
    if (filters.brand) where.push(`lower(p.brand) = lower(${push(filters.brand)})`);
    if (filters.supplierId) where.push(`pr.supplier_id = ${push(filters.supplierId)}`);
    if (filters.inStock) where.push('COALESCE(pr.stock, 0) > 0');
    if (filters.hasPrice) where.push('pr.price_minor IS NOT NULL');
    if (filters.minPrice !== undefined) where.push(`pr.price_minor >= ${push(Math.round(filters.minPrice * 100))}`);
    if (filters.maxPrice !== undefined) where.push(`pr.price_minor <= ${push(Math.round(filters.maxPrice * 100))}`);

    const orderBy = {
      price_asc: 'pr.price_minor ASC NULLS LAST, p.name ASC',
      price_desc: 'pr.price_minor DESC NULLS LAST, p.name ASC',
      name: 'p.name ASC',
      new: 'p.created_at DESC',
      relevance: 'p.name ASC',
    }[filters.sort ?? 'name'];

    const whereSql = `WHERE ${where.join(' AND ')}`;

    const countRes = await this.db.query<{ count: string }>(`SELECT count(*) AS count ${PRODUCT_FROM} ${whereSql}`, params);
    const total = Number(countRes.rows[0]?.count ?? 0);

    const limitParam = push(page.limit);
    const offsetParam = push(offsetOf(page));

    const { rows } = await this.db.query<ProductRow>(
      `SELECT ${PRODUCT_COLUMNS}
       ${PRODUCT_FROM}
       ${whereSql}
       ORDER BY ${orderBy}
       LIMIT ${limitParam} OFFSET ${offsetParam}`,
      params,
    );

    return {
      items: rows.map((r) => mapProduct(r, includeCost)),
      meta: pageMeta(page, total),
    };
  }

  /** Карточка товара по slug или id. */
  async getProduct(slugOrId: string, includeCost = false) {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(slugOrId);
    const { rows } = await this.db.query<ProductRow>(
      `SELECT ${PRODUCT_COLUMNS}
       ${PRODUCT_FROM}
       WHERE ${isUuid ? 'p.id = $1::uuid' : 'p.slug = $1'}`,
      [slugOrId],
    );
    const row = rows[0];
    if (!row) throw notFound('Товар не найден');

    const offersCount = await this.db.query<{ count: string }>(
      `SELECT count(*) AS count
         FROM supplier_offers o JOIN suppliers s ON s.id = o.supplier_id
        WHERE o.product_id = $1 AND o.is_active AND s.is_active`,
      [row.id],
    );

    const product = {
      ...mapProduct(row, includeCost),
      description: row.description,
      barcode: row.barcode,
      attributes: (row.attributes as Record<string, unknown>) ?? {},
      /** Сколько поставщиков сейчас предлагают товар — видно и покупателю. */
      offersCount: Number(offersCount.rows[0]?.count ?? 0),
      ...(includeCost ? { markupPercent: row.markup_percent === null ? null : Number(row.markup_percent) } : {}),
    };

    // Список предложений с закупочными ценами — внутренняя информация, только для сотрудников.
    const offers = includeCost ? await this.listOffers(row.id) : undefined;
    return { product, offers };
  }

  /** Обратная совместимость: прежнее имя метода. */
  getProductBySlug(slug: string, includeCost = false) {
    return this.getProduct(slug, includeCost);
  }

  async listOffers(productId: string) {
    const { rows } = await this.db.query<{
      id: string;
      supplier_id: string;
      supplier_code: string;
      supplier_name: string;
      supplier_sku: string;
      price_minor: string | number;
      currency: string;
      stock: number;
      min_order: number;
      lead_time_days: number | null;
      is_active: boolean;
      last_seen_at: Date | string;
    }>(
      `SELECT o.id, o.supplier_id, s.code AS supplier_code, s.name AS supplier_name,
              o.supplier_sku, o.price_minor, o.currency, o.stock, o.min_order,
              o.lead_time_days, o.is_active, o.last_seen_at
         FROM supplier_offers o
         JOIN suppliers s ON s.id = o.supplier_id
        WHERE o.product_id = $1
        ORDER BY o.is_active DESC, o.price_minor ASC`,
      [productId],
    );

    return rows.map((r) => ({
      id: r.id,
      supplier: { id: r.supplier_id, code: r.supplier_code, name: r.supplier_name },
      supplierSku: r.supplier_sku,
      cost: money(r.price_minor, r.currency)!,
      stock: r.stock,
      minOrder: r.min_order,
      leadTimeDays: r.lead_time_days,
      isActive: r.is_active,
      lastSeenAt: iso(r.last_seen_at),
    }));
  }

  async listBrands(limit = 200) {
    const { rows } = await this.db.query<{ brand: string; count: string }>(
      `SELECT p.brand, count(*) AS count
         FROM products p
        WHERE p.brand IS NOT NULL AND p.status = 'active'
        GROUP BY p.brand
        ORDER BY count(*) DESC, p.brand ASC
        LIMIT $1`,
      [limit],
    );
    return rows.map((r) => ({ brand: r.brand, count: Number(r.count) }));
  }

  /** История закупочных цен по всем поставщикам — для сотрудников. */
  async priceHistory(productId: string, limit = 100) {
    const { rows } = await this.db.query<{
      recorded_at: Date | string;
      price_minor: string | number;
      currency: string;
      stock: number;
      supplier_code: string;
    }>(
      `SELECT h.recorded_at, h.price_minor, h.currency, h.stock, s.code AS supplier_code
         FROM offer_price_history h
         JOIN supplier_offers o ON o.id = h.offer_id
         JOIN suppliers s       ON s.id = o.supplier_id
        WHERE o.product_id = $1
        ORDER BY h.recorded_at DESC
        LIMIT $2`,
      [productId, limit],
    );
    return rows.map((r) => ({
      recordedAt: iso(r.recorded_at),
      supplierCode: r.supplier_code,
      cost: money(r.price_minor, r.currency)!,
      stock: r.stock,
    }));
  }

  /**
   * Динамика цены, которую видел покупатель, за последние N дней. Первая точка —
   * цена, действовавшая на начало периода, чтобы линия не начиналась «из ниоткуда».
   */
  async priceTrend(productId: string, days = 30) {
    const exists = await this.db.query('SELECT 1 FROM products WHERE id = $1', [productId]);
    if (exists.rows.length === 0) throw notFound('Товар не найден');

    const { rows } = await this.db.query<{ recorded_at: Date | string; price_minor: string | number; currency: string }>(
      `SELECT recorded_at, price_minor, currency
         FROM (
           (SELECT id, recorded_at, price_minor, currency
              FROM product_price_history
             WHERE product_id = $1 AND recorded_at < now() - make_interval(days => $2)
             ORDER BY recorded_at DESC, id DESC
             LIMIT 1)
           UNION ALL
           (SELECT id, recorded_at, price_minor, currency
              FROM product_price_history
             WHERE product_id = $1 AND recorded_at >= now() - make_interval(days => $2))
         ) points
        ORDER BY recorded_at, id`,
      [productId, days],
    );

    // Порядок задан запросом: по времени, а при одинаковой метке — по порядку записи.
    const points = rows.map((r) => ({ at: iso(r.recorded_at), price: money(r.price_minor, r.currency)! }));

    const current = await this.db.query<{ price_minor: string | number; currency: string }>(
      'SELECT price_minor, currency FROM v_product_price WHERE product_id = $1',
      [productId],
    );
    const now = current.rows[0];

    return {
      days,
      points,
      current: now ? money(now.price_minor, now.currency) : null,
    };
  }
}
