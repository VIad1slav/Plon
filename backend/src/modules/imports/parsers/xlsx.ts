import { unzipSync } from 'fflate';
import { XMLParser } from 'fast-xml-parser';
import { badRequest } from '../../../lib/errors.js';
import type { CellValue, ParsedTable } from './types.js';

/**
 * Минимальный ридер XLSX: файл .xlsx — это zip с XML внутри.
 * Читаем workbook, связи, общие строки и ячейки нужного листа.
 * Собственная реализация вместо тяжёлой библиотеки: нам нужно только чтение.
 */

const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
  isArray: (name) => ['sheet', 'Relationship', 'si', 'row', 'c', 'r'].includes(name),
});

const asArray = <T>(value: T | T[] | undefined): T[] =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

/** "BC12" -> 54 (0-based индекс колонки). */
export function columnIndex(cellRef: string): number {
  const letters = /^([A-Z]+)/.exec(cellRef.toUpperCase())?.[1] ?? 'A';
  let index = 0;
  for (const ch of letters) index = index * 26 + (ch.charCodeAt(0) - 64);
  return index - 1;
}

function textOf(node: unknown): string {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string') return node;
  if (typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  const obj = node as Record<string, unknown>;
  if ('#text' in obj) return textOf(obj['#text']);
  // Строка с форматированием: <si><r><t>часть</t></r>...
  if ('r' in obj) return asArray(obj['r']).map((part) => textOf((part as Record<string, unknown>)['t'])).join('');
  if ('t' in obj) return textOf(obj['t']);
  return '';
}

function readSharedStrings(files: Record<string, Uint8Array>): string[] {
  const raw = files['xl/sharedStrings.xml'];
  if (!raw) return [];
  const doc = xml.parse(Buffer.from(raw).toString('utf8')) as Record<string, unknown>;
  const sst = doc['sst'] as Record<string, unknown> | undefined;
  return asArray(sst?.['si']).map((si) => textOf(si));
}

interface SheetRef {
  name: string;
  path: string;
}

function readSheets(files: Record<string, Uint8Array>): SheetRef[] {
  const workbookRaw = files['xl/workbook.xml'];
  if (!workbookRaw) throw badRequest('Файл не похож на XLSX: нет xl/workbook.xml');

  const workbook = xml.parse(Buffer.from(workbookRaw).toString('utf8')) as Record<string, unknown>;
  const sheetsNode = (workbook['workbook'] as Record<string, unknown> | undefined)?.['sheets'] as
    | Record<string, unknown>
    | undefined;
  const sheets = asArray(sheetsNode?.['sheet']) as Record<string, string>[];

  const relsRaw = files['xl/_rels/workbook.xml.rels'];
  const rels = new Map<string, string>();
  if (relsRaw) {
    const relsDoc = xml.parse(Buffer.from(relsRaw).toString('utf8')) as Record<string, unknown>;
    const list = asArray(
      (relsDoc['Relationships'] as Record<string, unknown> | undefined)?.['Relationship'],
    ) as Record<string, string>[];
    for (const rel of list) {
      const id = rel['@_Id'];
      const target = rel['@_Target'];
      if (id && target) rels.set(id, target.replace(/^\/?xl\//, '').replace(/^\.\//, ''));
    }
  }

  return sheets.map((sheet, index) => {
    const relId = sheet['@_r:id'] ?? sheet['@_id'] ?? '';
    const target = rels.get(relId) ?? `worksheets/sheet${index + 1}.xml`;
    return { name: sheet['@_name'] ?? `Лист${index + 1}`, path: `xl/${target}` };
  });
}

export function parseXlsxTable(buffer: Buffer, options?: { sheet?: string | number }): ParsedTable {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(new Uint8Array(buffer));
  } catch (err) {
    throw badRequest(`Не удалось прочитать XLSX: ${(err as Error).message}`);
  }

  const sheets = readSheets(files);
  if (sheets.length === 0) throw badRequest('В книге нет листов');

  const wanted =
    typeof options?.sheet === 'number'
      ? sheets[options.sheet]
      : options?.sheet
        ? sheets.find((s) => s.name === options.sheet)
        : sheets[0];
  const sheet = wanted ?? sheets[0]!;

  const sheetRaw = files[sheet.path];
  if (!sheetRaw) throw badRequest(`Лист «${sheet.name}» не найден внутри файла`);

  const shared = readSharedStrings(files);
  const doc = xml.parse(Buffer.from(sheetRaw).toString('utf8')) as Record<string, unknown>;
  const sheetData = (doc['worksheet'] as Record<string, unknown> | undefined)?.['sheetData'] as
    | Record<string, unknown>
    | undefined;
  const rawRows = asArray(sheetData?.['row']) as Record<string, unknown>[];

  const grid: CellValue[][] = [];
  for (const rawRow of rawRows) {
    const cells = asArray(rawRow['c']) as Record<string, unknown>[];
    const line: CellValue[] = [];
    for (const cell of cells) {
      const ref = (cell['@_r'] as string | undefined) ?? '';
      const index = ref ? columnIndex(ref) : line.length;
      const type = (cell['@_t'] as string | undefined) ?? 'n';
      const rawValue = cell['v'];

      let value: CellValue = null;
      if (type === 's') {
        const i = Number(textOf(rawValue));
        value = Number.isInteger(i) ? (shared[i] ?? null) : null;
      } else if (type === 'inlineStr') {
        value = textOf(cell['is']) || null;
      } else if (type === 'b') {
        value = textOf(rawValue) === '1' ? 'true' : 'false';
      } else if (type === 'e') {
        value = null;
      } else {
        const text = textOf(rawValue);
        if (text === '') value = null;
        else {
          const num = Number(text);
          value = Number.isFinite(num) ? num : text;
        }
      }

      while (line.length < index) line.push(null);
      line[index] = value;
    }
    grid.push(line);
  }

  // Заголовки — первая строка, где заполнено больше одной ячейки.
  const headerIndex = grid.findIndex((line) => line.filter((c) => c !== null && c !== '').length > 1);
  if (headerIndex === -1) return { headers: [], rows: [], sheetName: sheet.name };

  const headerLine = grid[headerIndex]!;
  const headers = headerLine.map((cell, i) => {
    const text = cell === null ? '' : String(cell).trim();
    return text || `column_${i + 1}`;
  });

  const rows: Record<string, CellValue>[] = [];
  for (const line of grid.slice(headerIndex + 1)) {
    if (line.every((cell) => cell === null || cell === '')) continue;
    const row: Record<string, CellValue> = {};
    headers.forEach((header, i) => {
      const value = line[i];
      row[header] = value === undefined || value === '' ? null : value;
    });
    rows.push(row);
  }

  return { headers, rows, sheetName: sheet.name };
}

export function listXlsxSheets(buffer: Buffer): string[] {
  return readSheets(unzipSync(new Uint8Array(buffer))).map((s) => s.name);
}
