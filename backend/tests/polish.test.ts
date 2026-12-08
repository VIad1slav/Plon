import { describe, expect, it } from 'vitest';
import { isValidNip, normalizeNip } from '../src/lib/nip.js';
import { detectMapping, normalizeCurrency, parsePriceToMinor, parseStock } from '../src/modules/imports/mapping.js';

describe('NIP', () => {
  it('принимает номер с верной контрольной суммой в любой записи', () => {
    for (const nip of ['5251230007', '525-123-00-07', 'PL5251230007', 'PL 525 123 00 07']) {
      expect(isValidNip(nip), nip).toBe(true);
    }
    expect(normalizeNip('PL 525-123-00-07')).toBe('5251230007');
  });

  it('отклоняет неверную контрольную цифру, длину и буквы', () => {
    for (const nip of ['5251230008', '525123000', '52512300071', '52512300AB', '']) {
      expect(isValidNip(nip), nip).toBe(false);
    }
  });
});

describe('Польский прайс-лист', () => {
  it('узнаёт польские заголовки колонок', () => {
    const mapping = detectMapping(['Indeks', 'Nazwa towaru', 'Producent', 'Cena netto', 'Stan', 'EAN', 'Kategoria', 'J.m.']);
    expect(mapping).toMatchObject({
      supplierSku: 'Indeks',
      name: 'Nazwa towaru',
      brand: 'Producent',
      price: 'Cena netto',
      stock: 'Stan',
      barcode: 'EAN',
      category: 'Kategoria',
      unit: 'J.m.',
    });
  });

  it('понимает цены в злотых', () => {
    expect(parsePriceToMinor('7,90 zł')).toBe(790);
    expect(parsePriceToMinor('1 234,56 PLN')).toBe(123456);
    expect(parsePriceToMinor('na zapytanie')).toBeNull();
  });

  it('понимает польские пометки наличия', () => {
    expect(parseStock('dostępny')).toBe(1);
    expect(parseStock('tak')).toBe(1);
    expect(parseStock('brak')).toBe(0);
    expect(parseStock('na zamówienie')).toBe(0);
    expect(parseStock('niedostępny')).toBe(0);
  });

  it('приводит обозначения злотого к PLN', () => {
    for (const v of ['zł', 'ZŁ', 'zl', 'PLN', 'pln']) expect(normalizeCurrency(v), v).toBe('PLN');
  });
});
