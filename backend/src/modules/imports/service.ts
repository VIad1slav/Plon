import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { config } from '../../config.js';
import type { Db } from '../../db/index.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { offsetOf, pageMeta, type Pagination } from '../../lib/validate.js';
import type { SupplierRow } from '../suppliers/service.js';
import type { ColumnMapping } from './mapping.js';
import { detectFormat, type PriceListFormat } from './parsers/types.js';
import { ImportRunner, parseTable, previewTable, type ImportOptions } from './runner.js';

const iso = (v: Date | string | null) => (v === null ? null : v instanceof Date ? v.toISOString() : String(v));

interface JobRow {
  id: string;
  supplier_id: string;
  created_by: string | null;
  filename: string;
  stored_path: string | null;
  format: PriceListFormat;
  status: string;
  mapping: ColumnMapping;
  options: ImportOptions;
  stats: Record<string, number>;
  errors: unknown[];
  error_message: string | null;
  rows_total: number;
  rows_ok: number;
  rows_failed: number;
  started_at: Date | string | null;
  finished_at: Date | string | null;
  created_at: Date | string;
}

const mapJob = (row: JobRow) => ({
  id: row.id,
  supplierId: row.supplier_id,
  filename: row.filename,
  format: row.format,
  status: row.status,
  mapping: row.mapping ?? {},
  options: row.options ?? {},
  stats: row.stats ?? {},
  errors: row.errors ?? [],
  errorMessage: row.error_message,
  rowsTotal: row.rows_total,
  rowsOk: row.rows_ok,
  rowsFailed: row.rows_failed,
  startedAt: iso(row.started_at),
  finishedAt: iso(row.finished_at),
  createdAt: iso(row.created_at),
});

export class ImportService {
  private readonly runner: ImportRunner;

  constructor(private readonly db: Db) {
    this.runner = new ImportRunner(db);
  }

  /** Сохраняет загруженный прайс-лист и создаёт задачу импорта в статусе pending. */
  async createJob(input: {
    supplierId: string;
    filename: string;
    contentType?: string;
    buffer: Buffer;
    userId: string | null;
    mapping?: ColumnMapping;
    options?: ImportOptions;
  }) {
    const supplierRes = await this.db.query<SupplierRow>('SELECT * FROM suppliers WHERE id = $1', [
      input.supplierId,
    ]);
    const supplier = supplierRes.rows[0];
    if (!supplier) throw notFound('Поставщик не найден');

    const format = detectFormat(input.filename, input.contentType);
    if (!format) {
      throw badRequest('Поддерживаются форматы CSV, XLSX и XML/YML — определить формат файла не удалось');
    }

    await mkdir(config.UPLOAD_DIR, { recursive: true });
    const safeName = path.basename(input.filename).replace(/[^\p{L}\p{N}._-]+/gu, '_');
    const storedPath = path.join(config.UPLOAD_DIR, `${Date.now()}-${randomUUID().slice(0, 8)}-${safeName}`);
    await writeFile(storedPath, input.buffer);

    const { rows } = await this.db.query<JobRow>(
      `INSERT INTO import_jobs (supplier_id, created_by, filename, stored_path, format, mapping, options)
       VALUES ($1, $2, $3, $4, $5, COALESCE($6::jsonb, '{}'::jsonb), COALESCE($7::jsonb, '{}'::jsonb))
       RETURNING *`,
      [
        input.supplierId,
        input.userId,
        input.filename,
        storedPath,
        format,
        input.mapping ? JSON.stringify(input.mapping) : null,
        input.options ? JSON.stringify(input.options) : null,
      ],
    );
    const job = rows[0]!;

    // Превью считаем сразу: клиенту нужно увидеть колонки и проверить сопоставление.
    const table = parseTable(input.buffer, format, input.options ?? {});
    const preview = previewTable(table, {
      ...(supplier.column_mapping as ColumnMapping),
      ...(input.mapping ?? {}),
    });

    return { job: mapJob(job), preview };
  }

  async updateMapping(jobId: string, mapping: ColumnMapping, options?: ImportOptions) {
    const { rows } = await this.db.query<JobRow>(
      `UPDATE import_jobs
          SET mapping = $2::jsonb,
              options = COALESCE($3::jsonb, options)
        WHERE id = $1 AND status IN ('pending', 'failed')
      RETURNING *`,
      [jobId, JSON.stringify(mapping), options ? JSON.stringify(options) : null],
    );
    const job = rows[0];
    if (!job) throw badRequest('Задача не найдена или уже выполнена');
    return mapJob(job);
  }

  /** Сохраняет сопоставление колонок в карточке поставщика, чтобы применялось к следующим прайсам. */
  async saveMappingToSupplier(supplierId: string, mapping: ColumnMapping) {
    await this.db.query('UPDATE suppliers SET column_mapping = $2::jsonb, updated_at = now() WHERE id = $1', [
      supplierId,
      JSON.stringify(mapping),
    ]);
  }

  async run(jobId: string) {
    const result = await this.runner.run(jobId);
    const job = await this.get(jobId);
    return { job, ...result };
  }

  async preview(jobId: string, limit = 10) {
    const job = await this.getRow(jobId);
    if (!job.stored_path) throw badRequest('Файл задачи недоступен');
    const buffer = await readFile(job.stored_path);
    const table = parseTable(buffer, job.format, job.options ?? {});
    return previewTable(table, job.mapping ?? {}, limit);
  }

  async get(jobId: string) {
    return mapJob(await this.getRow(jobId));
  }

  private async getRow(jobId: string): Promise<JobRow> {
    const { rows } = await this.db.query<JobRow>('SELECT * FROM import_jobs WHERE id = $1', [jobId]);
    const job = rows[0];
    if (!job) throw notFound('Задача импорта не найдена');
    return job;
  }

  async list(page: Pagination, supplierId?: string) {
    const where = supplierId ? 'WHERE supplier_id = $3' : '';
    const params: unknown[] = [page.limit, offsetOf(page)];
    if (supplierId) params.push(supplierId);

    const countRes = await this.db.query<{ count: string }>(
      `SELECT count(*) AS count FROM import_jobs ${supplierId ? 'WHERE supplier_id = $1' : ''}`,
      supplierId ? [supplierId] : [],
    );
    const { rows } = await this.db.query<JobRow>(
      `SELECT * FROM import_jobs ${where} ORDER BY created_at DESC LIMIT $1 OFFSET $2`,
      params,
    );
    return { items: rows.map(mapJob), meta: pageMeta(page, Number(countRes.rows[0]?.count ?? 0)) };
  }
}
