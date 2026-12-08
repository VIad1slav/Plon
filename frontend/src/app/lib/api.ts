// Клиент API Plon: токены, автоматическое обновление сессии и типизированные запросы.
// Все адреса относительные (/api/v1): в разработке Vite проксирует их на бэкенд,
// в собранном виде приложение отдаёт сам бэкенд.

const BASE = '/api/v1';
const SESSION_KEY = 'plon.session';

export type ApiRole = 'restaurant' | 'farmer' | 'logistics' | 'manager' | 'admin';
export type Lang = 'PL' | 'UA' | 'RU' | 'EN';
export type I18nName = Partial<Record<Lang, string>>;

export interface Money {
  minor: number;
  amount: number;
  currency: string;
}

export interface ApiUser {
  id: string;
  email: string;
  fullName: string | null;
  phone: string | null;
  companyName: string | null;
  nip: string | null;
  profile: Record<string, unknown>;
  role: ApiRole;
  emailVerified: boolean;
  createdAt: string;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export interface ApiCategory {
  id: string;
  parentId: string | null;
  slug: string;
  name: string;
  nameI18n: I18nName;
  icon: string | null;
  productCount: number;
  children: ApiCategory[];
}

export interface ApiProduct {
  id: string;
  sku: string;
  slug: string;
  name: string;
  nameI18n: I18nName;
  emoji: string | null;
  brand: string | null;
  unit: string;
  tags: string[];
  category: { id: string; slug: string; name: string; nameI18n: I18nName } | null;
  supplier: { id: string; name: string; isLocal: boolean; city: string | null } | null;
  price: Money | null;
  stock: number;
  inStock: boolean;
  minOrder: number;
}

export interface ApiProductDetail extends ApiProduct {
  description: string | null;
  barcode: string | null;
  offersCount: number;
}

export interface PriceTrend {
  days: number;
  points: { at: string; price: Money }[];
  current: Money | null;
}

export interface FarmerItem {
  offerId: string;
  productId: string;
  slug: string;
  sku: string;
  name: string;
  nameI18n: I18nName;
  emoji: string | null;
  description: string | null;
  unit: string;
  category: { slug: string; name: string; nameI18n: I18nName } | null;
  price: Money;
  stock: number;
  minOrder: number;
  maxOrder: number | null;
  isAvailable: boolean;
  retailPrice: Money | null;
  isBestOffer: boolean;
  canEditProduct: boolean;
  updatedAt: string;
}

export interface FarmerItemInput {
  productId?: string;
  name: string;
  nameI18n?: I18nName;
  emoji?: string;
  categorySlug?: string;
  description?: string;
  unit: string;
  price: number;
  stock: number;
  minOrder?: number;
  maxOrder?: number | null;
  isAvailable?: boolean;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: { field: string; message: string }[],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

// ------------------------------- Сессия -------------------------------

interface StoredSession {
  tokens: TokenPair;
  user: ApiUser;
}

let session: StoredSession | null = readSession();
const listeners = new Set<(user: ApiUser | null) => void>();

function readSession(): StoredSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as StoredSession) : null;
  } catch {
    return null;
  }
}

function writeSession(next: StoredSession | null) {
  session = next;
  try {
    if (next) localStorage.setItem(SESSION_KEY, JSON.stringify(next));
    else localStorage.removeItem(SESSION_KEY);
  } catch {
    // Приватный режим браузера: живём без запоминания сессии.
  }
  listeners.forEach((fn) => fn(next?.user ?? null));
}

export const getStoredUser = () => session?.user ?? null;

/** Подписка на смену пользователя (вход, выход, истёкшая сессия). */
export function onSessionChange(fn: (user: ApiUser | null) => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// ------------------------------- Запросы -------------------------------

let refreshing: Promise<boolean> | null = null;

async function refreshTokens(): Promise<boolean> {
  if (!session) return false;
  // Несколько запросов одновременно получили 401 — обновляем пару один раз.
  refreshing ??= (async () => {
    try {
      const res = await fetch(`${BASE}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: session!.tokens.refreshToken }),
      });
      if (!res.ok) throw new Error('refresh failed');
      const tokens = (await res.json()) as TokenPair;
      writeSession({ tokens, user: session!.user });
      return true;
    } catch {
      writeSession(null);
      return false;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  { auth = true, retry = true }: { auth?: boolean; retry?: boolean } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (auth && session) headers.Authorization = `Bearer ${session.tokens.accessToken}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  let res: Response;
  try {
    res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, 'network', 'Нет связи с сервером');
  }

  // Access-токен живёт 15 минут: обновляем пару и повторяем запрос один раз.
  if (res.status === 401 && auth && retry && session) {
    if (await refreshTokens()) return request<T>(method, path, body, { auth, retry: false });
  }

  const text = await res.text();
  const payload = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const err = payload?.error ?? {};
    throw new ApiError(res.status, err.code ?? 'error', err.message ?? `Ошибка ${res.status}`, err.details);
  }
  return payload as T;
}

const query = (params: Record<string, string | number | boolean | string[] | undefined>) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === '' || (Array.isArray(value) && value.length === 0)) continue;
    search.set(key, Array.isArray(value) ? value.join(',') : String(value));
  }
  const s = search.toString();
  return s ? `?${s}` : '';
};

// ---------------------------- Аутентификация ----------------------------

export interface SignupPayload {
  email: string;
  password: string;
  companyName?: string;
  nip?: string;
  phone?: string;
  fullName?: string;
  role: 'restaurant' | 'farmer' | 'logistics';
  profile?: Record<string, string | number | boolean | string[]>;
}

export const authApi = {
  async login(email: string, password: string) {
    const data = await request<{ user: ApiUser; tokens: TokenPair }>('POST', '/auth/login', { email, password }, { auth: false });
    writeSession({ tokens: data.tokens, user: data.user });
    return data.user;
  },

  async signup(payload: SignupPayload) {
    await request('POST', '/auth/register', payload, { auth: false });
    return authApi.login(payload.email, payload.password);
  },

  async logout() {
    const refreshToken = session?.tokens.refreshToken;
    writeSession(null);
    if (refreshToken) {
      await request('POST', '/auth/logout', { refreshToken }, { auth: false }).catch(() => undefined);
    }
  },

  /** Проверяет сохранённую сессию и подтягивает свежий профиль. */
  async restore() {
    if (!session) return null;
    try {
      const { user } = await request<{ user: ApiUser }>('GET', '/auth/me');
      writeSession({ tokens: session!.tokens, user });
      return user;
    } catch (err) {
      // Нет связи — не выкидываем пользователя, работаем с сохранённой сессией.
      if (err instanceof ApiError && err.status === 0) return session?.user ?? null;
      writeSession(null);
      return null;
    }
  },

  /** Обновить профиль; сохранённая сессия получает свежие данные пользователя. */
  async updateProfile(patch: {
    fullName?: string;
    phone?: string;
    companyName?: string;
    profile?: Record<string, string | number | boolean | string[]>;
  }) {
    const { user } = await request<{ user: ApiUser }>('PATCH', '/auth/me', patch);
    if (session) writeSession({ tokens: session.tokens, user });
    return user;
  },

  requestPasswordReset: (email: string) =>
    request<{ message: string }>('POST', '/auth/request-password-reset', { email }, { auth: false }),
};

// -------------------------------- Каталог --------------------------------

export interface ProductQuery {
  q?: string;
  categories?: string[];
  tags?: string[];
  sort?: 'name' | 'price_asc' | 'price_desc' | 'new';
  page?: number;
  limit?: number;
}

export const catalogApi = {
  categories: () => request<{ items: ApiCategory[] }>('GET', '/catalog/categories'),
  products: (params: ProductQuery) =>
    request<{ items: ApiProduct[]; meta: { total: number; page: number; pages: number } }>(
      'GET',
      `/catalog/products${query({ ...params, hasPrice: true, limit: params.limit ?? 100 })}`,
    ),
  product: (idOrSlug: string) => request<{ product: ApiProductDetail }>('GET', `/catalog/products/${encodeURIComponent(idOrSlug)}`),
  priceTrend: (id: string, days = 30) => request<PriceTrend>('GET', `/catalog/products/${id}/price-trend${query({ days })}`),
};

// -------------------------------- Фермер --------------------------------

export const farmerApi = {
  list: () =>
    request<{ supplier: { id: string; name: string; currency: string }; items: FarmerItem[] }>('GET', '/farmer/products'),
  create: (input: FarmerItemInput) => request<{ item: FarmerItem }>('POST', '/farmer/products', input),
  update: (offerId: string, patch: Partial<FarmerItemInput>) =>
    request<{ item: FarmerItem }>('PATCH', `/farmer/products/${offerId}`, patch),
  remove: (offerId: string) => request<void>('DELETE', `/farmer/products/${offerId}`),
};

/** Название на языке интерфейса с запасными вариантами. */
export function localName(name: string, i18n: I18nName | undefined, lang: Lang): string {
  return i18n?.[lang] || i18n?.PL || i18n?.EN || name;
}

// ------------------------------- Помощник -------------------------------

export interface AssistantReply {
  intent: string;
  text: string;
  products: ApiProduct[];
  suggestions: string[];
}

export const assistantApi = {
  ask: (text: string, language: Lang) => request<AssistantReply>('POST', '/assistant/message', { text, language }),
};
