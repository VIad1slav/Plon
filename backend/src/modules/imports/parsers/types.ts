export type CellValue = string | number | null;

export interface ParsedCategory {
  id: string;
  parentId: string | null;
  name: string;
}

/** Любой прайс-лист приводится к одной табличной модели: заголовки + строки. */
export interface ParsedTable {
  headers: string[];
  rows: Record<string, CellValue>[];
  /** Категории из YML-фида, если поставщик их передал. */
  categories?: ParsedCategory[];
  sheetName?: string;
}

export type PriceListFormat = 'csv' | 'xlsx' | 'yml';

export function detectFormat(filename: string, contentType?: string): PriceListFormat | null {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.csv') || lower.endsWith('.txt')) return 'csv';
  if (lower.endsWith('.xlsx') || lower.endsWith('.xlsm')) return 'xlsx';
  if (lower.endsWith('.xml') || lower.endsWith('.yml')) return 'yml';
  if (contentType?.includes('spreadsheet')) return 'xlsx';
  if (contentType?.includes('xml')) return 'yml';
  if (contentType?.includes('csv')) return 'csv';
  return null;
}
