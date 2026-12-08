import { XMLParser } from 'fast-xml-parser';
import { badRequest } from '../../../lib/errors.js';
import { decodeText } from './csv.js';
import type { CellValue, ParsedCategory, ParsedTable } from './types.js';

/**
 * YML (Yandex Market Language) — XML-фид с товарами. Разворачиваем каждый <offer>
 * в плоскую строку, чтобы дальше работал общий механизм сопоставления колонок.
 */

const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  isArray: (name) => ['offer', 'category', 'param', 'picture'].includes(name),
});

const asArray = <T>(value: T | T[] | undefined): T[] =>
  value === undefined || value === null ? [] : Array.isArray(value) ? value : [value];

function scalar(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value.trim() || null;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return scalar(value[0]);
  const obj = value as Record<string, unknown>;
  if ('#text' in obj) return scalar(obj['#text']);
  return null;
}

export function parseYmlTable(buffer: Buffer): ParsedTable {
  const text = decodeText(buffer);
  let doc: Record<string, unknown>;
  try {
    doc = xml.parse(text) as Record<string, unknown>;
  } catch (err) {
    throw badRequest(`Не удалось разобрать XML/YML: ${(err as Error).message}`);
  }

  const catalog = (doc['yml_catalog'] ?? doc['catalog'] ?? doc) as Record<string, unknown>;
  const shop = (catalog['shop'] ?? catalog) as Record<string, unknown>;
  const offersNode = shop['offers'] as Record<string, unknown> | undefined;
  const offers = asArray(offersNode?.['offer']) as Record<string, unknown>[];

  if (offers.length === 0) throw badRequest('В фиде не найдено ни одного <offer>');

  const categoriesNode = shop['categories'] as Record<string, unknown> | undefined;
  const categories: ParsedCategory[] = asArray(categoriesNode?.['category']).map((raw) => {
    const node = raw as Record<string, unknown>;
    return {
      id: String(node['@_id'] ?? ''),
      parentId: node['@_parentId'] ? String(node['@_parentId']) : null,
      name: scalar(node['#text'] ?? node) ?? '',
    };
  });
  const categoryNames = new Map(categories.map((c) => [c.id, c.name]));

  const headerOrder: string[] = [];
  const noteHeader = (name: string) => {
    if (!headerOrder.includes(name)) headerOrder.push(name);
  };

  const rows: Record<string, CellValue>[] = offers.map((offer) => {
    const row: Record<string, CellValue> = {};
    const set = (key: string, value: CellValue) => {
      if (value === null || value === '') return;
      noteHeader(key);
      row[key] = value;
    };

    set('id', scalar(offer['@_id']));
    set('available', scalar(offer['@_available']));
    set('group_id', scalar(offer['@_group_id']));

    for (const [key, value] of Object.entries(offer)) {
      if (key.startsWith('@_') || key === 'param' || key === 'picture') continue;
      set(key, scalar(value));
    }

    const pictures = asArray(offer['picture']).map((p) => scalar(p)).filter((p): p is string => !!p);
    if (pictures.length > 0) set('picture', pictures.join(','));

    // Имя товара: name, либо typePrefix + vendor + model.
    if (!row['name']) {
      const composed = [scalar(offer['typePrefix']), scalar(offer['vendor']), scalar(offer['model'])]
        .filter(Boolean)
        .join(' ');
      if (composed) set('name', composed);
    }

    const categoryId = scalar(offer['categoryId']);
    if (categoryId) set('categoryName', categoryNames.get(categoryId) ?? null);

    for (const raw of asArray(offer['param'])) {
      const node = raw as Record<string, unknown>;
      const paramName = scalar(node['@_name']);
      if (paramName) set(`param:${paramName}`, scalar(node['#text'] ?? node));
    }

    return row;
  });

  // Приводим все строки к общему набору колонок.
  for (const row of rows) {
    for (const header of headerOrder) if (!(header in row)) row[header] = null;
  }

  return { headers: headerOrder, rows, categories };
}
