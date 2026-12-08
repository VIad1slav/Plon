-- Plon: B2B-площадка поставок для HoReCa.
-- Роли платформы (ресторан, фермер, логистика), карточки товаров на четырёх языках,
-- поставщики-фермеры как владельцы своих предложений и история розничных цен.

-- ============================== ПОЛЬЗОВАТЕЛИ ==============================

ALTER TABLE users DROP CONSTRAINT users_role_check;
UPDATE users SET role = 'restaurant' WHERE role = 'customer';
ALTER TABLE users ALTER COLUMN role SET DEFAULT 'restaurant';
ALTER TABLE users ADD CONSTRAINT users_role_check
  CHECK (role IN ('restaurant', 'farmer', 'logistics', 'manager', 'admin'));

ALTER TABLE users ADD COLUMN company_name text;
-- NIP — польский налоговый номер компании, 10 цифр (проверяется приложением по контрольной сумме).
ALTER TABLE users ADD COLUMN nip text;
-- Данные регистрации, зависящие от роли: заведение ресторана, профиль фермы, машина водителя.
ALTER TABLE users ADD COLUMN profile jsonb NOT NULL DEFAULT '{}'::jsonb;

-- ================================ КАТАЛОГ ================================

ALTER TABLE categories ADD COLUMN name_i18n jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE categories ADD COLUMN icon text;

-- Название на PL / UA / RU / EN, эмодзи-иконка и метки витрины
-- ('ai-recommended', 'local-farmers', 'fast-delivery' — те же id, что у фильтров интерфейса).
ALTER TABLE products ADD COLUMN name_i18n jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE products ADD COLUMN emoji text;
ALTER TABLE products ADD COLUMN tags text[] NOT NULL DEFAULT '{}';

CREATE INDEX products_tags_idx ON products USING gin (tags);

-- Поиск должен находить товар на любом из четырёх языков: пересобираем поисковый вектор.
ALTER TABLE products DROP COLUMN search_tsv;
ALTER TABLE products ADD COLUMN search_tsv tsvector GENERATED ALWAYS AS (
  to_tsvector('simple',
    coalesce(name, '') || ' ' ||
    coalesce(brand, '') || ' ' ||
    coalesce(sku, '') || ' ' ||
    coalesce(barcode, '') || ' ' ||
    coalesce(name_i18n ->> 'PL', '') || ' ' ||
    coalesce(name_i18n ->> 'UA', '') || ' ' ||
    coalesce(name_i18n ->> 'RU', '') || ' ' ||
    coalesce(name_i18n ->> 'EN', ''))
) STORED;
CREATE INDEX products_search_idx ON products USING gin (search_tsv);

-- ============================== ПОСТАВЩИКИ ==============================

-- Фермер — это поставщик, у которого есть учётная запись: свои цены он ведёт сам.
ALTER TABLE suppliers ADD COLUMN owner_user_id uuid UNIQUE REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE suppliers ADD COLUMN is_local boolean NOT NULL DEFAULT false;
ALTER TABLE suppliers ADD COLUMN city text;
-- Шаг округления розничной цены в минорных единицах. Для продуктов в злотых
-- нужна точность до гроша: яйцо за 0,85 zł нельзя округлять до 1 zł.
ALTER TABLE suppliers ADD COLUMN price_round_minor integer NOT NULL DEFAULT 1 CHECK (price_round_minor >= 1);
ALTER TABLE suppliers ALTER COLUMN currency SET DEFAULT 'PLN';

-- Товар, заведённый фермером вручную: менять карточку может только он.
ALTER TABLE products ADD COLUMN owner_supplier_id uuid REFERENCES suppliers(id) ON DELETE SET NULL;

ALTER TABLE pricing_rules ALTER COLUMN round_to_minor SET DEFAULT 1;

-- ======================== РОЗНИЧНАЯ ЦЕНА И ЕЁ ИСТОРИЯ ========================

-- Округление по умолчанию теперь берётся из настроек поставщика, а не «до рубля».
CREATE OR REPLACE VIEW v_product_price AS
SELECT
  p.id                     AS product_id,
  b.offer_id,
  b.supplier_id,
  b.cost_minor,
  b.currency,
  b.stock,
  b.min_order,
  b.lead_time_days,
  COALESCE(r.markup_percent, s.default_markup_percent) AS markup_percent,
  plon_round_up_minor(
    b.cost_minor * (1 + COALESCE(r.markup_percent, s.default_markup_percent) / 100.0),
    COALESCE(r.round_to_minor, s.price_round_minor)
  )                        AS price_minor
FROM products p
JOIN v_product_best_offer b ON b.product_id = p.id
JOIN suppliers s            ON s.id = b.supplier_id
LEFT JOIN LATERAL (
  SELECT pr.markup_percent, pr.round_to_minor
  FROM pricing_rules pr
  WHERE pr.is_active
    AND (pr.supplier_id IS NULL OR pr.supplier_id = b.supplier_id)
    AND (pr.category_id IS NULL OR pr.category_id = p.category_id)
    AND (pr.brand       IS NULL OR lower(pr.brand) = lower(p.brand))
  ORDER BY pr.priority ASC,
    ((pr.supplier_id IS NOT NULL)::int
     + (pr.category_id IS NOT NULL)::int
     + (pr.brand IS NOT NULL)::int) DESC
  LIMIT 1
) r ON true;

-- Цена, которую видел покупатель: снимок пишется при каждом её фактическом изменении
-- (импорт прайса, правка фермером, новое правило наценки). Отсюда — график на карточке.
CREATE TABLE product_price_history (
  id          bigserial PRIMARY KEY,
  product_id  uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  price_minor bigint NOT NULL,
  currency    char(3) NOT NULL,
  supplier_id uuid REFERENCES suppliers(id) ON DELETE SET NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX product_price_history_product_idx ON product_price_history (product_id, recorded_at DESC);

INSERT INTO product_price_history (product_id, price_minor, currency, supplier_id)
SELECT product_id, price_minor, currency, supplier_id FROM v_product_price;
