import { parse as parseCsv } from 'csv-parse/sync';
import { badRequest } from '../../../lib/errors.js';
import type { CellValue, ParsedTable } from './types.js';

/**
 * Прайсы часто выгружают из 1С в windows-1251. Пробуем UTF-8, и если в тексте
 * появились символы замены — перечитываем в кириллической кодировке.
 */
export function decodeText(buffer: Buffer): string {
  const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
  if (!utf8.includes('�')) return utf8.replace(/^﻿/, '');
  try {
    return new TextDecoder('windows-1251').decode(buffer).replace(/^﻿/, '');
  } catch {
    return utf8.replace(/^﻿/, '');
  }
}

/** Определяем разделитель по первой строке: в русских выгрузках это чаще ';'. */
export function detectDelimiter(sample: string): string {
  const firstLine = sample.split(/\r?\n/, 1)[0] ?? '';
  const candidates = [';', ',', '\t', '|'];
  let best = ';';
  let bestCount = -1;
  for (const c of candidates) {
    const count = firstLine.split(c).length - 1;
    if (count > bestCount) {
      best = c;
      bestCount = count;
    }
  }
  return bestCount > 0 ? best : ';';
}

export function parseCsvTable(buffer: Buffer, options?: { delimiter?: string }): ParsedTable {
  const text = decodeText(buffer);
  const delimiter = options?.delimiter ?? detectDelimiter(text);

  let records: Record<string, string>[];
  try {
    records = parseCsv(text, {
      delimiter,
      columns: (header: string[]) => header.map((h, i) => (h?.trim() ? h.trim() : `column_${i + 1}`)),
      skip_empty_lines: true,
      relax_column_count: true,
      relax_quotes: true,
      trim: true,
      bom: true,
    }) as Record<string, string>[];
  } catch (err) {
    throw badRequest(`Не удалось разобрать CSV: ${(err as Error).message}`);
  }

  const headers = records.length > 0 ? Object.keys(records[0]!) : [];
  const rows: Record<string, CellValue>[] = records.map((record) => {
    const row: Record<string, CellValue> = {};
    for (const key of headers) {
      const value = record[key];
      row[key] = value === undefined || value === '' ? null : value;
    }
    return row;
  });

  return { headers, rows };
}
