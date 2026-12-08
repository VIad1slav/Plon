import type { Db } from '../../db/index.js';

/**
 * Записывает текущую розничную цену товаров в историю — но только там, где она
 * отличается от последнего снимка. Вызывается после всего, что может сдвинуть цену:
 * импорта прайса, правки фермером, изменения наценки или настроек поставщика.
 *
 * Работает внутри переданной транзакции: откат (например, пробный прогон импорта)
 * откатывает и снимки.
 *
 * @param productIds ограничить набором товаров; null — пересчитать весь каталог.
 * @returns сколько снимков добавлено.
 */
export async function recordRetailPrices(db: Db, productIds: readonly string[] | null = null): Promise<number> {
  if (productIds && productIds.length === 0) return 0;

  const { rowCount } = await db.query(
    `INSERT INTO product_price_history (product_id, price_minor, currency, supplier_id)
     SELECT v.product_id, v.price_minor, v.currency, v.supplier_id
       FROM v_product_price v
       LEFT JOIN LATERAL (
         SELECT h.price_minor
           FROM product_price_history h
          WHERE h.product_id = v.product_id
          ORDER BY h.recorded_at DESC, h.id DESC
          LIMIT 1
       ) last ON true
      WHERE last.price_minor IS DISTINCT FROM v.price_minor
        AND ($1::uuid[] IS NULL OR v.product_id = ANY($1::uuid[]))`,
    [productIds ? [...productIds] : null],
  );
  return rowCount;
}
