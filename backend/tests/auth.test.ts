import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import type { Db } from '../src/db/index.js';
import { createTestDb, MemoryMailer } from './helpers.js';

let db: Db;
let app: FastifyInstance;
let mailer: MemoryMailer;

const post = (url: string, payload: unknown, token?: string) =>
  app.inject({
    method: 'POST',
    url,
    payload: payload as Record<string, unknown>,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });

beforeAll(async () => {
  db = await createTestDb();
  mailer = new MemoryMailer();
  app = await buildApp({ db, mailer, logger: false });
});

afterAll(async () => {
  await app.close();
  await db.close();
});

describe('Регистрация', () => {
  it('создаёт пользователя и отправляет письмо с подтверждением', async () => {
    const res = await post('/api/v1/auth/register', {
      email: 'User@Example.com',
      password: 'Password1234',
      fullName: 'Иван Иванов',
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.user.email).toBe('user@example.com'); // email нормализуется
    expect(body.user.role).toBe('restaurant'); // роль по умолчанию на Plon
    expect(body.user.emailVerified).toBe(false);
    expect(mailer.sent.at(-1)?.to).toBe('user@example.com');
  });

  it('не допускает повторную регистрацию того же email в другом регистре', async () => {
    const res = await post('/api/v1/auth/register', {
      email: 'USER@example.com',
      password: 'Password1234',
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('conflict');
  });

  it('отклоняет слабый пароль', async () => {
    const res = await post('/api/v1/auth/register', { email: 'weak@example.com', password: 'short1' });
    expect(res.statusCode).toBe(400);
  });

  it('подтверждает email по одноразовому токену', async () => {
    const register = await post('/api/v1/auth/register', {
      email: 'verify@example.com',
      password: 'Password1234',
    });
    const token = register.json().emailVerifyToken as string;

    expect((await post('/api/v1/auth/verify-email', { token })).statusCode).toBe(204);
    // Повторное использование того же токена не проходит.
    expect((await post('/api/v1/auth/verify-email', { token })).statusCode).toBe(400);

    const login = await post('/api/v1/auth/login', { email: 'verify@example.com', password: 'Password1234' });
    expect(login.json().user.emailVerified).toBe(true);
  });
});

describe('Регистрация компаний Plon', () => {
  it('сохраняет компанию, NIP и данные заведения ресторана', async () => {
    const res = await post('/api/v1/auth/register', {
      email: 'trattoria@example.pl',
      password: 'Password1234',
      companyName: 'Trattoria Roma',
      nip: 'PL 525-123-00-07',
      phone: '+48 600 100 200',
      role: 'restaurant',
      profile: { firstVenueName: 'Trattoria Roma', cuisineType: 'italian', deliveryWindowFrom: '06:00' },
    });

    expect(res.statusCode).toBe(201);
    const { user } = res.json();
    expect(user).toMatchObject({
      role: 'restaurant',
      companyName: 'Trattoria Roma',
      nip: '5251230007', // нормализован: без префикса страны, пробелов и дефисов
      profile: { firstVenueName: 'Trattoria Roma', cuisineType: 'italian' },
    });
  });

  it('отклоняет NIP с неверной контрольной суммой', async () => {
    const res = await post('/api/v1/auth/register', {
      email: 'badnip@example.pl',
      password: 'Password1234',
      nip: '5251230008',
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toMatch(/NIP/);
  });

  it('заводит фермеру карточку поставщика сразу при регистрации', async () => {
    const reg = await post('/api/v1/auth/register', {
      email: 'farm@example.pl',
      password: 'Password1234',
      companyName: 'Gospodarstwo Testowe',
      role: 'farmer',
      profile: { farmType: ['vegetables', 'fruits'] },
    });
    expect(reg.statusCode).toBe(201);

    const supplier = await db.query<{ name: string; is_local: boolean; currency: string; default_markup_percent: string }>(
      `SELECT s.name, s.is_local, s.currency, s.default_markup_percent
         FROM suppliers s JOIN users u ON u.id = s.owner_user_id
        WHERE u.email = 'farm@example.pl'`,
    );
    expect(supplier.rows[0]).toMatchObject({ name: 'Gospodarstwo Testowe', is_local: true, currency: 'PLN' });
    expect(Number(supplier.rows[0]!.default_markup_percent)).toBe(0);
  });

  it('не даёт зарегистрироваться сотрудником площадки', async () => {
    const res = await post('/api/v1/auth/register', {
      email: 'sneaky@example.pl',
      password: 'Password1234',
      role: 'admin',
    });
    expect(res.statusCode).toBe(400);
  });

  it('возвращает роль и компанию в /me после входа', async () => {
    await post('/api/v1/auth/register', {
      email: 'driver@example.pl',
      password: 'Password1234',
      companyName: 'TransFresh',
      role: 'logistics',
    });
    const { tokens } = (await post('/api/v1/auth/login', { email: 'driver@example.pl', password: 'Password1234' })).json();
    const me = await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { authorization: `Bearer ${tokens.accessToken}` } });
    expect(me.json().user).toMatchObject({ role: 'logistics', companyName: 'TransFresh' });
  });
});

describe('Вход', () => {
  it('выдаёт пару токенов', async () => {
    const res = await post('/api/v1/auth/login', { email: 'user@example.com', password: 'Password1234' });
    expect(res.statusCode).toBe(200);
    const { tokens } = res.json();
    expect(tokens.accessToken.split('.')).toHaveLength(3);
    expect(tokens.refreshToken).toBeTruthy();
    expect(tokens.expiresIn).toBe(900);
  });

  it('отвечает одинаково на неизвестный email и неверный пароль', async () => {
    const wrongPassword = await post('/api/v1/auth/login', {
      email: 'user@example.com',
      password: 'WrongPassword1',
    });
    const unknownEmail = await post('/api/v1/auth/login', {
      email: 'nobody@example.com',
      password: 'WrongPassword1',
    });

    expect(wrongPassword.statusCode).toBe(401);
    expect(unknownEmail.statusCode).toBe(401);
    expect(wrongPassword.json().error.message).toBe(unknownEmail.json().error.message);
  });

  it('пускает по access-токену в /me и не пускает без него', async () => {
    const { tokens } = (
      await post('/api/v1/auth/login', { email: 'user@example.com', password: 'Password1234' })
    ).json();

    const me = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${tokens.accessToken}` },
    });
    expect(me.json().user.email).toBe('user@example.com');

    const anonymous = await app.inject({ method: 'GET', url: '/api/v1/auth/me' });
    expect(anonymous.statusCode).toBe(401);

    const broken = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: 'Bearer не-настоящий-токен' },
    });
    expect(broken.statusCode).toBe(401);
  });
});

describe('Refresh-токены', () => {
  it('ротируются: старый токен перестаёт работать', async () => {
    const { tokens } = (
      await post('/api/v1/auth/login', { email: 'user@example.com', password: 'Password1234' })
    ).json();

    const rotated = await post('/api/v1/auth/refresh', { refreshToken: tokens.refreshToken });
    expect(rotated.statusCode).toBe(200);
    expect(rotated.json().refreshToken).not.toBe(tokens.refreshToken);

    const reused = await post('/api/v1/auth/refresh', { refreshToken: tokens.refreshToken });
    expect(reused.statusCode).toBe(401);
  });

  it('при переиспользовании гасит всю семью токенов', async () => {
    const { tokens } = (
      await post('/api/v1/auth/login', { email: 'user@example.com', password: 'Password1234' })
    ).json();

    const second = (await post('/api/v1/auth/refresh', { refreshToken: tokens.refreshToken })).json();
    // Кто-то предъявил украденный старый токен...
    await post('/api/v1/auth/refresh', { refreshToken: tokens.refreshToken });

    // ...значит и легитимный преемник больше не действует.
    const afterBreach = await post('/api/v1/auth/refresh', { refreshToken: second.refreshToken });
    expect(afterBreach.statusCode).toBe(401);
  });

  it('logout отзывает конкретный токен', async () => {
    const { tokens } = (
      await post('/api/v1/auth/login', { email: 'user@example.com', password: 'Password1234' })
    ).json();

    expect((await post('/api/v1/auth/logout', { refreshToken: tokens.refreshToken })).statusCode).toBe(204);
    expect((await post('/api/v1/auth/refresh', { refreshToken: tokens.refreshToken })).statusCode).toBe(401);
  });
});

describe('Сброс пароля', () => {
  it('меняет пароль по токену и разлогинивает все сессии', async () => {
    await post('/api/v1/auth/register', { email: 'reset@example.com', password: 'OldPassword1' });
    const { tokens } = (
      await post('/api/v1/auth/login', { email: 'reset@example.com', password: 'OldPassword1' })
    ).json();

    const request = await post('/api/v1/auth/request-password-reset', { email: 'reset@example.com' });
    const resetToken = request.json().resetToken as string;
    expect(resetToken).toBeTruthy();

    expect((await post('/api/v1/auth/reset-password', { token: resetToken, password: 'NewPassword1' })).statusCode).toBe(204);

    expect((await post('/api/v1/auth/login', { email: 'reset@example.com', password: 'OldPassword1' })).statusCode).toBe(401);
    expect((await post('/api/v1/auth/login', { email: 'reset@example.com', password: 'NewPassword1' })).statusCode).toBe(200);
    // Старые сессии больше не обновляются.
    expect((await post('/api/v1/auth/refresh', { refreshToken: tokens.refreshToken })).statusCode).toBe(401);
  });

  it('не раскрывает, зарегистрирован ли адрес', async () => {
    const res = await post('/api/v1/auth/request-password-reset', { email: 'unknown@example.com' });
    expect(res.statusCode).toBe(200);
    expect(res.json().resetToken).toBeUndefined();
  });
});

describe('Разграничение доступа', () => {
  it('покупателя не пускает в админские маршруты', async () => {
    const { tokens } = (
      await post('/api/v1/auth/login', { email: 'user@example.com', password: 'Password1234' })
    ).json();

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/suppliers',
      headers: { authorization: `Bearer ${tokens.accessToken}` },
    });
    expect(res.statusCode).toBe(403);
  });

  it('менеджера пускает читать, но не создавать поставщиков', async () => {
    await db.query("UPDATE users SET role = 'manager' WHERE email = 'user@example.com'");
    const { tokens } = (
      await post('/api/v1/auth/login', { email: 'user@example.com', password: 'Password1234' })
    ).json();

    const list = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/suppliers',
      headers: { authorization: `Bearer ${tokens.accessToken}` },
    });
    expect(list.statusCode).toBe(200);

    const create = await post('/api/v1/admin/suppliers', { code: 'x1', name: 'Тест' }, tokens.accessToken);
    expect(create.statusCode).toBe(403);
  });
});
