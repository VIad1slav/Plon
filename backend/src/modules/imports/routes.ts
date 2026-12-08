import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { badRequest } from '../../lib/errors.js';
import { paginationSchema, parse, uuidSchema } from '../../lib/validate.js';
import { IMPORT_FIELDS } from './mapping.js';
import type { ImportService } from './service.js';

// z.record с enum-ключом в Zod 4 требует ВСЕ ключи, а разметка всегда частичная:
// поэтому описываем объект с необязательными полями.
const mappingShape = z.object(
  Object.fromEntries(IMPORT_FIELDS.map((field) => [field, z.string().min(1)])) as Record<
    (typeof IMPORT_FIELDS)[number],
    z.ZodString
  >,
)
  .partial()
  // Неизвестное поле — почти всегда опечатка: лучше ответить ошибкой, чем молча его потерять.
  .strict();

const mappingSchema = mappingShape.optional();

const optionsSchema = z
  .object({
    deactivateMissing: z.boolean().optional(),
    autoCreateProducts: z.boolean().optional(),
    dryRun: z.boolean().optional(),
    sheet: z.union([z.string(), z.number().int().min(0)]).optional(),
    delimiter: z.string().min(1).max(2).optional(),
    defaultCurrency: z.string().length(3).optional(),
  })
  .optional();

/** Поля формы приходят строками — разбираем JSON, если он передан. */
function parseJsonField(value: unknown, field: string): unknown {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    throw badRequest(`Поле ${field} должно быть корректным JSON`);
  }
}

export function importRoutes(imports: ImportService) {
  return async function routes(app: FastifyInstance) {
    const staff = { preHandler: app.requireRole('manager', 'admin') };

    // Загрузка прайс-листа: multipart/form-data с полем file
    // и необязательными полями mapping / options (JSON-строки).
    app.post('/suppliers/:id/price-lists', staff, async (request, reply) => {
      const { id } = parse(z.object({ id: uuidSchema }), request.params);

      const part = await request.file();
      if (!part) throw badRequest('Ожидается файл в поле "file" (multipart/form-data)');

      const buffer = await part.toBuffer();
      if (buffer.length === 0) throw badRequest('Файл пустой');

      const fields = part.fields as Record<string, { value?: unknown } | undefined>;
      const mapping = parse(mappingSchema, parseJsonField(fields['mapping']?.value, 'mapping'));
      const options = parse(optionsSchema, parseJsonField(fields['options']?.value, 'options'));

      const result = await imports.createJob({
        supplierId: id,
        filename: part.filename,
        contentType: part.mimetype,
        buffer,
        userId: request.user?.id ?? null,
        ...(mapping ? { mapping } : {}),
        ...(options ? { options } : {}),
      });

      return reply.code(201).send(result);
    });

    app.get('/imports', staff, async (request) => {
      const query = parse(paginationSchema.extend({ supplierId: uuidSchema.optional() }), request.query);
      return imports.list({ page: query.page, limit: query.limit }, query.supplierId);
    });

    app.get('/imports/:id', staff, async (request) => {
      const { id } = parse(z.object({ id: uuidSchema }), request.params);
      return { job: await imports.get(id) };
    });

    app.get('/imports/:id/preview', staff, async (request) => {
      const { id } = parse(z.object({ id: uuidSchema }), request.params);
      const { limit } = parse(z.object({ limit: z.coerce.number().int().min(1).max(100).default(10) }), request.query);
      return imports.preview(id, limit);
    });

    // Уточнение сопоставления колонок перед запуском.
    app.patch('/imports/:id/mapping', staff, async (request) => {
      const { id } = parse(z.object({ id: uuidSchema }), request.params);
      const body = parse(
        z.object({
          mapping: mappingShape,
          options: optionsSchema,
          saveToSupplier: z.boolean().optional(),
        }),
        request.body,
      );

      const job = await imports.updateMapping(id, body.mapping, body.options);
      if (body.saveToSupplier) await imports.saveMappingToSupplier(job.supplierId, body.mapping);
      return { job };
    });

    app.post('/imports/:id/run', staff, async (request) => {
      const { id } = parse(z.object({ id: uuidSchema }), request.params);
      return imports.run(id);
    });

    app.get('/imports/fields', staff, async () => ({ fields: IMPORT_FIELDS }));
  };
}
