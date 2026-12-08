/**
 * NIP — польский идентификатор налогоплательщика: 10 цифр, последняя — контрольная.
 * Контрольная цифра = сумма первых девяти цифр с весами 6,5,7,2,3,4,5,6,7 по модулю 11;
 * остаток 10 невозможен — такой номер недействителен.
 */
const WEIGHTS = [6, 5, 7, 2, 3, 4, 5, 6, 7];

/** Убирает пробелы, дефисы и префикс страны: «PL 123-456-32-18» -> «1234563218». */
export function normalizeNip(raw: string): string {
  return raw.replace(/^PL/i, '').replace(/[\s-]/g, '');
}

export function isValidNip(raw: string): boolean {
  const nip = normalizeNip(raw);
  if (!/^\d{10}$/.test(nip)) return false;

  const digits = [...nip].map(Number);
  const sum = WEIGHTS.reduce((acc, weight, i) => acc + weight * digits[i]!, 0);
  const control = sum % 11;
  return control !== 10 && control === digits[9];
}
