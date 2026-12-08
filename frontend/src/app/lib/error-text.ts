import { ApiError } from './api';

/**
 * Сервер отвечает по-русски, а интерфейс работает на четырёх языках:
 * узнаваемые ошибки переводим в ключи словаря, остальные показываем как есть.
 */
export function errorText(err: unknown, t: (key: string) => string, context: 'login' | 'signup' | 'default' = 'default'): string {
  if (!(err instanceof ApiError)) return t('requestFailed');

  if (err.status === 0) return t('networkError');
  if (context === 'login' && err.status === 401) return t('invalidCredentials');
  if (err.status === 409 && context === 'signup') return t('emailTaken');
  if (err.status === 400 && /NIP/i.test(err.message)) return t('invalidNip');
  if (err.status === 400 && err.details?.some((d) => d.field === 'password')) return t('weakPassword');
  if (err.status === 400 && /пароль/i.test(err.message)) return t('weakPassword');

  return err.message || t('requestFailed');
}
