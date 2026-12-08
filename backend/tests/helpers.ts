import { createDb, type Db } from '../src/db/index.js';
import { runMigrations } from '../src/db/migrate.js';
import { LogMailer, type Mail, type Mailer } from '../src/lib/mailer.js';

/** Чистая база в памяти на каждый тест-файл: настоящий Postgres (PGlite), без Docker. */
export async function createTestDb(): Promise<Db> {
  const db = await createDb({ driver: 'pglite', pglitePath: 'memory://' });
  await runMigrations(db);
  return db;
}

export class MemoryMailer implements Mailer {
  readonly sent: Mail[] = [];
  async send(mail: Mail) {
    this.sent.push(mail);
  }
}

export const silentMailer = () => new MemoryMailer();
export { LogMailer };
