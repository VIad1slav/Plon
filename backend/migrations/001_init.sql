-- Базовая схема Plon: пользователи, аутентификация, каталог, поставщики, прайс-листы.
-- Всё в стандартном PostgreSQL без расширений — чтобы одинаково работало
-- и на обычном сервере, и во встроенном PGlite.

-- ============================== ПОЛЬЗОВАТЕЛИ ==============================

CREATE TABLE users (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email             text NOT NULL,
  password_hash     text NOT NULL,
  full_name         text,
  phone             text,
  role              text NOT NULL DEFAULT 'customer'
                      CHECK (role IN ('customer', 'manager', 'admin')),
  status            text NOT NULL DEFAULT 'active'
                      CHECK (status IN ('active', 'blocked')),
  email_verified_at timestamptz,
  last_login_at     timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

-- Email хранится нормализованным (lower/trim) на уровне приложения,
-- уникальность дополнительно защищена индексом по lower().
CREATE UNIQUE INDEX users_email_lower_key ON users (lower(email));

-- Refresh-токены: хранится только SHA-256 хэш; ротация внутри "семьи" токенов
-- позволяет обнаружить переиспользование украденного токена.
CREATE TABLE refresh_tokens (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id       uuid NOT NULL,
  token_hash      text NOT NULL UNIQUE,
  expires_at      timestamptz NOT NULL,
  revoked_at      timestamptz,
  replaced_by_id  uuid REFERENCES refresh_tokens(id) ON DELETE SET NULL,
  user_agent      text,
  ip              text,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX refresh_tokens_user_idx   ON refresh_tokens (user_id);
CREATE INDEX refresh_tokens_family_idx ON refresh_tokens (family_id);

-- Одноразовые токены: подтверждение email и сброс пароля.
CREATE TABLE user_action_tokens (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose    text NOT NULL CHECK (purpose IN ('email_verify', 'password_reset')),
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX user_action_tokens_user_idx ON user_action_tokens (user_id, purpose);

-- ================================ КАТАЛОГ ================================

CREATE TABLE categories (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id   uuid REFERENCES categories(id) ON DELETE SET NULL,
  slug        text NOT NULL UNIQUE,
  name        text NOT NULL,
  description text,
  sort_order  integer NOT NULL DEFAULT 0,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX categories_parent_idx ON categories (parent_id);

CREATE TABLE products (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sku         text NOT NULL UNIQUE,
  slug        text NOT NULL UNIQUE,
  name        text NOT NULL,
  description text,
  brand       text,
  barcode     text,
  category_id uuid REFERENCES categories(id) ON DELETE SET NULL,
  unit        text NOT NULL DEFAULT 'шт',
  attributes  jsonb NOT NULL DEFAULT '{}'::jsonb,
  images      jsonb NOT NULL DEFAULT '[]'::jsonb,
  status      text NOT NULL DEFAULT 'active'
                CHECK (status IN ('draft', 'active', 'archived')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  search_tsv  tsvector GENERATED ALWAYS AS (
                to_tsvector('simple',
                  coalesce(name, '') || ' ' ||
                  coalesce(brand, '') || ' ' ||
                  coalesce(sku, '') || ' ' ||
                  coalesce(barcode, ''))
              ) STORED
);

CREATE INDEX products_category_idx ON products (category_id);
CREATE INDEX products_brand_idx    ON products (lower(brand));
CREATE INDEX products_status_idx   ON products (status);
CREATE INDEX products_search_idx   ON products USING gin (search_tsv);
CREATE INDEX products_barcode_idx  ON products (barcode) WHERE barcode IS NOT NULL;

-- ============================== ПОСТАВЩИКИ ==============================

CREATE TABLE suppliers (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code                   text NOT NULL UNIQUE,
  name                   text NOT NULL,
  is_active              boolean NOT NULL DEFAULT true,
  -- Меньше значение — выше приоритет при равной цене.
  priority               integer NOT NULL DEFAULT 100,
  currency               char(3) NOT NULL DEFAULT 'RUB',
  default_markup_percent numeric(6,2) NOT NULL DEFAULT 25 CHECK (default_markup_percent >= -100),
  -- Создавать ли товары, которых ещё нет в каталоге, при импорте прайса.
  auto_create_products   boolean NOT NULL DEFAULT true,
  -- Сохранённое сопоставление колонок прайс-листа с полями системы.
  column_mapping         jsonb NOT NULL DEFAULT '{}'::jsonb,
  contact_email          text,
  contact_phone          text,
  notes                  text,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now()
);

-- Предложение поставщика: его артикул, его цена, его остаток.
CREATE TABLE supplier_offers (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_id    uuid NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
  product_id     uuid REFERENCES products(id) ON DELETE SET NULL,
  supplier_sku   text NOT NULL,
  name_raw       text,
  brand_raw      text,
  barcode        text,
  category_raw   text,
  -- Цена в минорных единицах (копейки), чтобы исключить ошибки округления float.
  price_minor    bigint NOT NULL CHECK (price_minor >= 0),
  currency       char(3) NOT NULL DEFAULT 'RUB',
  stock          integer NOT NULL DEFAULT 0 CHECK (stock >= 0),
  min_order      integer NOT NULL DEFAULT 1 CHECK (min_order >= 1),
  lead_time_days integer,
  is_active      boolean NOT NULL DEFAULT true,
  raw            jsonb NOT NULL DEFAULT '{}'::jsonb,
  import_job_id  uuid,
  last_seen_at   timestamptz NOT NULL DEFAULT now(),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (supplier_id, supplier_sku)
);

CREATE INDEX supplier_offers_product_idx ON supplier_offers (product_id);
CREATE INDEX supplier_offers_active_idx  ON supplier_offers (is_active, price_minor);
CREATE INDEX supplier_offers_barcode_idx ON supplier_offers (barcode) WHERE barcode IS NOT NULL;

-- Правила наценки. Побеждает правило с меньшим priority; при равном —
-- более специфичное (заполнено больше условий).
CREATE TABLE pricing_rules (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name            text NOT NULL,
  supplier_id     uuid REFERENCES suppliers(id) ON DELETE CASCADE,
  category_id     uuid REFERENCES categories(id) ON DELETE CASCADE,
  brand           text,
  markup_percent  numeric(6,2) NOT NULL CHECK (markup_percent >= -100),
  -- Округление итоговой цены вверх до шага в минорных единицах (100 = до рубля).
  round_to_minor  integer NOT NULL DEFAULT 100 CHECK (round_to_minor >= 1),
  priority        integer NOT NULL DEFAULT 100,
  is_active       boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- ========================= ИМПОРТ ПРАЙС-ЛИСТОВ =========================

CREATE TABLE import_jobs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_id   uuid NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
  created_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  filename      text NOT NULL,
  stored_path   text,
  source_url    text,
  format        text NOT NULL CHECK (format IN ('csv', 'xlsx', 'yml')),
  status        text NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending', 'running', 'done', 'failed')),
  mapping       jsonb NOT NULL DEFAULT '{}'::jsonb,
  options       jsonb NOT NULL DEFAULT '{}'::jsonb,
  stats         jsonb NOT NULL DEFAULT '{}'::jsonb,
  errors        jsonb NOT NULL DEFAULT '[]'::jsonb,
  error_message text,
  rows_total    integer NOT NULL DEFAULT 0,
  rows_ok       integer NOT NULL DEFAULT 0,
  rows_failed   integer NOT NULL DEFAULT 0,
  started_at    timestamptz,
  finished_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX import_jobs_supplier_idx ON import_jobs (supplier_id, created_at DESC);

ALTER TABLE supplier_offers
  ADD CONSTRAINT supplier_offers_import_job_fkey
  FOREIGN KEY (import_job_id) REFERENCES import_jobs(id) ON DELETE SET NULL;

-- История цен: запись добавляется только когда цена или остаток реально изменились.
CREATE TABLE offer_price_history (
  id            bigserial PRIMARY KEY,
  offer_id      uuid NOT NULL REFERENCES supplier_offers(id) ON DELETE CASCADE,
  price_minor   bigint NOT NULL,
  currency      char(3) NOT NULL,
  stock         integer NOT NULL,
  import_job_id uuid REFERENCES import_jobs(id) ON DELETE SET NULL,
  recorded_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX offer_price_history_offer_idx ON offer_price_history (offer_id, recorded_at DESC);

-- ======================== ВИТРИНА ЦЕН (VIEWS) ========================

-- Округление вверх до шага (шаг в минорных единицах).
CREATE FUNCTION plon_round_up_minor(value numeric, step integer)
RETURNS bigint
LANGUAGE sql IMMUTABLE
AS $fn$
  SELECT CASE
    WHEN step IS NULL OR step <= 1 THEN round(value)::bigint
    ELSE (ceil(value / step) * step)::bigint
  END;
$fn$;

-- Лучшее предложение по товару: сначала то, что есть в наличии, затем дешевле,
-- затем поставщик с более высоким приоритетом.
CREATE VIEW v_product_best_offer AS
SELECT DISTINCT ON (o.product_id)
  o.product_id,
  o.id            AS offer_id,
  o.supplier_id,
  o.price_minor   AS cost_minor,
  o.currency,
  o.stock,
  o.min_order,
  o.lead_time_days
FROM supplier_offers o
JOIN suppliers s ON s.id = o.supplier_id
WHERE o.product_id IS NOT NULL
  AND o.is_active
  AND s.is_active
ORDER BY o.product_id, (o.stock > 0) DESC, o.price_minor ASC, s.priority ASC;

-- Розничная цена = закупка лучшего предложения + наценка по правилам.
CREATE VIEW v_product_price AS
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
    COALESCE(r.round_to_minor, 100)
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
