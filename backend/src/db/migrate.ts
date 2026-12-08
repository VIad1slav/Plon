import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createDb, type Db } from './index.js';

const here = path.dirname(fileURLToPath(import.meta.url));
// В dev запускается из src/db, в проде — из dist/db; миграции лежат рядом с проектом.
const MIGRATIONS_DIR = path.resolve(here, '../../migrations');

const TRACKING_TABLE = `
  CREATE TABLE IF NOT EXISTS schema_migrations (
    name        text PRIMARY KEY,
    checksum    text NOT NULL,
    applied_at  timestamptz NOT NULL DEFAULT now()
  );
`;

export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

export async function runMigrations(db: Db, dir = MIGRATIONS_DIR): Promise<MigrationResult> {
  await db.exec(TRACKING_TABLE);

  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  const { rows } = await db.query<{ name: string; checksum: string }>(
    'SELECT name, checksum FROM schema_migrations',
  );
  const applied = new Map(rows.map((r) => [r.name, r.checksum]));

  const result: MigrationResult = { applied: [], skipped: [] };

  for (const file of files) {
    const sql = await readFile(path.join(dir, file), 'utf8');
    const checksum = createHash('sha256').update(sql).digest('hex');
    const known = applied.get(file);

    if (known) {
      if (known !== checksum) {
        throw new Error(
          `Миграция ${file} изменилась после применения. Не редактируйте применённые миграции — добавьте новую.`,
        );
      }
      result.skipped.push(file);
      continue;
    }

    await db.transaction(async (tx) => {
      await tx.exec(sql);
      await tx.query('INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)', [file, checksum]);
    });
    result.applied.push(file);
  }

  return result;
}

// Запуск напрямую: npm run migrate
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const db = await createDb();
  try {
    const { applied, skipped } = await runMigrations(db);
    if (applied.length === 0) {
      console.log(`Миграции актуальны (применено ранее: ${skipped.length}).`);
    } else {
      console.log(`Применены миграции:\n${applied.map((n) => `  + ${n}`).join('\n')}`);
    }
  } finally {
    await db.close();
  }
}
