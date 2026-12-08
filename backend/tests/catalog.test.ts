import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import type { Db } from '../src/db/index.js';
import { hashPassword } from '../src/lib/password.js';
import { detectMapping } from '../src/modules/imports/mapping.js';
import { ImportRunner, parseTable } from '../src/modules/imports/runner.js';
import { SupplierService, type SupplierRow } from '../src/modules/suppliers/service.js';
import { createTestDb, MemoryMailer } from './helpers.js';

let db: Db;
let app: FastifyInstance;
let runner: ImportRunner;
let suppliers: SupplierService;
let alpha: SupplierRow;
let beta: SupplierRow;
let staffToken: string;

const ALPHA_CSV = [
  'Артикул;Наименование;Бренд;Цена;Остаток;Штрихкод;Категория',
  'A-1;Дрель ударная;Bosch;5000,00;10;460000001;Электроинструмент',
  'A-2;Шуруповёрт;Makita;7000,00;5;460000002;Электроинструмент',
  'A-3;Лазерный уровень;Bosch;12000,00;3;460000003;Измерительный инструмент',
  'A-4;Перчатки;Ампаро;40,00;100;460000004;Спецодежда',
].join('\n');

// Тот же прайс Альфы, но дрель подешевела — используется в тестах пересчёта цены.
const ALPHA_CSV_CHEAPER = ALPHA_CSV.replace(
  'A-1;Дрель ударная;Bosch;5000,00;10',
  'A-1;Дрель ударная;Bosch;4000,00;10',
);

const BETA_YML = `<?xml version="1.0" encoding="UTF-8"?>
<yml_catalog><shop>
  <categories><category id="1">Электроинструмент</category></categories>
  <offers>
    <offer id="B-1" available="true">
      <name>Дрель ударная</name><vendor>Bosch</vendor><price>4500</price>
      <currencyId>RUR</currencyId><categoryId>1</categoryId><count>4</count>
      <barcode>460000001</barcode>
    </offer>
    <offer id="B-2" available="false">
      <name>Шуруповёрт</name><vendor>Makita</vendor><price>6000</price>
      <currencyId>RUR</currencyId><categoryId>1</categoryId><count>0</count>
      <barcode>460000002</barcode>
    </offer>
  </offers>
</shop></yml_catalog>`;

/** Прогоняет прайс через тот же код, что и загрузка файла в API. */
async function importPriceList(
  supplier: SupplierRow,
  content: string,
  format: 'csv' | 'yml',
  options: Parameters<ImportRunner['apply']>[3] = {},
) {
  const table = parseTable(Buffer.from(content, 'utf8'), format, options);
  return runner.apply(table, detectMapping(table.headers), supplier, options, null);
}

const priceOf = async (name: string) => {
  const res = await app.inject({ method: 'GET', url: `/api/v1/catalog/products?q=${encodeURIComponent(name)}` });
  return res.json().items[0];
};

beforeAll(async () => {
  db = await createTestDb();
  app = await buildApp({ db, mailer: new MemoryMailer(), logger: false });
  runner = new ImportRunner(db);
  suppliers = new SupplierService(db);

  await suppliers.create({ code: 'alpha', name: 'Альфа', priority: 100, defaultMarkupPercent: 25 });
  await suppliers.create({ code: 'beta', name: 'Бета', priority: 90, defaultMarkupPercent: 20 });
  alpha = (await suppliers.getRawByCode('alpha'))!;
  beta = (await suppliers.getRawByCode('beta'))!;

  await db.query(
    `INSERT INTO users (email, password_hash, role, email_verified_at)
     VALUES ('staff@example.com', $1, 'manager', now())`,
    [await hashPassword('Password1234')],
  );
  const login = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email: 'staff@example.com', password: 'Password1234' },
  });
  staffToken = login.json().tokens.accessToken;
});

afterAll(async () => {
  await app.close();
  await db.close();
});

describe('Импорт прайс-листа', () => {
  it('создаёт товары, категории и предложения', async () => {
    const { stats, errors } = await importPriceList(alpha, ALPHA_CSV, 'csv');

    expect(errors).toEqual([]);
    expect(stats).toMatchObject({
      rowsTotal: 4,
      rowsOk: 4,
      rowsFailed: 0,
      offersCreated: 4,
      productsCreated: 4,
      categoriesCreated: 3,
    });
  });

  it('связывает предложение второго поставщика с существующим товаром по штрихкоду', async () => {
    const { stats } = await importPriceList(beta, BETA_YML, 'yml');
    expect(stats.productsMatched).toBe(2);
    expect(stats.productsCreated).toBe(0);
  });
});

describe('Выбор лучшего предложения', () => {
  it('берёт самое дешёвое предложение среди тех, что в наличии', async () => {
    // Дрель: Альфа 5000 (10 шт), Бета 4500 (4 шт) -> побеждает Бета.
    const product = await priceOf('Дрель');
    expect(product.price.amount).toBe(5400); // 4500 * 1.20 (наценка Беты)
  });

  it('игнорирует поставщика без остатка, даже если он дешевле', async () => {
    // Шуруповёрт: Альфа 7000 (5 шт), Бета 6000 (0 шт) -> побеждает Альфа.
    const product = await priceOf('Шуруповёрт');
    expect(product.price.amount).toBe(8750); // 7000 * 1.25 (наценка Альфы)
    expect(product.stock).toBe(5);
  });

  it('пересчитывает цену, когда поставщик меняет прайс', async () => {
    await importPriceList(alpha, ALPHA_CSV_CHEAPER, 'csv');

    const product = await priceOf('Дрель');
    expect(product.price.amount).toBe(5000); // 4000 * 1.25 — теперь дешевле у Альфы
  });
});

describe('Правила наценки', () => {
  it('правило по бренду перекрывает наценку поставщика', async () => {
    await suppliers.createPricingRule({ name: 'Bosch', brand: 'Bosch', markupPercent: 10, priority: 10 });

    const drill = await priceOf('Дрель'); // Bosch, закупка 4000
    expect(drill.price.amount).toBe(4400); // 4000 * 1.10

    const screwdriver = await priceOf('Шуруповёрт'); // Makita — правило не действует
    expect(screwdriver.price.amount).toBe(8750);
  });

  it('по умолчанию считает цену с точностью до гроша', async () => {
    // Для продуктов «до целой единицы» недопустимо: яйцо за 0,85 стало бы 1,00.
    await suppliers.create({ code: 'eggs', name: 'Ферма', defaultMarkupPercent: 25 });
    const eggs = (await suppliers.getRawByCode('eggs'))!;
    await importPriceList(eggs, ['Артикул;Наименование;Цена;Остаток', 'E-1;Яйцо куриное;10,10;100'].join('\n'), 'csv');

    const egg = await priceOf('Яйцо');
    expect(egg.price.minor).toBe(1263); // 10,10 × 1,25 = 12,625 → 12,63
  });

  it('округляет вверх до шага, заданного поставщиком', async () => {
    await suppliers.create({ code: 'whole', name: 'Опт', defaultMarkupPercent: 25, priceRoundMinor: 100 });
    const whole = (await suppliers.getRawByCode('whole'))!;
    await importPriceList(whole, ['Артикул;Наименование;Цена;Остаток', 'W-1;Мешок муки;10,10;100'].join('\n'), 'csv');

    const flour = await priceOf('Мешок');
    expect(flour.price.minor).toBe(1300); // 12,625 → вверх до целой единицы
  });
});

describe('Витрина Plon', () => {
  beforeAll(async () => {
    await db.query(
      `INSERT INTO categories (slug, name, name_i18n) VALUES
         ('dairy-eggs', 'Nabiał i Jajka', '{"RU":"Молочка и Яйца"}'),
         ('bakery', 'Pieczywo', '{"RU":"Выпечка"}')`,
    );
    await suppliers.create({ code: 'mleczarnia', name: 'Mleczarnia Łowicka', defaultMarkupPercent: 0, isLocal: true });
    await suppliers.create({ code: 'import', name: 'Import Fresh', defaultMarkupPercent: 0, isLocal: false });

    const csv = (rows: string[]) => ['Kod;Nazwa;Cena;Stan;Kategoria', ...rows].join('\n');
    await importPriceList((await suppliers.getRawByCode('mleczarnia'))!, csv(['M-1;Mleko 3,2%;3,80;400;Nabiał i Jajka']), 'csv');
    await importPriceList((await suppliers.getRawByCode('import'))!, csv(['I-1;Bagietka francuska;5,40;60;Pieczywo']), 'csv');

    await db.query(
      `UPDATE products SET name_i18n = '{"PL":"Mleko 3,2%","UA":"Молоко 3,2%","RU":"Молоко 3,2%","EN":"Milk 3.2%"}',
                           tags = ARRAY['fast-delivery']
        WHERE name = 'Mleko 3,2%'`,
    );
    await db.query(`UPDATE products SET tags = ARRAY['ai-recommended'] WHERE name = 'Bagietka francuska'`);
  });

  const list = async (query: string) =>
    (await app.inject({ method: 'GET', url: `/api/v1/catalog/products?${query}` })).json().items as {
      name: string;
      tags: string[];
      nameI18n: Record<string, string>;
      supplier: { name: string; isLocal: boolean } | null;
    }[];

  it('понимает польские заголовки прайса', async () => {
    const [milk] = await list(`q=${encodeURIComponent('Mleko')}`);
    expect(milk).toMatchObject({ name: 'Mleko 3,2%', supplier: { name: 'Mleczarnia Łowicka', isLocal: true } });
  });

  it('ищет по названию на любом языке', async () => {
    for (const q of ['Молоко', 'Milk', 'Mleko']) {
      const names = (await list(`q=${encodeURIComponent(q)}`)).map((p) => p.name);
      expect(names, q).toContain('Mleko 3,2%');
    }
  });

  it('метка «местный фермер» берётся из поставщика, который даёт цену', async () => {
    const local = (await list('tags=local-farmers')).map((p) => p.name);
    expect(local).toContain('Mleko 3,2%');
    expect(local).not.toContain('Bagietka francuska');
  });

  it('несколько меток — товар должен иметь все', async () => {
    const both = (await list('tags=local-farmers,fast-delivery')).map((p) => p.name);
    expect(both).toEqual(['Mleko 3,2%']);
    expect(await list('tags=local-farmers,ai-recommended')).toHaveLength(0);
  });

  it('несколько категорий — товар из любой', async () => {
    const names = (await list('categories=dairy-eggs,bakery')).map((p) => p.name).sort();
    expect(names).toEqual(['Bagietka francuska', 'Mleko 3,2%']);
  });

  it('отдаёт названия категорий на всех языках', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/catalog/categories' });
    const dairy = res.json().items.find((c: { slug: string }) => c.slug === 'dairy-eggs');
    expect(dairy.nameI18n.RU).toBe('Молочка и Яйца');
  });

  it('открывает карточку и по slug, и по id', async () => {
    const [milk] = await list(`q=Mleko`);
    const byId = await app.inject({ method: 'GET', url: `/api/v1/catalog/products/${(milk as unknown as { id: string }).id}` });
    expect(byId.statusCode).toBe(200);
    expect(byId.json().product.offersCount).toBe(1);
  });
});

describe('Снятие с публикации', () => {
  it('деактивирует предложения, которых нет в новом прайсе', async () => {
    const withoutGloves = ALPHA_CSV_CHEAPER.split('\n').filter((l) => !l.includes('Перчатки')).join('\n');
    const { stats } = await importPriceList(alpha, withoutGloves, 'csv');

    expect(stats.offersDeactivated).toBe(1);

    const gloves = await priceOf('Перчатки');
    expect(gloves.price).toBeNull(); // товар остался в каталоге, но продавать нечего
    expect(gloves.inStock).toBe(false);
  });
});

describe('Dry-run', () => {
  it('считает статистику, но не меняет данные', async () => {
    const before = await db.query<{ count: string }>('SELECT count(*) AS count FROM supplier_offers');
    const priceBefore = (await priceOf('Дрель')).price.amount;

    const raised = ALPHA_CSV_CHEAPER.replace('A-1;Дрель ударная;Bosch;4000,00;10', 'A-1;Дрель ударная;Bosch;9999,00;10')
      + '\nA-99;Новый товар;Тест;100,00;5;460000099;Прочее';
    const { stats } = await importPriceList(alpha, raised, 'csv', { dryRun: true });

    expect(stats.rowsOk).toBe(5);
    expect(stats.offersCreated).toBe(1);

    const after = await db.query<{ count: string }>('SELECT count(*) AS count FROM supplier_offers');
    expect(after.rows[0]!.count).toBe(before.rows[0]!.count);
    expect((await priceOf('Дрель')).price.amount).toBe(priceBefore);
  });
});

describe('История цен', () => {
  it('пишет запись только при изменении цены или остатка', async () => {
    const drill = await priceOf('Дрель');
    const history = await app.inject({
      method: 'GET',
      url: `/api/v1/catalog/products/${drill.id}/price-history`,
      headers: { authorization: `Bearer ${staffToken}` },
    });
    const items = history.json().items as { cost: { amount: number } }[];

    // 5000 и 4000 от Альфы, 4500 от Беты — повторный импорт без изменений записей не добавил.
    expect(items.map((i) => i.cost.amount).sort((a, b) => a - b)).toEqual([4000, 4500, 5000]);
  });
});

describe('Публичный каталог', () => {
  it('фильтрует по категории с учётом вложенности и по наличию', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/catalog/products?category=elektroinstrument&inStock=true',
    });
    const names = res.json().items.map((p: { name: string }) => p.name);
    expect(names).toContain('Дрель ударная');
    expect(names).toContain('Шуруповёрт');
    expect(names).not.toContain('Перчатки');
  });

  it('скрывает закупочные цены и предложения от гостя', async () => {
    const drill = await priceOf('Дрель');
    const guest = await app.inject({ method: 'GET', url: `/api/v1/catalog/products/${drill.slug}` });
    expect(guest.json().product.cost).toBeUndefined();
    expect(guest.json().offers).toBeUndefined();

    const staff = await app.inject({
      method: 'GET',
      url: `/api/v1/catalog/products/${drill.slug}`,
      headers: { authorization: `Bearer ${staffToken}` },
    });
    expect(staff.json().product.cost.amount).toBe(4000);
    expect(staff.json().offers).toHaveLength(2);
  });

  it('отдаёт дерево категорий с количеством товаров', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/catalog/categories' });
    const items = res.json().items as { name: string; productCount: number }[];
    const tools = items.find((c) => c.name === 'Электроинструмент');
    expect(tools?.productCount).toBe(2);
  });
});
