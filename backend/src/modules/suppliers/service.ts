import type { Db } from '../../db/index.js';
import { conflict, notFound } from '../../lib/errors.js';
import { shortHash, slugify } from '../../lib/slug.js';
import { offsetOf, pageMeta, type Pagination } from '../../lib/validate.js';
import { recordRetailPrices } from '../catalog/price-snapshots.js';

export interface SupplierInput {
  code: string;
  name: string;
  isActive?: boolean;
  priority?: number;
  currency?: string;
  defaultMarkupPercent?: number;
  autoCreateProducts?: boolean;
  columnMapping?: Record<string, string>;
  contactEmail?: string | null;
  contactPhone?: string | null;
  notes?: string | null;
  isLocal?: boolean;
  city?: string | null;
  priceRoundMinor?: number;
}

export interface SupplierRow {
  id: string;
  code: string;
  name: string;
  is_active: boolean;
  priority: number;
  currency: string;
  default_markup_percent: string | number;
  auto_create_products: boolean;
  column_mapping: Record<string, string>;
  contact_email: string | null;
  contact_phone: string | null;
  notes: string | null;
  owner_user_id: string | null;
  is_local: boolean;
  city: string | null;
  price_round_minor: number;
  created_at: Date | string;
  updated_at: Date | string;
}

const iso = (v: Date | string) => (v instanceof Date ? v.toISOString() : String(v));

export function mapSupplier(row: SupplierRow) {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    isActive: row.is_active,
    priority: row.priority,
    currency: row.currency.trim(),
    defaultMarkupPercent: Number(row.default_markup_percent),
    autoCreateProducts: row.auto_create_products,
    columnMapping: row.column_mapping ?? {},
    contactEmail: row.contact_email,
    contactPhone: row.contact_phone,
    notes: row.notes,
    ownerUserId: row.owner_user_id,
    isLocal: row.is_local,
    city: row.city,
    priceRoundMinor: row.price_round_minor,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

export class SupplierService {
  constructor(private readonly db: Db) {}

  async list(page: Pagination, includeInactive = true) {
    const where = includeInactive ? '' : 'WHERE is_active';
    const countRes = await this.db.query<{ count: string }>(`SELECT count(*) AS count FROM suppliers ${where}`);
    const { rows } = await this.db.query<SupplierRow>(
      `SELECT * FROM suppliers ${where} ORDER BY priority, name LIMIT $1 OFFSET $2`,
      [page.limit, offsetOf(page)],
    );
    return { items: rows.map(mapSupplier), meta: pageMeta(page, Number(countRes.rows[0]?.count ?? 0)) };
  }

  async get(id: string) {
    const { rows } = await this.db.query<SupplierRow>('SELECT * FROM suppliers WHERE id = $1', [id]);
    const row = rows[0];
    if (!row) throw notFound('Поставщик не найден');
    return mapSupplier(row);
  }

  async getRawByCode(code: string) {
    const { rows } = await this.db.query<SupplierRow>('SELECT * FROM suppliers WHERE code = $1', [code]);
    return rows[0] ?? null;
  }

  async create(input: SupplierInput) {
    const existing = await this.getRawByCode(input.code);
    if (existing) throw conflict(`Поставщик с кодом ${input.code} уже существует`);

    const { rows } = await this.db.query<SupplierRow>(
      `INSERT INTO suppliers (code, name, is_active, priority, currency, default_markup_percent,
                              auto_create_products, column_mapping, contact_email, contact_phone, notes,
                              is_local, city, price_round_minor)
       VALUES ($1, $2, COALESCE($3, true), COALESCE($4, 100), COALESCE($5, 'PLN'),
               COALESCE($6, 25), COALESCE($7, true), COALESCE($8, '{}'::jsonb), $9, $10, $11,
               COALESCE($12, false), $13, COALESCE($14, 1))
       RETURNING *`,
      [
        input.code,
        input.name,
        input.isActive ?? null,
        input.priority ?? null,
        input.currency ?? null,
        input.defaultMarkupPercent ?? null,
        input.autoCreateProducts ?? null,
        input.columnMapping ? JSON.stringify(input.columnMapping) : null,
        input.contactEmail ?? null,
        input.contactPhone ?? null,
        input.notes ?? null,
        input.isLocal ?? null,
        input.city ?? null,
        input.priceRoundMinor ?? null,
      ],
    );
    return mapSupplier(rows[0]!);
  }

  async update(id: string, input: Partial<SupplierInput>) {
    const { rows } = await this.db.query<SupplierRow>(
      `UPDATE suppliers SET
         code                   = COALESCE($2, code),
         name                   = COALESCE($3, name),
         is_active              = COALESCE($4, is_active),
         priority               = COALESCE($5, priority),
         currency               = COALESCE($6, currency),
         default_markup_percent = COALESCE($7, default_markup_percent),
         auto_create_products   = COALESCE($8, auto_create_products),
         column_mapping         = COALESCE($9::jsonb, column_mapping),
         contact_email          = COALESCE($10, contact_email),
         contact_phone          = COALESCE($11, contact_phone),
         notes                  = COALESCE($12, notes),
         is_local               = COALESCE($13, is_local),
         city                   = COALESCE($14, city),
         price_round_minor      = COALESCE($15, price_round_minor),
         updated_at             = now()
       WHERE id = $1
       RETURNING *`,
      [
        id,
        input.code ?? null,
        input.name ?? null,
        input.isActive ?? null,
        input.priority ?? null,
        input.currency ?? null,
        input.defaultMarkupPercent ?? null,
        input.autoCreateProducts ?? null,
        input.columnMapping ? JSON.stringify(input.columnMapping) : null,
        input.contactEmail ?? null,
        input.contactPhone ?? null,
        input.notes ?? null,
        input.isLocal ?? null,
        input.city ?? null,
        input.priceRoundMinor ?? null,
      ],
    );
    const row = rows[0];
    if (!row) throw notFound('Поставщик не найден');
    // Новая наценка, округление или выключение поставщика меняют витрину.
    await recordRetailPrices(this.db);
    return mapSupplier(row);
  }

  async remove(id: string) {
    const res = await this.db.query('DELETE FROM suppliers WHERE id = $1', [id]);
    if (res.rowCount === 0) throw notFound('Поставщик не найден');
  }

  /** Сводка по поставщику: сколько предложений, когда последний импорт. */
  async stats(id: string) {
    const { rows } = await this.db.query<{
      offers_total: string;
      offers_active: string;
      offers_matched: string;
      last_import_at: Date | string | null;
    }>(
      `SELECT
         (SELECT count(*) FROM supplier_offers WHERE supplier_id = $1) AS offers_total,
         (SELECT count(*) FROM supplier_offers WHERE supplier_id = $1 AND is_active) AS offers_active,
         (SELECT count(*) FROM supplier_offers WHERE supplier_id = $1 AND product_id IS NOT NULL) AS offers_matched,
         (SELECT max(finished_at) FROM import_jobs WHERE supplier_id = $1 AND status = 'done') AS last_import_at`,
      [id],
    );
    const r = rows[0];
    return {
      offersTotal: Number(r?.offers_total ?? 0),
      offersActive: Number(r?.offers_active ?? 0),
      offersMatched: Number(r?.offers_matched ?? 0),
      lastImportAt: r?.last_import_at ? iso(r.last_import_at) : null,
    };
  }

  // ---------------------------- Правила наценки ----------------------------

  async listPricingRules() {
    const { rows } = await this.db.query<{
      id: string;
      name: string;
      supplier_id: string | null;
      category_id: string | null;
      brand: string | null;
      markup_percent: string | number;
      round_to_minor: number;
      priority: number;
      is_active: boolean;
    }>('SELECT * FROM pricing_rules ORDER BY priority, name');
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      supplierId: r.supplier_id,
      categoryId: r.category_id,
      brand: r.brand,
      markupPercent: Number(r.markup_percent),
      roundToMinor: r.round_to_minor,
      priority: r.priority,
      isActive: r.is_active,
    }));
  }

  async createPricingRule(input: {
    name: string;
    supplierId?: string | null;
    categoryId?: string | null;
    brand?: string | null;
    markupPercent: number;
    roundToMinor?: number;
    priority?: number;
    isActive?: boolean;
  }) {
    const { rows } = await this.db.query<{ id: string }>(
      `INSERT INTO pricing_rules (name, supplier_id, category_id, brand, markup_percent,
                                  round_to_minor, priority, is_active)
       VALUES ($1, $2, $3, $4, $5, COALESCE($6, 1), COALESCE($7, 100), COALESCE($8, true))
       RETURNING id`,
      [
        input.name,
        input.supplierId ?? null,
        input.categoryId ?? null,
        input.brand ?? null,
        input.markupPercent,
        input.roundToMinor ?? null,
        input.priority ?? null,
        input.isActive ?? null,
      ],
    );
    await recordRetailPrices(this.db);
    return { id: rows[0]!.id };
  }

  async removePricingRule(id: string) {
    const res = await this.db.query('DELETE FROM pricing_rules WHERE id = $1', [id]);
    if (res.rowCount === 0) throw notFound('Правило не найдено');
    await recordRetailPrices(this.db);
  }
}

/**
 * Карточка поставщика для фермера: создаётся при регистрации, владелец — сам фермер.
 * Наценка площадки по умолчанию 0 % — покупатель видит ровно ту цену, что назначил фермер;
 * комиссию при необходимости задаёт администратор правилом наценки.
 */
export async function createOwnedSupplier(
  db: Db,
  input: { userId: string; name: string; contactEmail: string; contactPhone?: string | null; city?: string | null },
): Promise<SupplierRow> {
  const code = `farm-${slugify(input.name, 32)}-${shortHash(input.userId)}`;
  const { rows } = await db.query<SupplierRow>(
    `INSERT INTO suppliers (code, name, owner_user_id, is_local, city, currency, default_markup_percent,
                            price_round_minor, auto_create_products, contact_email, contact_phone)
     VALUES ($1, $2, $3, true, $4, 'PLN', 0, 1, true, $5, $6)
     RETURNING *`,
    [code, input.name, input.userId, input.city ?? null, input.contactEmail, input.contactPhone ?? null],
  );
  return rows[0]!;
}
