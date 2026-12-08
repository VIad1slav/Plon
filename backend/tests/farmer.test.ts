import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import type { Db } from '../src/db/index.js';
import { createTestDb, MemoryMailer } from './helpers.js';

let db: Db;
let app: FastifyInstance;
const tokens: Record<string, string> = {};

async function account(key: string, role: 'farmer' | 'restaurant', companyName: string) {
  const email = `${key}@example.pl`;
  await app.inject({
    method: 'POST',
    url: '/api/v1/auth/register',
    payload: { email, password: 'Password1234', role, companyName },
  });
  const login = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email, password: 'Password1234' } });
  tokens[key] = login.json().tokens.accessToken;
}

const as = (key: string) => ({ authorization: `Bearer ${tokens[key]}` });

const findInCatalog = async (q: string) => {
  const res = await app.inject({ method: 'GET', url: `/api/v1/catalog/products?q=${encodeURIComponent(q)}` });
  return res.json().items as {
    id: string;
    name: string;
    nameI18n: Record<string, string>;
    price: { amount: number; currency: string } | null;
    supplier: { name: string; isLocal: boolean } | null;
    tags: string[];
    stock: number;
  }[];
};

beforeAll(async () => {
  db = await createTestDb();
  app = await buildApp({ db, mailer: new MemoryMailer(), logger: false });
  await db.query(`INSERT INTO categories (slug, name, name_i18n) VALUES ('vegetables-fruits', 'Warzywa i Owoce', '{"RU":"Овощи и Фрукты"}')`);
  await account('nowak', 'farmer', 'Gospodarstwo Nowak');
  await account('zielone', 'farmer', 'Zielone Pola');
  await account('bistro', 'restaurant', 'Bistro Mokotów');
});

afterAll(async () => {
  await app.close();
  await db.close();
});

describe('Склад фермера', () => {
  let nowakOfferId: string;
  let productId: string;

  it('новая позиция фермера сразу появляется в каталоге ресторана по его цене', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/farmer/products',
      headers: as('nowak'),
      payload: {
        name: 'Ziemniaki młode',
        nameI18n: { PL: 'Ziemniaki młode', RU: 'Молодой картофель', EN: 'New Potatoes' },
        emoji: '🥔',
        categorySlug: 'vegetables-fruits',
        unit: 'kg',
        price: 3.2,
        stock: 800,
      },
    });
    expect(res.statusCode).toBe(201);
    const { item } = res.json();
    nowakOfferId = item.offerId;
    productId = item.productId;
    expect(item).toMatchObject({ isAvailable: true, isBestOffer: true, canEditProduct: true });
    expect(item.price.amount).toBe(3.2);

    // Ресторан находит товар по-русски, видит цену фермера и его как поставщика.
    const [found] = await findInCatalog('картофель');
    expect(found).toBeDefined();
    expect(found!.price).toEqual({ minor: 320, amount: 3.2, currency: 'PLN' });
    expect(found!.supplier).toMatchObject({ name: 'Gospodarstwo Nowak', isLocal: true });
    expect(found!.tags).toContain('local-farmers');
  });

  it('второй фермер с ценой ниже забирает товар — цена каталога падает', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/farmer/products',
      headers: as('zielone'),
      // То же название — система предлагает тот же товар, а не плодит дубль.
      payload: { name: 'Ziemniaki młode', unit: 'kg', price: 2.9, stock: 300 },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().item.productId).toBe(productId);
    expect(res.json().item.isBestOffer).toBe(true);

    const [found] = await findInCatalog('Ziemniaki');
    expect(found!.price!.amount).toBe(2.9);
    expect(found!.supplier!.name).toBe('Zielone Pola');

    // У первого фермера на складе видно, что его предложение больше не определяет цену.
    const mine = await app.inject({ method: 'GET', url: '/api/v1/farmer/products', headers: as('nowak') });
    expect(mine.json().items[0]).toMatchObject({ isBestOffer: false, canEditProduct: true });
  });

  it('снятая с продажи позиция перестаёт участвовать в цене', async () => {
    const offers = await app.inject({ method: 'GET', url: '/api/v1/farmer/products', headers: as('zielone') });
    const zielone = offers.json().items[0];

    const res = await app.inject({
      method: 'PATCH',
      url: `/api/v1/farmer/products/${zielone.offerId}`,
      headers: as('zielone'),
      payload: { isAvailable: false },
    });
    expect(res.statusCode).toBe(200);

    const [found] = await findInCatalog('Ziemniaki');
    expect(found!.price!.amount).toBe(3.2);
    expect(found!.supplier!.name).toBe('Gospodarstwo Nowak');
  });

  it('правка цены попадает в график цены на карточке товара', async () => {
    await app.inject({
      method: 'PATCH',
      url: `/api/v1/farmer/products/${nowakOfferId}`,
      headers: as('nowak'),
      payload: { price: 3.5, stock: 750 },
    });

    const trend = await app.inject({ method: 'GET', url: `/api/v1/catalog/products/${productId}/price-trend` });
    expect(trend.statusCode).toBe(200);
    const body = trend.json();
    expect(body.current.amount).toBe(3.5);
    // 3,20 (Nowak) → 2,90 (Zielone) → 3,20 (Zielone снят) → 3,50 (Nowak поднял цену)
    expect(body.points.map((p: { price: { amount: number } }) => p.price.amount)).toEqual([3.2, 2.9, 3.2, 3.5]);
  });

  it('карточку общего товара меняет только тот, кто её завёл', async () => {
    const offers = await app.inject({ method: 'GET', url: '/api/v1/farmer/products', headers: as('zielone') });
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/v1/farmer/products/${offers.json().items[0].offerId}`,
      headers: as('zielone'),
      payload: { name: 'Ziemniaki najlepsze' },
    });
    expect(res.statusCode).toBe(403);
  });

  it('чужая позиция не видна и не редактируется', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/v1/farmer/products/${nowakOfferId}`,
      headers: as('zielone'),
      payload: { price: 0.01 },
    });
    expect(res.statusCode).toBe(404);
  });

  it('удалённая позиция пропадает со склада, а пустая карточка — из каталога', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/farmer/products',
      headers: as('nowak'),
      payload: { name: 'Kalarepa', unit: 'szt', price: 2.5, stock: 40 },
    });
    const offerId = created.json().item.offerId;
    expect(await findInCatalog('Kalarepa')).toHaveLength(1);

    const del = await app.inject({ method: 'DELETE', url: `/api/v1/farmer/products/${offerId}`, headers: as('nowak') });
    expect(del.statusCode).toBe(204);
    expect(await findInCatalog('Kalarepa')).toHaveLength(0);
  });

  it('ресторану склад фермера недоступен', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/farmer/products', headers: as('bistro') });
    expect(res.statusCode).toBe(403);
  });

  it('проверяет цену и остаток', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/farmer/products',
      headers: as('nowak'),
      payload: { name: 'Buraki', unit: 'kg', price: -1, stock: 10 },
    });
    expect(res.statusCode).toBe(400);
  });
});
