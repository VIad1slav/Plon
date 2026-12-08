import { buildApp } from './app.js';
import { config } from './config.js';
import { closeDb, getDb } from './db/index.js';
import { runMigrations } from './db/migrate.js';

const db = await getDb();

// Схема приводится к актуальной на старте: одна команда для запуска сервиса.
const migrations = await runMigrations(db);

const app = await buildApp({ db });
if (migrations.applied.length > 0) {
  app.log.info({ applied: migrations.applied }, 'Применены миграции');
}

const shutdown = async (signal: string) => {
  app.log.info(`Получен ${signal}, останавливаемся`);
  try {
    await app.close();
    await closeDb();
    process.exit(0);
  } catch (err) {
    app.log.error({ err }, 'Ошибка при остановке');
    process.exit(1);
  }
};

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

try {
  await app.listen({ port: config.PORT, host: config.HOST });
} catch (err) {
  app.log.error({ err }, 'Не удалось запустить сервер');
  process.exit(1);
}
