import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import type { Db } from '../src/db/index.js';
import { parseQuestion } from '../src/modules/assistant/intents.js';
import { seed } from '../src/seed.js';
import { createTestDb, MemoryMailer } from './helpers.js';

let db: Db;
let app: FastifyInstance;
let farmerToken: string;

type Reply = {
  intent: string;
  text: string;
  products: { nameI18n: Record<string, string>; price: { amount: number } | null; tags: string[]; category: { slug: string } | null; cost?: unknown; supplier: { name: string } | null }[];
  suggestions: string[];
};

const ask = async (text: string, language = 'RU', token?: string): Promise<Reply> => {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/assistant/message',
    payload: { text, language },
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  expect(res.statusCode).toBe(200);
  return res.json();
};

beforeAll(async () => {
  db = await createTestDb();
  await seed(db); // настоящий демо-каталог Plon
  app = await buildApp({ db, mailer: new MemoryMailer(), logger: false });
  const login = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email: 'farmer@plon.local', password: 'Farmer12345!' },
  });
  farmerToken = login.json().tokens.accessToken;
}, 120_000);

afterAll(async () => {
  await app.close();
  await db.close();
});

describe('Распознавание намерений', () => {
  it.each([
    ['Привет!', 'greeting'],
    ['Dzień dobry', 'greeting'],
    ['Спасибо большое', 'thanks'],
    ['Что ты умеешь?', 'help'],
    ['Сколько стоит лосось?', 'price'],
    ['Ile kosztuje łosoś?', 'price'],
    ['Скільки коштує лосось?', 'price'],
    ['How much is salmon?', 'price'],
    ['Что есть из молочки?', 'category'],
    ['Co macie z nabiału?', 'category'],
    ['Покажи местных фермеров', 'tag_local'],
    ['Что с быстрой доставкой?', 'tag_fast'],
    ['Когда доставка?', 'delivery'],
    ['Как оформить заказ?', 'order'],
    ['Jak zapłacić za fakturę?', 'payment'],
    ['Как стать фермером на Plon?', 'become_supplier'],
    ['Откуда цены?', 'pricing_explained'],
    ['Самые дешёвые овощи', 'cheapest'],
    ['Мой склад', 'farmer_stock'],
    ['лосось', 'product_search'],
    ['???', 'unknown'],
  ])('«%s» → %s', (text, intent) => {
    expect(parseQuestion(text).intent).toBe(intent);
  });

  it('выделяет предмет вопроса без служебных слов', () => {
    expect(parseQuestion('Сколько стоит лосось?').term).toBe('лосось');
    expect(parseQuestion('Ile kosztuje łosoś?').term).toBe('łosoś');
    expect(parseQuestion('How much is salmon?').term).toBe('salmon');
  });

  it('стать фермером — это не «покажи фермеров»', () => {
    expect(parseQuestion('Хочу стать фермером').intent).toBe('become_supplier');
    expect(parseQuestion('Покажи фермеров').intent).toBe('tag_local');
  });
});

describe('Ответы по данным каталога', () => {
  it('называет цену, поставщика и остаток — на языке пользователя', async () => {
    const ru = await ask('Сколько стоит лосось?', 'RU');
    expect(ru.products).toHaveLength(1);
    expect(ru.text).toContain('Норвежский Лосось');
    expect(ru.text).toContain('89.90 zł');
    expect(ru.text).toContain('Ocean Fresh Import');

    const pl = await ask('Ile kosztuje łosoś?', 'PL');
    expect(pl.text).toContain('Łosoś Norweski');
    expect(pl.text).toContain('89.90 zł');

    const en = await ask('How much is salmon?', 'EN');
    expect(en.text).toContain('Norwegian Salmon');

    const ua = await ask('Скільки коштує лосось?', 'UA');
    expect(ua.text).toContain('Норвезький Лосось');
  });

  it('понимает падежи и разговорные названия', async () => {
    expect((await ask('цена лосося')).products[0]?.nameI18n.RU).toBe('Норвежский Лосось');
    // В каталоге товар назван «Томаты», а люди пишут «помидоры».
    expect((await ask('помидоры')).products[0]?.nameI18n.RU).toBe('Томаты Малиновые');
  });

  it('показывает категорию', async () => {
    const reply = await ask('Что есть из молочки?');
    expect(reply.intent).toBe('category');
    expect(reply.text).toContain('Молочка и Яйца');
    expect(reply.products.length).toBeGreaterThan(0);
    expect(reply.products.every((p) => p.category?.slug === 'dairy-eggs')).toBe(true);
  });

  it('если товар не найден, но названа категория — показывает категорию', async () => {
    const reply = await ask('Сколько стоит рыба?');
    expect(reply.intent).toBe('category');
    expect(reply.products.every((p) => p.category?.slug === 'meat-fish')).toBe(true);
  });

  it('подбирает товары местных фермеров', async () => {
    const reply = await ask('Покажи местных фермеров');
    expect(reply.products.length).toBeGreaterThan(0);
    expect(reply.products.every((p) => p.tags.includes('local-farmers'))).toBe(true);
  });

  it('находит самое дешёвое в категории — по возрастанию цены', async () => {
    const reply = await ask('Самые дешёвые овощи');
    const prices = reply.products.map((p) => p.price!.amount);
    expect(prices.length).toBeGreaterThan(0);
    expect([...prices].sort((a, b) => a - b)).toEqual(prices);
    expect(reply.products.every((p) => p.category?.slug === 'vegetables-fruits')).toBe(true);
  });

  it('честно говорит, когда товара нет', async () => {
    const reply = await ask('Сколько стоят трюфели?');
    expect(reply.products).toHaveLength(0);
    expect(reply.text).toContain('трюфели');
    expect(reply.suggestions.length).toBeGreaterThan(0);
  });

  it('не показывает покупателю закупочные цены', async () => {
    const reply = await ask('Покажи местных фермеров');
    expect(reply.products.every((p) => p.cost === undefined)).toBe(true);
  });
});

describe('Справка и роли', () => {
  it('отвечает на вопросы о заказе и доставке', async () => {
    expect((await ask('Как оформить заказ?')).text).toContain('Корзин');
    expect((await ask('Kiedy dostawa?', 'PL')).text).toContain('06:00–10:00');
  });

  it('склад показывает только фермеру', async () => {
    expect((await ask('Мой склад')).text).toContain('фермер');

    const reply = await ask('Мой склад', 'RU', farmerToken);
    expect(reply.text).toMatch(/позиций: \d+, в продаже: \d+/);
  });

  it('на непонятное отвечает подсказками', async () => {
    const reply = await ask('???');
    expect(reply.intent).toBe('unknown');
    expect(reply.suggestions).toContain('Сколько стоит лосось?');
  });

  it('проверяет запрос', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/v1/assistant/message', payload: { text: '' } });
    expect(res.statusCode).toBe(400);
  });
});
