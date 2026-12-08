import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { config } from './config.js';
import { createDb, type Db } from './db/index.js';
import { runMigrations } from './db/migrate.js';
import { hashPassword } from './lib/password.js';
import type { Role } from './modules/auth/service.js';
import { recordRetailPrices } from './modules/catalog/price-snapshots.js';
import { FarmerService } from './modules/farmer/service.js';
import { ImportService } from './modules/imports/service.js';
import { createOwnedSupplier } from './modules/suppliers/service.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');

type I18n = { PL: string; UA: string; RU: string; EN: string };

interface CatalogFile {
  categories: { slug: string; icon: string; sortOrder: number; nameI18n: I18n }[];
  suppliers: { code: string; name: string; city: string; isLocal: boolean }[];
  products: {
    key: string;
    sku: string;
    name: string;
    nameI18n: I18n;
    emoji: string;
    category: string;
    unit: string;
    barcode: string;
    tags: string[];
    offer: { supplier: string; price: number; stock: number };
  }[];
  demoFarm: {
    name: string;
    city: string;
    products: {
      name: string;
      nameI18n: I18n;
      emoji: string;
      category: string;
      unit: string;
      price: number;
      stock: number;
      isAvailable: boolean;
      sameAs: string | null;
    }[];
  };
}

/** Демо-учётки для каждой роли Plon. NIP — валидные по контрольной сумме, но вымышленные. */
export const DEMO_USERS: {
  email: string;
  password: string;
  role: Role;
  fullName: string;
  companyName: string;
  nip?: string;
  profile?: Record<string, unknown>;
}[] = [
  {
    email: config.SEED_ADMIN_EMAIL,
    password: config.SEED_ADMIN_PASSWORD,
    role: 'admin',
    fullName: 'Administrator Plon',
    companyName: 'Plon Sp. z o.o.',
  },
  {
    email: 'manager@plon.local',
    password: 'Manager12345!',
    role: 'manager',
    fullName: 'Kierownik katalogu',
    companyName: 'Plon Sp. z o.o.',
  },
  {
    email: 'restaurant@plon.local',
    password: 'Restaurant123!',
    role: 'restaurant',
    fullName: 'Marco Rossi',
    companyName: 'Trattoria Bella Vista',
    nip: '5251230007',
    profile: {
      firstVenueName: 'Trattoria Bella Vista',
      firstVenueAddress: 'ul. Marszałkowska 45, 00-001 Warszawa',
      cuisineType: 'italian',
      deliveryWindowFrom: '06:00',
      deliveryWindowTo: '10:00',
    },
  },
  {
    email: 'farmer@plon.local',
    password: 'Farmer12345!',
    role: 'farmer',
    fullName: 'Jan Kowalski',
    companyName: 'Gospodarstwo Rolne „Zielone Pola”',
    nip: '9512340005',
    profile: { farmType: ['vegetables', 'fruits', 'herbs'] },
  },
  {
    email: 'driver@plon.local',
    password: 'Driver12345!',
    role: 'logistics',
    fullName: 'Piotr Wiśniewski',
    companyName: 'TransFresh Logistics',
    nip: '1187650009',
    profile: { driverLicenseCategory: 'C', vehicleTypeSelected: 'refrigerator' },
  },
];

async function upsertUser(db: Db, user: (typeof DEMO_USERS)[number]) {
  const email = user.email.trim().toLowerCase();
  const existing = await db.query<{ id: string }>('SELECT id FROM users WHERE lower(email) = $1', [email]);
  if (existing.rows[0]) return { id: existing.rows[0].id, created: false };

  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO users (email, password_hash, full_name, role, company_name, nip, profile, email_verified_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, now()) RETURNING id`,
    [
      email,
      await hashPassword(user.password),
      user.fullName,
      user.role,
      user.companyName,
      user.nip ?? null,
      JSON.stringify(user.profile ?? {}),
    ],
  );
  return { id: rows[0]!.id, created: true };
}

/** Каталог из данных дизайна: категории, поставщики, товары и их предложения. */
async function seedCatalog(db: Db, data: CatalogFile) {
  const categoryIds = new Map<string, string>();
  for (const c of data.categories) {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO categories (slug, name, name_i18n, icon, sort_order)
       VALUES ($1, $2, $3::jsonb, $4, $5)
       ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name, name_i18n = EXCLUDED.name_i18n, icon = EXCLUDED.icon
       RETURNING id`,
      [c.slug, c.nameI18n.PL, JSON.stringify(c.nameI18n), c.icon, c.sortOrder],
    );
    categoryIds.set(c.slug, rows[0]!.id);
  }

  const supplierIds = new Map<string, string>();
  for (const s of data.suppliers) {
    // Поставщики из демо-каталога продают по своей цене: наценка площадки 0 %.
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO suppliers (code, name, city, is_local, currency, default_markup_percent, price_round_minor)
       VALUES ($1, $2, $3, $4, 'PLN', 0, 1)
       ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
       RETURNING id`,
      [s.code, s.name, s.city, s.isLocal],
    );
    supplierIds.set(s.code, rows[0]!.id);
  }

  const productIds = new Map<string, string>();
  for (const p of data.products) {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO products (sku, slug, name, name_i18n, emoji, category_id, unit, barcode, tags)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9::text[])
       ON CONFLICT (sku) DO UPDATE SET name_i18n = EXCLUDED.name_i18n
       RETURNING id`,
      [
        p.sku,
        `${p.nameI18n.EN.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${p.key}`,
        p.name,
        JSON.stringify(p.nameI18n),
        p.emoji,
        categoryIds.get(p.category) ?? null,
        p.unit,
        p.barcode,
        p.tags,
      ],
    );
    const productId = rows[0]!.id;
    productIds.set(p.key, productId);

    const offer = await db.query<{ id: string }>(
      `INSERT INTO supplier_offers (supplier_id, product_id, supplier_sku, name_raw, barcode, price_minor, currency, stock)
       VALUES ($1, $2, $3, $4, $5, $6, 'PLN', $7)
       ON CONFLICT (supplier_id, supplier_sku) DO NOTHING
       RETURNING id`,
      [supplierIds.get(p.offer.supplier), productId, p.sku, p.name, p.barcode, Math.round(p.offer.price * 100), p.offer.stock],
    );
    if (offer.rows[0]) {
      await db.query(
        `INSERT INTO offer_price_history (offer_id, price_minor, currency, stock) VALUES ($1, $2, 'PLN', $3)`,
        [offer.rows[0].id, Math.round(p.offer.price * 100), p.offer.stock],
      );
    }
  }

  return { categoryIds, supplierIds, productIds };
}

export async function seed(db: Db) {
  await runMigrations(db);

  const data = JSON.parse(await readFile(path.join(ROOT, 'seed/plon-catalog.json'), 'utf8')) as CatalogFile;

  const users: Record<string, { email: string; created: boolean }> = {};
  const ids: Record<string, string> = {};
  for (const user of DEMO_USERS) {
    const result = await upsertUser(db, user);
    users[user.role] = { email: user.email, created: result.created };
    ids[user.role] = result.id;
  }

  const { productIds } = await seedCatalog(db, data);

  // Демо-фермер ведёт склад через тот же сервис, что и в интерфейсе.
  const farmerId = ids['farmer']!;
  const farmSupplier = await db.query<{ id: string }>('SELECT id FROM suppliers WHERE owner_user_id = $1', [farmerId]);
  if (!farmSupplier.rows[0]) {
    await createOwnedSupplier(db, {
      userId: farmerId,
      name: data.demoFarm.name,
      contactEmail: 'farmer@plon.local',
      city: data.demoFarm.city,
    });
    // При равной цене местная ферма идёт раньше оптовика.
    await db.query('UPDATE suppliers SET priority = 90 WHERE owner_user_id = $1', [farmerId]);

    const farmer = new FarmerService(db);
    for (const item of data.demoFarm.products) {
      await farmer.createProduct(farmerId, {
        ...(item.sameAs ? { productId: productIds.get(item.sameAs)! } : {}),
        name: item.name,
        nameI18n: item.nameI18n,
        emoji: item.emoji,
        categorySlug: item.category,
        unit: item.unit,
        price: item.price,
        stock: item.stock,
        isAvailable: item.isAvailable,
      });
    }
  }

  // Прайс оптовика — через тот же импорт, что и кнопка загрузки в админке.
  const imports = new ImportService(db);
  let wholesale: Record<string, number> | null = null;
  const bronisze = await db.query<{ id: string }>("SELECT id FROM suppliers WHERE code = 'hurtownia-bronisze'");
  if (!bronisze.rows[0]) {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO suppliers (code, name, city, is_local, currency, default_markup_percent, price_round_minor, priority)
       VALUES ('hurtownia-bronisze', 'Hurtownia Warzyw Bronisze', 'Warszawa', false, 'PLN', 8, 1, 110)
       RETURNING id`,
    );
    const buffer = await readFile(path.join(ROOT, 'samples/hurtownia-bronisze.csv'));
    const { job } = await imports.createJob({
      supplierId: rows[0]!.id,
      filename: 'hurtownia-bronisze.csv',
      buffer,
      userId: ids['admin'] ?? null,
    });
    wholesale = (await imports.run(job.id)).stats as unknown as Record<string, number>;
  }

  await recordRetailPrices(db);

  const totals = await db.query<{ products: string; offers: string; suppliers: string }>(
    `SELECT (SELECT count(*) FROM products WHERE status = 'active') AS products,
            (SELECT count(*) FROM supplier_offers WHERE is_active) AS offers,
            (SELECT count(*) FROM suppliers) AS suppliers`,
  );

  return { users, catalog: totals.rows[0], wholesaleImport: wholesale };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const db = await createDb();
  try {
    const result = await seed(db);
    console.log(JSON.stringify(result, null, 2));
    console.log('\nДемо-доступы:');
    for (const u of DEMO_USERS) console.log(`  ${u.role.padEnd(11)} ${u.email.padEnd(24)} ${u.password}`);
  } finally {
    await db.close();
  }
}
