import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCb) as (
  password: string | Buffer,
  salt: string | Buffer,
  keylen: number,
  options: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>;

// scrypt из стандартной библиотеки Node: без нативных сборок и внешних зависимостей.
// N=32768, r=8 → ~32 МБ памяти и ~100 мс на хэш: дорого для перебора, приемлемо для входа.
const PARAMS = { N: 32768, r: 8, p: 1, maxmem: 96 * 1024 * 1024 } as const;
const KEY_LEN = 64;
const SALT_LEN = 16;

/** Формат: scrypt$N$r$p$<salt base64>$<hash base64> */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_LEN);
  const hash = await scrypt(password.normalize('NFKC'), salt, KEY_LEN, PARAMS);
  return ['scrypt', PARAMS.N, PARAMS.r, PARAMS.p, salt.toString('base64'), hash.toString('base64')].join('$');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;

  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const salt = Buffer.from(parts[4] ?? '', 'base64');
  const expected = Buffer.from(parts[5] ?? '', 'base64');
  if (!Number.isInteger(N) || !Number.isInteger(r) || !Number.isInteger(p) || expected.length === 0) return false;

  const actual = await scrypt(password.normalize('NFKC'), salt, expected.length, {
    N,
    r,
    p,
    maxmem: Math.max(PARAMS.maxmem, 128 * N * r * 2),
  });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** Требования к паролю проверяются и здесь, и схемой запроса — на случай вызова из seed/CLI. */
export function assertPasswordStrength(password: string): string | null {
  if (password.length < 10) return 'Пароль должен быть не короче 10 символов';
  if (password.length > 200) return 'Пароль слишком длинный';
  if (!/[a-zA-Zа-яА-Я]/.test(password)) return 'Пароль должен содержать буквы';
  if (!/[0-9]/.test(password)) return 'Пароль должен содержать цифры';
  return null;
}
