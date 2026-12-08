import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '../src/db/index.js';
import { runMigrations } from '../src/db/migrate.js';

const MIGRATIONS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../migrations');

let db: Db;
let onlyFirst: string;

afterAll(async () => {
  await db?.close();
  if (onlyFirst) await rm(onlyFirst, { recursive: true, force: true });
});

describe('Обновление существующей базы', () => {
  it('переводит базу первой версии на схему Plon без потери данных', async () => {
    db = await createDb({ driver: 'pglite', pglitePath: 'memory://' });

    // База в состоянии «до Plon»: только первая миграция и пользователь со старой ролью.
    onlyFirst = await mkdtemp(path.join(tmpdir(), 'plon-mig-'));
    await cp(path.join(MIGRATIONS, '001_init.sql'), path.join(onlyFirst, '001_init.sql'));
    await runMigrations(db, onlyFirst);
    await db.query(`INSERT INTO users (email, password_hash, role) VALUES ('old@example.pl', 'x', 'customer')`);

    const result = await runMigrations(db, MIGRATIONS);
    expect(result.applied).toContain('002_plon_marketplace.sql');

    const { rows } = await db.query<{ role: string }>(`SELECT role FROM users WHERE email = 'old@example.pl'`);
    expect(rows[0]?.role).toBe('restaurant');
  });

  it('находит товар по названию на любом из четырёх языков', async () => {
    await db.query(
      `INSERT INTO products (sku, slug, name, name_i18n)
       VALUES ('P1', 'p1', 'Ziemniaki Myte', '{"PL":"Ziemniaki Myte","UA":"Картопля Мита","RU":"Картофель Мытый","EN":"Washed Potatoes"}')`,
    );

    for (const word of ['ziemniaki', 'картопля', 'картофель', 'potatoes']) {
      const { rows } = await db.query(`SELECT 1 FROM products WHERE search_tsv @@ plainto_tsquery('simple', $1)`, [word]);
      expect(rows, `поиск «${word}»`).toHaveLength(1);
    }
  });

  it('не допускает неизвестную роль', async () => {
    await expect(
      db.query(`INSERT INTO users (email, password_hash, role) VALUES ('x@example.pl', 'x', 'customer')`),
    ).rejects.toThrow();
  });
});
