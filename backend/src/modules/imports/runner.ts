import { readFile } from 'node:fs/promises';
import type { Db } from '../../db/index.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { slugify, shortHash } from '../../lib/slug.js';
import { recordRetailPrices } from '../catalog/price-snapshots.js';
import type { SupplierRow } from '../suppliers/service.js';
import {
  cellToText,
  detectMapping,
  normalizeCurrency,
  parseInteger,
  parsePriceToMinor,
  parseStock,
  type ColumnMapping,
} from './mapping.js';
import { parseCsvTable } from './parsers/csv.js';
import { parseXlsxTable } from './parsers/xlsx.js';
import { parseYmlTable } from './parsers/yml.js';
import type { CellValue, ParsedTable, PriceListFormat } from './parsers/types.js';

export interface ImportOptions {
  /** Снимать с публикации предложения, которых нет в этом файле. */
  deactivateMissing?: boolean;
  /** Создавать товары, которых ещё нет (по умолчанию — настройка поставщика). */
  autoCreateProducts?: boolean;
  /** Разобрать и посчитать, но ничего не записывать. */
  dryRun?: boolean;
  sheet?: string | number;
  delimiter?: string;
  defaultCurrency?: string;
}

export interface ImportStats {
  rowsTotal: number;
  rowsOk: number;
  rowsFailed: number;
  offersCreated: number;
  offersUpdated: number;
  offersDeactivated: number;
  productsCreated: number;
  productsMatched: number;
  categoriesCreated: number;
  priceChanged: number;
}

export interface RowError {
  row: number;
  message: string;
  sample?: Record<string, CellValue>;
}

const MAX_REPORTED_ERRORS = 50;

export function parseTable(buffer: Buffer, format: PriceListFormat, options: ImportOptions = {}): ParsedTable {
  switch (format) {
    case 'csv':
      return parseCsvTable(buffer, options.delimiter ? { delimiter: options.delimiter } : undefined);
    case 'xlsx':
      return parseXlsxTable(buffer, options.sheet !== undefined ? { sheet: options.sheet } : undefined);
    case 'yml':
      return parseYmlTable(buffer);
    default:
      throw badRequest(`Неизвестный формат прайс-листа: ${String(format)}`);
  }
}

/** Превью: заголовки, угаданное сопоставление и первые строки — до запуска импорта. */
export function previewTable(table: ParsedTable, savedMapping: ColumnMapping = {}, limit = 10) {
  const detected = detectMapping(table.headers);
  const mapping: ColumnMapping = { ...detected, ...savedMapping };
  return {
    headers: table.headers,
    sheetName: table.sheetName,
    detectedMapping: detected,
    mapping,
    rowsTotal: table.rows.length,
    sample: table.rows.slice(0, limit),
  };
}

interface NormalizedRow {
  supplierSku: string;
  name: string | null;
  priceMinor: number;
  currency: string;
  stock: number;
  brand: string | null;
  barcode: string | null;
  category: string | null;
  description: string | null;
  image: string | null;
  unit: string | null;
  minOrder: number;
  leadTimeDays: number | null;
  raw: Record<string, CellValue>;
}

function normalizeRow(
  row: Record<string, CellValue>,
  mapping: ColumnMapping,
  defaultCurrency: string,
): { ok: true; value: NormalizedRow } | { ok: false; message: string } {
  const pick = (field: keyof ColumnMapping): CellValue => {
    const column = mapping[field];
    return column ? (row[column] ?? null) : null;
  };

  const supplierSku = cellToText(pick('supplierSku'), 120);
  if (!supplierSku) return { ok: false, message: 'Пустой артикул поставщика' };

  const priceMinor = parsePriceToMinor(pick('price'));
  if (priceMinor === null) return { ok: false, message: 'Не удалось разобрать цену' };

  const minOrder = parseInteger(pick('minOrder'), 1) ?? 1;

  return {
    ok: true,
    value: {
      supplierSku,
      name: cellToText(pick('name'), 500),
      priceMinor,
      currency: normalizeCurrency(pick('currency'), defaultCurrency),
      stock: parseStock(pick('stock')),
      brand: cellToText(pick('brand'), 200),
      barcode: cellToText(pick('barcode'), 64),
      category: cellToText(pick('category'), 200),
      description: cellToText(pick('description'), 5000),
      image: cellToText(pick('image'), 1000),
      unit: cellToText(pick('unit'), 32),
      minOrder: Math.max(1, minOrder),
      leadTimeDays: parseInteger(pick('leadTimeDays'), null),
      raw: row,
    },
  };
}

interface ExistingOffer {
  id: string;
  product_id: string | null;
  price_minor: string | number;
  stock: number;
}

export class ImportRunner {
  constructor(private readonly db: Db) {}

  /** Запускает импорт по ранее созданной задаче. */
  async run(jobId: string): Promise<{ stats: ImportStats; errors: RowError[] }> {
    const jobRes = await this.db.query<{
      id: string;
      supplier_id: string;
      stored_path: string | null;
      format: PriceListFormat;
      mapping: ColumnMapping;
      options: ImportOptions;
      status: string;
    }>('SELECT * FROM import_jobs WHERE id = $1', [jobId]);
    const job = jobRes.rows[0];
    if (!job) throw notFound('Задача импорта не найдена');
    if (job.status === 'running') throw badRequest('Импорт уже выполняется');
    if (!job.stored_path) throw badRequest('У задачи нет загруженного файла');

    const supplierRes = await this.db.query<SupplierRow>('SELECT * FROM suppliers WHERE id = $1', [job.supplier_id]);
    const supplier = supplierRes.rows[0];
    if (!supplier) throw notFound('Поставщик не найден');

    await this.db.query("UPDATE import_jobs SET status = 'running', started_at = now() WHERE id = $1", [jobId]);

    try {
      const buffer = await readFile(job.stored_path);
      const options: ImportOptions = job.options ?? {};
      const table = parseTable(buffer, job.format, options);

      const mapping: ColumnMapping = {
        ...detectMapping(table.headers),
        ...(supplier.column_mapping as ColumnMapping),
        ...job.mapping,
      };

      const result = await this.apply(table, mapping, supplier, options, jobId);

      await this.db.query(
        `UPDATE import_jobs
            SET status = 'done', finished_at = now(),
                mapping = $2::jsonb, stats = $3::jsonb, errors = $4::jsonb,
                rows_total = $5, rows_ok = $6, rows_failed = $7
          WHERE id = $1`,
        [
          jobId,
          JSON.stringify(mapping),
          JSON.stringify(result.stats),
          JSON.stringify(result.errors),
          result.stats.rowsTotal,
          result.stats.rowsOk,
          result.stats.rowsFailed,
        ],
      );
      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await this.db.query(
        "UPDATE import_jobs SET status = 'failed', finished_at = now(), error_message = $2 WHERE id = $1",
        [jobId, message],
      );
      throw err;
    }
  }

  /**
   * Применяет разобранную таблицу к базе. Вся операция идёт одной транзакцией:
   * прайс либо загружается целиком, либо не меняет цены вовсе.
   */
  async apply(
    table: ParsedTable,
    mapping: ColumnMapping,
    supplier: SupplierRow,
    options: ImportOptions,
    jobId: string | null,
  ): Promise<{ stats: ImportStats; errors: RowError[] }> {
    const stats: ImportStats = {
      rowsTotal: table.rows.length,
      rowsOk: 0,
      rowsFailed: 0,
      offersCreated: 0,
      offersUpdated: 0,
      offersDeactivated: 0,
      productsCreated: 0,
      productsMatched: 0,
      categoriesCreated: 0,
      priceChanged: 0,
    };
    const errors: RowError[] = [];

    if (!mapping.supplierSku || !mapping.price) {
      throw badRequest(
        'В сопоставлении колонок обязательны поля supplierSku и price. Укажите их вручную в mapping.',
        { mapping },
      );
    }

    const autoCreate = options.autoCreateProducts ?? supplier.auto_create_products;
    const deactivateMissing = options.deactivateMissing ?? true;
    const defaultCurrency = options.defaultCurrency ?? supplier.currency.trim();

    return this.db.transaction(async (tx) => {
      // Предзагружаем существующие предложения поставщика: так мы видим старую цену
      // (нужно для истории) и не делаем лишних запросов на сопоставление товара.
      const existingRes = await tx.query<ExistingOffer & { supplier_sku: string }>(
        'SELECT id, supplier_sku, product_id, price_minor, stock FROM supplier_offers WHERE supplier_id = $1',
        [supplier.id],
      );
      const existing = new Map(existingRes.rows.map((r) => [r.supplier_sku, r]));

      const categoryCache = new Map<string, string>();
      const seenSkus = new Set<string>();

      for (const [index, row] of table.rows.entries()) {
        const normalized = normalizeRow(row, mapping, defaultCurrency);
        if (!normalized.ok) {
          stats.rowsFailed += 1;
          if (errors.length < MAX_REPORTED_ERRORS) {
            errors.push({ row: index + 2, message: normalized.message, sample: row });
          }
          continue;
        }

        const item = normalized.value;
        if (seenSkus.has(item.supplierSku)) {
          stats.rowsFailed += 1;
          if (errors.length < MAX_REPORTED_ERRORS) {
            errors.push({ row: index + 2, message: `Дубль артикула ${item.supplierSku} в файле` });
          }
          continue;
        }
        seenSkus.add(item.supplierSku);

        try {
          const prior = existing.get(item.supplierSku);
          let productId = prior?.product_id ?? null;

          if (!productId) {
            const matched = await this.matchProduct(tx, item);
            if (matched) {
              productId = matched;
              stats.productsMatched += 1;
            } else if (autoCreate) {
              const categoryId = item.category
                ? await this.ensureCategory(tx, item.category, categoryCache, stats)
                : null;
              productId = await this.createProduct(tx, item, supplier, categoryId);
              stats.productsCreated += 1;
            }
          }

          const offerId = await this.upsertOffer(tx, supplier.id, productId, item, jobId);

          if (prior) {
            stats.offersUpdated += 1;
            if (Number(prior.price_minor) !== item.priceMinor || prior.stock !== item.stock) {
              stats.priceChanged += 1;
              await this.recordHistory(tx, offerId, item, jobId);
            }
          } else {
            stats.offersCreated += 1;
            await this.recordHistory(tx, offerId, item, jobId);
          }

          stats.rowsOk += 1;
        } catch (err) {
          stats.rowsFailed += 1;
          if (errors.length < MAX_REPORTED_ERRORS) {
            errors.push({ row: index + 2, message: (err as Error).message, sample: row });
          }
        }
      }

      if (deactivateMissing && seenSkus.size > 0) {
        const res = await tx.query(
          `UPDATE supplier_offers
              SET is_active = false, updated_at = now()
            WHERE supplier_id = $1
              AND is_active
              AND NOT (supplier_sku = ANY($2::text[]))`,
          [supplier.id, Array.from(seenSkus)],
        );
        stats.offersDeactivated = res.rowCount;
      }

      // Новый прайс мог сдвинуть цены и у тех товаров, что в файл не попали
      // (их предложения сняты с публикации), поэтому пересчитываем всю витрину.
      await recordRetailPrices(tx);

      if (options.dryRun) {
        // Откатываем всё, что записали: наружу уходит только статистика.
        throw new DryRunSignal({ stats, errors });
      }

      return { stats, errors };
    }).catch((err: unknown) => {
      if (err instanceof DryRunSignal) return err.result;
      throw err;
    });
  }

  // ------------------------------ Вспомогательное ------------------------------

  private async matchProduct(tx: Db, item: NormalizedRow): Promise<string | null> {
    if (item.barcode) {
      const byBarcode = await tx.query<{ id: string }>('SELECT id FROM products WHERE barcode = $1 LIMIT 1', [
        item.barcode,
      ]);
      if (byBarcode.rows[0]) return byBarcode.rows[0].id;
    }

    const bySku = await tx.query<{ id: string }>('SELECT id FROM products WHERE sku = $1 LIMIT 1', [
      item.supplierSku,
    ]);
    if (bySku.rows[0]) return bySku.rows[0].id;

    if (item.name) {
      const byName = await tx.query<{ id: string }>(
        `SELECT id FROM products
          WHERE lower(name) = lower($1)
            AND (($2::text IS NULL AND brand IS NULL) OR lower(brand) = lower($2))
          LIMIT 1`,
        [item.name, item.brand],
      );
      if (byName.rows[0]) return byName.rows[0].id;
    }

    return null;
  }

  private async ensureCategory(
    tx: Db,
    name: string,
    cache: Map<string, string>,
    stats: ImportStats,
  ): Promise<string> {
    const cached = cache.get(name.toLowerCase());
    if (cached) return cached;

    const slug = slugify(name);
    const found = await tx.query<{ id: string }>('SELECT id FROM categories WHERE slug = $1 OR lower(name) = lower($2) LIMIT 1', [
      slug,
      name,
    ]);
    if (found.rows[0]) {
      cache.set(name.toLowerCase(), found.rows[0].id);
      return found.rows[0].id;
    }

    const created = await tx.query<{ id: string }>(
      'INSERT INTO categories (slug, name) VALUES ($1, $2) RETURNING id',
      [slug, name],
    );
    stats.categoriesCreated += 1;
    cache.set(name.toLowerCase(), created.rows[0]!.id);
    return created.rows[0]!.id;
  }

  private async createProduct(
    tx: Db,
    item: NormalizedRow,
    supplier: SupplierRow,
    categoryId: string | null,
  ): Promise<string> {
    const name = item.name ?? `${supplier.name} ${item.supplierSku}`;
    const baseSku = `${supplier.code}-${item.supplierSku}`.toUpperCase().replace(/\s+/g, '-').slice(0, 100);
    const slug = `${slugify(name, 100)}-${shortHash(baseSku)}`;
    const images = item.image ? item.image.split(',').map((s) => s.trim()).filter(Boolean) : [];

    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO products (sku, slug, name, description, brand, barcode, category_id, unit, images)
       VALUES ($1, $2, $3, $4, $5, $6, $7, COALESCE($8, 'шт'), $9::jsonb)
       RETURNING id`,
      [
        baseSku,
        slug,
        name,
        item.description,
        item.brand,
        item.barcode,
        categoryId,
        item.unit,
        JSON.stringify(images),
      ],
    );
    return rows[0]!.id;
  }

  private async upsertOffer(
    tx: Db,
    supplierId: string,
    productId: string | null,
    item: NormalizedRow,
    jobId: string | null,
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO supplier_offers
         (supplier_id, product_id, supplier_sku, name_raw, brand_raw, barcode, category_raw,
          price_minor, currency, stock, min_order, lead_time_days, is_active, raw,
          import_job_id, last_seen_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, true, $13::jsonb, $14, now())
       ON CONFLICT (supplier_id, supplier_sku) DO UPDATE SET
         product_id     = COALESCE(supplier_offers.product_id, EXCLUDED.product_id),
         name_raw       = EXCLUDED.name_raw,
         brand_raw      = EXCLUDED.brand_raw,
         barcode        = COALESCE(EXCLUDED.barcode, supplier_offers.barcode),
         category_raw   = EXCLUDED.category_raw,
         price_minor    = EXCLUDED.price_minor,
         currency       = EXCLUDED.currency,
         stock          = EXCLUDED.stock,
         min_order      = EXCLUDED.min_order,
         lead_time_days = EXCLUDED.lead_time_days,
         is_active      = true,
         raw            = EXCLUDED.raw,
         import_job_id  = EXCLUDED.import_job_id,
         last_seen_at   = now(),
         updated_at     = now()
       RETURNING id`,
      [
        supplierId,
        productId,
        item.supplierSku,
        item.name,
        item.brand,
        item.barcode,
        item.category,
        item.priceMinor,
        item.currency,
        item.stock,
        item.minOrder,
        item.leadTimeDays,
        JSON.stringify(item.raw),
        jobId,
      ],
    );
    return rows[0]!.id;
  }

  private async recordHistory(tx: Db, offerId: string, item: NormalizedRow, jobId: string | null) {
    await tx.query(
      `INSERT INTO offer_price_history (offer_id, price_minor, currency, stock, import_job_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [offerId, item.priceMinor, item.currency, item.stock, jobId],
    );
  }
}

/** Служебное исключение: откатывает транзакцию dry-run, сохранив результат. */
class DryRunSignal extends Error {
  constructor(readonly result: { stats: ImportStats; errors: RowError[] }) {
    super('dry-run');
  }
}
