import { describe, expect, it } from 'vitest';
import {
  detectMapping,
  normalizeCurrency,
  parsePriceToMinor,
  parseStock,
} from '../src/modules/imports/mapping.js';
import { parseCsvTable, detectDelimiter } from '../src/modules/imports/parsers/csv.js';
import { parseXlsxTable } from '../src/modules/imports/parsers/xlsx.js';
import { parseYmlTable } from '../src/modules/imports/parsers/yml.js';
import { buildXlsx } from './xlsx-fixture.js';

describe('Разбор цены', () => {
  it('понимает разные форматы записи', () => {
    expect(parsePriceToMinor('1 234,56')).toBe(123456);
    expect(parsePriceToMinor('1 234,56 руб.')).toBe(123456);
    expect(parsePriceToMinor('1.234,56')).toBe(123456);
    expect(parsePriceToMinor('1,234.56')).toBe(123456);
    expect(parsePriceToMinor('45,90')).toBe(4590);
    expect(parsePriceToMinor('1200')).toBe(120000);
    expect(parsePriceToMinor(5490)).toBe(549000);
    expect(parsePriceToMinor(45.9)).toBe(4590);
  });

  it('трактует три знака после запятой как разделитель тысяч', () => {
    expect(parsePriceToMinor('1,500')).toBe(150000);
  });

  it('возвращает null на мусоре', () => {
    expect(parsePriceToMinor('по запросу')).toBeNull();
    expect(parsePriceToMinor('')).toBeNull();
    expect(parsePriceToMinor(null)).toBeNull();
    expect(parsePriceToMinor(-5)).toBeNull();
  });
});

describe('Разбор остатка', () => {
  it('читает числа и словесные пометки', () => {
    expect(parseStock('12')).toBe(12);
    expect(parseStock('1 250')).toBe(1250);
    expect(parseStock(7)).toBe(7);
    expect(parseStock('в наличии')).toBe(1);
    expect(parseStock('да')).toBe(1);
    expect(parseStock('true')).toBe(1);
    expect(parseStock('нет')).toBe(0);
    expect(parseStock('под заказ')).toBe(0);
    expect(parseStock('')).toBe(0);
    expect(parseStock('>10')).toBe(10);
  });
});

describe('Валюта', () => {
  it('приводит обозначения к ISO-коду', () => {
    expect(normalizeCurrency('RUR')).toBe('RUB');
    expect(normalizeCurrency('руб.')).toBe('RUB');
    expect(normalizeCurrency('USD')).toBe('USD');
    expect(normalizeCurrency(null)).toBe('RUB');
    expect(normalizeCurrency('', 'EUR')).toBe('EUR');
  });
});

describe('Угадывание колонок', () => {
  it('распознаёт русские заголовки', () => {
    const mapping = detectMapping(['Артикул', 'Наименование', 'Бренд', 'Цена, руб', 'Остаток', 'Штрихкод']);
    expect(mapping).toMatchObject({
      supplierSku: 'Артикул',
      name: 'Наименование',
      brand: 'Бренд',
      price: 'Цена, руб',
      stock: 'Остаток',
      barcode: 'Штрихкод',
    });
  });

  it('предпочитает количество признаку «есть/нет»', () => {
    const mapping = detectMapping(['id', 'available', 'name', 'price', 'count']);
    expect(mapping.stock).toBe('count');
    expect(mapping.supplierSku).toBe('id');
  });

  it('не путает categoryId с названием категории', () => {
    const mapping = detectMapping(['id', 'name', 'price', 'categoryId', 'categoryName']);
    expect(mapping.category).toBe('categoryName');
  });

  it('не назначает одну колонку двум полям', () => {
    const mapping = detectMapping(['Код', 'Название', 'Цена']);
    const columns = Object.values(mapping);
    expect(new Set(columns).size).toBe(columns.length);
  });
});

describe('CSV', () => {
  const csv = 'Артикул;Наименование;Цена;Остаток\nA-1;Молоток;450,00;5\nA-2;Отвёртка;120,50;0\n';

  it('определяет разделитель', () => {
    expect(detectDelimiter('a;b;c')).toBe(';');
    expect(detectDelimiter('a,b,c')).toBe(',');
    expect(detectDelimiter('a\tb\tc')).toBe('\t');
  });

  it('читает заголовки и строки', () => {
    const table = parseCsvTable(Buffer.from(csv, 'utf8'));
    expect(table.headers).toEqual(['Артикул', 'Наименование', 'Цена', 'Остаток']);
    expect(table.rows).toHaveLength(2);
    expect(table.rows[0]).toMatchObject({ Артикул: 'A-1', Наименование: 'Молоток' });
  });

  it('переживает BOM и кодировку windows-1251', () => {
    const utf8WithBom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(csv, 'utf8')]);
    expect(parseCsvTable(utf8WithBom).headers[0]).toBe('Артикул');

    // Тот же текст в cp1251: строки должны прочитаться без «кракозябр».
    const cp1251 = Buffer.from(
      Array.from(csv).map((ch) => {
        const code = ch.charCodeAt(0);
        if (code < 128) return code;
        if (code >= 0x410 && code <= 0x44f) return code - 0x410 + 0xc0;
        if (code === 0x451) return 0xb8;
        if (code === 0x401) return 0xa8;
        return 0x3f;
      }),
    );
    const table = parseCsvTable(cp1251);
    expect(table.headers).toEqual(['Артикул', 'Наименование', 'Цена', 'Остаток']);
    expect(table.rows[0]?.['Наименование']).toBe('Молоток');
  });
});

describe('XLSX', () => {
  it('читает книгу, собранную из XML', () => {
    const buffer = buildXlsx([
      ['Артикул', 'Наименование', 'Цена', 'Остаток'],
      ['B-1', 'Ключ рожковый', 320.5, 12],
      ['B-2', 'Набор ключей', 1890, 3],
    ]);

    const table = parseXlsxTable(buffer);
    expect(table.sheetName).toBe('Прайс');
    expect(table.headers).toEqual(['Артикул', 'Наименование', 'Цена', 'Остаток']);
    expect(table.rows).toHaveLength(2);
    expect(table.rows[0]).toMatchObject({ Артикул: 'B-1', Цена: 320.5, Остаток: 12 });
  });

  it('пропускает пустые строки перед заголовком', () => {
    const buffer = buildXlsx([
      ['Прайс-лист от 01.09'],
      [],
      ['Артикул', 'Цена'],
      ['C-1', 100],
    ]);
    const table = parseXlsxTable(buffer);
    expect(table.headers).toEqual(['Артикул', 'Цена']);
    expect(table.rows).toHaveLength(1);
  });
});

describe('YML', () => {
  const yml = `<?xml version="1.0" encoding="UTF-8"?>
<yml_catalog>
  <shop>
    <categories>
      <category id="1">Инструмент</category>
      <category id="2" parentId="1">Ручной инструмент</category>
    </categories>
    <offers>
      <offer id="X-1" available="true">
        <name>Пассатижи</name><vendor>Stanley</vendor><price>540</price>
        <currencyId>RUR</currencyId><categoryId>2</categoryId><count>8</count>
        <barcode>4600000000001</barcode>
        <param name="Длина">180 мм</param>
      </offer>
      <offer id="X-2" available="false">
        <typePrefix>Ножовка</typePrefix><vendor>Bahco</vendor><model>NP-22</model>
        <price>1290</price><currencyId>RUR</currencyId><categoryId>1</categoryId><count>0</count>
      </offer>
    </offers>
  </shop>
</yml_catalog>`;

  it('разворачивает офферы в таблицу', () => {
    const table = parseYmlTable(Buffer.from(yml, 'utf8'));
    expect(table.rows).toHaveLength(2);
    expect(table.categories).toHaveLength(2);

    const first = table.rows[0]!;
    expect(first['id']).toBe('X-1');
    expect(first['name']).toBe('Пассатижи');
    expect(first['price']).toBe('540');
    expect(first['categoryName']).toBe('Ручной инструмент');
    expect(first['param:Длина']).toBe('180 мм');
  });

  it('собирает имя из typePrefix + vendor + model, если нет name', () => {
    const table = parseYmlTable(Buffer.from(yml, 'utf8'));
    expect(table.rows[1]?.['name']).toBe('Ножовка Bahco NP-22');
  });

  it('угадывает сопоставление колонок для YML', () => {
    const table = parseYmlTable(Buffer.from(yml, 'utf8'));
    const mapping = detectMapping(table.headers);
    expect(mapping).toMatchObject({
      supplierSku: 'id',
      name: 'name',
      price: 'price',
      currency: 'currencyId',
      stock: 'count',
      brand: 'vendor',
      category: 'categoryName',
    });
  });
});
