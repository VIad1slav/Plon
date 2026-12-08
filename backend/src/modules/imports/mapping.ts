import type { CellValue } from './parsers/types.js';

/** Поля системы, в которые можно отобразить колонки прайс-листа. */
export const IMPORT_FIELDS = [
  'supplierSku',
  'name',
  'price',
  'currency',
  'stock',
  'brand',
  'barcode',
  'category',
  'description',
  'image',
  'unit',
  'minOrder',
  'leadTimeDays',
] as const;

export type ImportField = (typeof IMPORT_FIELDS)[number];

/** Сопоставление: поле системы -> заголовок колонки в файле. */
export type ColumnMapping = Partial<Record<ImportField, string>>;

const ALIASES: Record<ImportField, string[]> = {
  supplierSku: [
    'артикул', 'артикулпоставщика', 'код', 'кодтовара', 'код1с', 'номенклатуракод',
    'sku', 'id', 'offerid', 'vendorcode', 'article', 'partnumber', 'парт',
    'indeks', 'kod', 'kodtowaru', 'symbol', 'nrkatalogowy',
  ],
  name: [
    'наименование', 'название', 'товар', 'номенклатура', 'продукт', 'name', 'title', 'model',
    'nazwa', 'nazwatowaru', 'nazwaproduktu', 'produkt', 'towar',
  ],
  price: [
    'цена', 'ценаруб', 'ценаопт', 'оптоваяцена', 'закупочнаяцена', 'закупка', 'ценазакуп',
    'стоимость', 'price', 'cost', 'wholesaleprice',
    'cena', 'cenanetto', 'cenazakupu', 'cenahurtowa', 'cenabrutto', 'cenazakg', 'cenazaszt',
  ],
  currency: ['валюта', 'currency', 'currencyid', 'waluta'],
  // Порядок важен: сначала колонки с реальным количеством, потом признак «есть/нет».
  stock: [
    'остаток', 'остатки', 'количество', 'колво', 'склад',
    'stock', 'quantity', 'qty', 'count', 'balance',
    'stan', 'stanmagazynowy', 'ilość', 'ilosc', 'magazyn',
    'наличие', 'вналичии', 'available', 'dostępność', 'dostepnosc',
  ],
  brand: ['бренд', 'производитель', 'торговаямарка', 'марка', 'brand', 'vendor', 'manufacturer', 'producent', 'marka'],
  barcode: ['штрихкод', 'штрихкоды', 'barcode', 'ean', 'ean13', 'gtin', 'upc', 'kodkreskowy'],
  // 'categoryname' раньше 'category': в YML есть и categoryId, и categoryName.
  category: [
    'категория', 'группа', 'группатоваров', 'раздел', 'categoryname', 'category', 'group',
    'kategoria', 'grupa', 'grupatowarowa',
  ],
  description: ['описание', 'описаниетовара', 'description', 'comment', 'примечание', 'opis', 'uwagi'],
  image: ['фото', 'изображение', 'картинка', 'ссылканафото', 'picture', 'image', 'photo', 'img', 'zdjęcie', 'zdjecie'],
  unit: ['единица', 'ед', 'едизм', 'единицаизмерения', 'unit', 'uom', 'jm', 'jednostka', 'jednostkamiary'],
  minOrder: [
    'минимальнаяпартия', 'минпартия', 'кратность', 'минзаказ', 'минимальныйзаказ',
    'minquantity', 'minorder', 'minqty',
    'minimalnezamówienie', 'minimalnezamowienie', 'minzamówienie', 'minzamowienie',
  ],
  leadTimeDays: [
    'срокпоставки', 'срокидоставки', 'сроки', 'deliverydays', 'leadtime', 'leadtimedays',
    'czasdostawy', 'terminrealizacji',
  ],
};

const normalizeHeader = (header: string) =>
  header
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[\s._\-/\\()[\]{}"'`,:;+*№%#]/g, '')
    .trim();

/**
 * Пытается угадать сопоставление колонок по их заголовкам.
 * Синонимы перебираются в порядке приоритета (первый в списке — самый желанный),
 * сначала ищется точное совпадение, и только потом вхождение подстроки.
 */
export function detectMapping(headers: string[]): ColumnMapping {
  const mapping: ColumnMapping = {};
  const normalized = headers.map((h) => ({ raw: h, norm: normalizeHeader(h) }));
  const used = new Set<string>();

  for (const field of IMPORT_FIELDS) {
    const aliases = ALIASES[field];

    let match = aliases
      .map((alias) => normalized.find((h) => !used.has(h.raw) && h.norm === alias))
      .find((h) => h !== undefined);

    if (!match) {
      match = aliases
        .filter((alias) => alias.length >= 4)
        .map((alias) => normalized.find((h) => !used.has(h.raw) && h.norm.includes(alias)))
        .find((h) => h !== undefined);
    }

    if (match) {
      mapping[field] = match.raw;
      used.add(match.raw);
    }
  }

  return mapping;
}

// ------------------------------ Нормализация значений ------------------------------

const CURRENCY_ALIASES: Record<string, string> = {
  rur: 'RUB', rub: 'RUB', 'руб': 'RUB', 'р': 'RUB', '₽': 'RUB', 'рубль': 'RUB',
  usd: 'USD', $: 'USD', 'дол': 'USD', eur: 'EUR', '€': 'EUR', 'евро': 'EUR',
  kzt: 'KZT', byn: 'BYN', byr: 'BYN', uah: 'UAH', cny: 'CNY',
  pln: 'PLN', 'zł': 'PLN', zl: 'PLN', 'złoty': 'PLN', 'zlotych': 'PLN', 'złotych': 'PLN',
};

export function normalizeCurrency(value: CellValue, fallback = 'RUB'): string {
  if (value === null || value === undefined) return fallback;
  const key = String(value).trim().toLowerCase().replace(/\./g, '');
  return CURRENCY_ALIASES[key] ?? (/^[a-z]{3}$/.test(key) ? key.toUpperCase() : fallback);
}

/**
 * Цена -> целое число минорных единиц (копеек).
 * Понимает "1 234,56", "1.234,56 руб.", 1234.56, "1234".
 */
export function parsePriceToMinor(value: CellValue): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? Math.round(value * 100) : null;
  }

  let text = String(value)
    .replace(/[\s  ]/g, '')
    .replace(/[^\d.,-]/g, '')
    // Отбрасываем разделители по краям: от «1 234,56 руб.» остаётся точка на конце.
    .replace(/^[.,-]+|[.,-]+$/g, '');
  if (!text) return null;

  const lastComma = text.lastIndexOf(',');
  const lastDot = text.lastIndexOf('.');

  if (lastComma !== -1 && lastDot !== -1) {
    // Тот разделитель, что правее, — десятичный; второй считаем разделителем тысяч.
    const decimalSep = lastComma > lastDot ? ',' : '.';
    const thousandSep = decimalSep === ',' ? '.' : ',';
    text = text.split(thousandSep).join('').replace(decimalSep, '.');
  } else if (lastComma !== -1) {
    // "1,50" — копейки; "1,500" при трёх знаках после запятой трактуем как тысячи.
    const decimals = text.length - lastComma - 1;
    text = decimals === 3 ? text.replace(/,/g, '') : text.replace(',', '.');
  }

  const num = Number(text);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

const IN_STOCK_WORDS = [
  'да', 'есть', 'вналичии', 'наличие', 'true', 'instock', '+', 'много', 'available',
  'tak', 'jest', 'dostępny', 'dostepny', 'dostępne', 'dużo', 'duzo',
];
const OUT_OF_STOCK_WORDS = [
  'нет', 'подзаказ', 'false', 'ожидается', '-', 'отсутствует', 'нетвналичии',
  'nie', 'brak', 'nazamówienie', 'nazamowienie', 'niedostępny', 'niedostepny', 'oczekiwany',
];

/** Остаток -> целое число. Слова «есть/нет» превращаются в 1/0. */
export function parseStock(value: CellValue): number {
  if (value === null || value === undefined || value === '') return 0;
  if (typeof value === 'number') return Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;

  const text = String(value).trim().toLowerCase().replace(/ё/g, 'е');
  const compact = text.replace(/[\s .]/g, '');

  if (OUT_OF_STOCK_WORDS.includes(compact)) return 0;
  if (IN_STOCK_WORDS.includes(compact)) return 1;

  const digits = /(\d[\d\s ]*)/.exec(text)?.[1];
  if (digits) {
    const num = Number(digits.replace(/[\s ]/g, ''));
    if (Number.isFinite(num)) return Math.max(0, Math.trunc(num));
  }
  // ">10", "много" и подобное — товар есть, точное количество неизвестно.
  return IN_STOCK_WORDS.some((w) => compact.includes(w)) ? 1 : 0;
}

export function parseInteger(value: CellValue, fallback: number | null = null): number | null {
  if (value === null || value === undefined || value === '') return fallback;
  const num = typeof value === 'number' ? value : Number(String(value).replace(/[^\d-]/g, ''));
  return Number.isFinite(num) ? Math.trunc(num) : fallback;
}

export function cellToText(value: CellValue, maxLength = 1000): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!text) return null;
  return text.length > maxLength ? text.slice(0, maxLength) : text;
}
