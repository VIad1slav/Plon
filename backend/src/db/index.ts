import pg from 'pg';
import { config } from '../config.js';

export interface QueryResult<T> {
  rows: T[];
  rowCount: number;
}

/**
 * Минимальный контракт доступа к БД. Один и тот же код работает поверх
 * обычного PostgreSQL (прод) и встроенного PGlite (локальная разработка, тесты).
 */
export interface Db {
  query<T = Record<string, unknown>>(text: string, params?: readonly unknown[]): Promise<QueryResult<T>>;
  /** Выполнить несколько инструкций подряд (миграции). */
  exec(sql: string): Promise<void>;
  /** Транзакция: при исключении внутри — откат. */
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

// В PostgreSQL bigint/numeric приходят строками, чтобы не терять точность.
// Мы работаем с деньгами в минорных единицах и парсим их явно там, где нужно.

class PostgresDb implements Db {
  constructor(private readonly pool: pg.Pool) {}

  async query<T = Record<string, unknown>>(text: string, params: readonly unknown[] = []) {
    const res = await this.pool.query(text, params as unknown[]);
    return { rows: res.rows as T[], rowCount: res.rowCount ?? 0 };
  }

  async exec(sql: string) {
    await this.pool.query(sql);
  }

  async transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    const tx: Db = {
      query: async <R>(text: string, params: readonly unknown[] = []) => {
        const res = await client.query(text, params as unknown[]);
        return { rows: res.rows as R[], rowCount: res.rowCount ?? 0 };
      },
      exec: async (sql: string) => {
        await client.query(sql);
      },
      // Вложенная транзакция переиспользует текущую (без savepoint-ов).
      transaction: async <R>(inner: (tx: Db) => Promise<R>) => inner(tx),
      close: async () => {},
    };

    try {
      await client.query('BEGIN');
      const result = await fn(tx);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async close() {
    await this.pool.end();
  }
}

interface PgliteLike {
  query(sql: string, params?: unknown[]): Promise<{ rows: unknown[]; affectedRows?: number }>;
  exec(sql: string): Promise<unknown>;
  close(): Promise<void>;
}

class PgliteDb implements Db {
  private inTransaction = false;

  constructor(private readonly pglite: PgliteLike) {}

  async query<T = Record<string, unknown>>(text: string, params: readonly unknown[] = []) {
    const res = await this.pglite.query(text, params as unknown[]);
    const rows = res.rows as T[];
    return { rows, rowCount: res.affectedRows ?? rows.length };
  }

  async exec(sql: string) {
    await this.pglite.exec(sql);
  }

  async transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    // PGlite — одно соединение, поэтому транзакции линейные, а вложенные
    // просто выполняются в уже открытой.
    if (this.inTransaction) return fn(this);

    this.inTransaction = true;
    try {
      await this.pglite.query('BEGIN');
      const result = await fn(this);
      await this.pglite.query('COMMIT');
      return result;
    } catch (err) {
      await this.pglite.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      this.inTransaction = false;
    }
  }

  async close() {
    await this.pglite.close();
  }
}

let instance: Db | null = null;

export async function createDb(options?: { url?: string; driver?: 'postgres' | 'pglite'; pglitePath?: string }): Promise<Db> {
  const driver = options?.driver ?? config.DB_DRIVER;

  if (driver === 'pglite') {
    const { PGlite } = await import('@electric-sql/pglite');
    const path = options?.pglitePath ?? config.PGLITE_PATH;
    // 'memory://' — база живёт только в памяти процесса (используется в тестах).
    const pglite = await PGlite.create(path);
    return new PgliteDb(pglite as unknown as PgliteLike);
  }

  const pool = new pg.Pool({
    connectionString: options?.url ?? config.DATABASE_URL,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  // Проверяем соединение сразу, чтобы упасть на старте, а не на первом запросе.
  const probe = await pool.connect();
  probe.release();
  return new PostgresDb(pool);
}

/** Общий экземпляр для приложения. */
export async function getDb(): Promise<Db> {
  if (!instance) instance = await createDb();
  return instance;
}

export async function closeDb(): Promise<void> {
  if (instance) {
    await instance.close();
    instance = null;
  }
}
