import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import type { Db } from '../src/db/index.js';
import { hashPassword } from '../src/lib/password.js';
import { SupplierService } from '../src/modules/suppliers/service.js';
import { createTestDb, MemoryMailer } from './helpers.js';

let db: Db;
let app: FastifyInstance;
let token: string;
let supplierId: string;

const CSV = [
  'Артикул;Наименование;Бренд;Цена, руб;Остаток;Штрихкод;Категория',
  'T-1;Молоток слесарный;Stanley;450,00;12;460000100;Ручной инструмент',
  'T-2;Отвёртка крестовая;Stanley;120,50;40;460000101;Ручной инструмент',
  'T-3;Уровень 600 мм;Bosch;1 290,00;по запросу;460000102;Измерительный инструмент',
].join('\n');

const auth = () => ({ authorization: `Bearer ${token}` });

async function upload(content: string, filename = 'price.csv') {
  const form = new FormData();
  form.append('file', new Blob([content], { type: 'text/csv' }), filename);
  return app.inject({ method: 'POST', url: `/api/v1/admin/suppliers/${supplierId}/price-lists`, headers: auth(), payload: form });
}

beforeAll(async () => {
  db = await createTestDb();
  app = await buildApp({ db, mailer: new MemoryMailer(), logger: false });

  await new SupplierService(db).create({ code: 'test', name: 'Тестовый поставщик', defaultMarkupPercent: 20 });
  supplierId = (await new SupplierService(db).getRawByCode('test'))!.id;

  await db.query(
    `INSERT INTO users (email, password_hash, role, email_verified_at) VALUES ('boss@example.com', $1, 'admin', now())`,
    [await hashPassword('Password1234')],
  );
  const login = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email: 'boss@example.com', password: 'Password1234' },
  });
  token = login.json().tokens.accessToken;
});

afterAll(async () => {
  await app.close();
  await db.close();
});

describe('Загрузка прайс-листа через API', () => {
  let jobId: string;

  it('принимает файл и возвращает превью с угаданными колонками', async () => {
    const res = await upload(CSV);
    expect(res.statusCode).toBe(201);

    const { job, preview } = res.json();
    jobId = job.id;

    expect(job.status).toBe('pending');
    expect(job.format).toBe('csv');
    expect(preview.rowsTotal).toBe(3);
    expect(preview.mapping).toMatchObject({
      supplierSku: 'Артикул',
      name: 'Наименование',
      price: 'Цена, руб',
      stock: 'Остаток',
    });
  });

  it('принимает частичную разметку колонок', async () => {
    // Регрессия: разметка всегда неполная — заполнять все поля система не требует.
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/imports/${jobId}/mapping`,
      headers: auth(),
      payload: { mapping: { supplierSku: 'Артикул', price: 'Цена, руб' }, options: { dryRun: false } },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().job.mapping).toEqual({ supplierSku: 'Артикул', price: 'Цена, руб' });
  });

  it('отклоняет разметку с неизвестным полем', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/imports/${jobId}/mapping`,
      headers: auth(),
      payload: { mapping: { выдуманноеПоле: 'Артикул' } },
    });
    expect(res.statusCode).toBe(400);
  });

  it('выполняет импорт и считает розничные цены', async () => {
    await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/imports/${jobId}/mapping`,
      headers: auth(),
      payload: {
        mapping: { supplierSku: 'Артикул', name: 'Наименование', price: 'Цена, руб', stock: 'Остаток', brand: 'Бренд', category: 'Категория' },
        saveToSupplier: true,
      },
    });

    const run = await app.inject({ method: 'POST', url: `/api/v1/admin/imports/${jobId}/run`, headers: auth() });
    expect(run.statusCode).toBe(200);
    expect(run.json().stats).toMatchObject({ rowsOk: 3, rowsFailed: 0, offersCreated: 3, productsCreated: 3 });

    const list = await app.inject({ method: 'GET', url: '/api/v1/catalog/products?q=Молоток' });
    const product = list.json().items[0];
    expect(product.price.amount).toBe(540); // 450 * 1.20
    expect(product.stock).toBe(12);

    // «по запросу» в колонке остатка — это ноль, а не ошибка строки.
    const level = await app.inject({ method: 'GET', url: '/api/v1/catalog/products?q=Уровень' });
    expect(level.json().items[0].inStock).toBe(false);
  });

  it('сохранённая разметка подставляется в следующий прайс поставщика', async () => {
    const res = await upload(CSV, 'price-2.csv');
    expect(res.json().preview.mapping).toMatchObject({ supplierSku: 'Артикул', price: 'Цена, руб' });
  });

  it('не принимает файл неизвестного формата', async () => {
    const form = new FormData();
    form.append('file', new Blob(['что-то'], { type: 'application/octet-stream' }), 'price.docx');
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/suppliers/${supplierId}/price-lists`,
      headers: auth(),
      payload: form,
    });
    expect(res.statusCode).toBe(400);
  });

  it('закрыт для покупателя', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email: 'buyer@example.com', password: 'Password1234' },
    });
    const login = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'buyer@example.com', password: 'Password1234' },
    });
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/imports',
      headers: { authorization: `Bearer ${login.json().tokens.accessToken}` },
    });
    expect(res.statusCode).toBe(403);
  });
});
