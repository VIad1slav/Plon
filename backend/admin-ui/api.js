// Клиент API: хранение токенов, автоматическое обновление и типовые запросы.

const BASE = '/api/v1';
const STORE_KEY = 'plon.session';

export const session = {
  user: null,
  tokens: null,

  load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        this.tokens = saved.tokens ?? null;
        this.user = saved.user ?? null;
      }
    } catch {
      // Недоступное или испорченное хранилище — просто считаем, что гость.
    }
  },

  save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ tokens: this.tokens, user: this.user }));
    } catch {
      /* приватный режим — живём без запоминания сессии */
    }
  },

  clear() {
    this.tokens = null;
    this.user = null;
    try { localStorage.removeItem(STORE_KEY); } catch { /* ignore */ }
  },

  get isStaff() {
    return this.user?.role === 'manager' || this.user?.role === 'admin';
  },
  get isAdmin() {
    return this.user?.role === 'admin';
  },
};

export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const listeners = new Set();
export const onSessionChange = (fn) => listeners.add(fn);
const emit = () => listeners.forEach((fn) => fn());

async function parse(res) {
  const text = await res.text();
  if (!text) return null;
  try { return JSON.parse(text); } catch { return text; }
}

async function raw(method, path, { body, form, auth = true, retry = true } = {}) {
  const headers = {};
  if (auth && session.tokens?.accessToken) headers.Authorization = `Bearer ${session.tokens.accessToken}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(BASE + path, {
    method,
    headers,
    body: form ?? (body !== undefined ? JSON.stringify(body) : undefined),
  });

  if (res.status === 401 && retry && session.tokens?.refreshToken) {
    // Access-токен живёт 15 минут: пробуем обновить пару и повторить запрос один раз.
    const refreshed = await refresh();
    if (refreshed) return raw(method, path, { body, form, auth, retry: false });
  }

  const payload = await parse(res);
  if (!res.ok) {
    const err = payload?.error ?? {};
    throw new ApiError(res.status, err.code ?? 'error', err.message ?? `Ошибка ${res.status}`, err.details);
  }
  return payload;
}

async function refresh() {
  try {
    const res = await fetch(`${BASE}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: session.tokens.refreshToken }),
    });
    if (!res.ok) throw new Error('refresh failed');
    session.tokens = await res.json();
    session.save();
    return true;
  } catch {
    session.clear();
    emit();
    return false;
  }
}

export const api = {
  get: (path, opts) => raw('GET', path, opts),
  post: (path, body, opts) => raw('POST', path, { body, ...opts }),
  patch: (path, body, opts) => raw('PATCH', path, { body, ...opts }),
  del: (path, opts) => raw('DELETE', path, opts),
  upload: (path, form) => raw('POST', path, { form }),
};

// ------------------------------- Аутентификация -------------------------------

export async function login(email, password) {
  const data = await raw('POST', '/auth/login', { body: { email, password }, auth: false });
  session.tokens = data.tokens;
  session.user = data.user;
  session.save();
  emit();
  return data.user;
}

export async function register(input) {
  await raw('POST', '/auth/register', { body: input, auth: false });
  return login(input.email, input.password);
}

export async function logout() {
  const token = session.tokens?.refreshToken;
  session.clear();
  emit();
  if (token) {
    try { await raw('POST', '/auth/logout', { body: { refreshToken: token }, auth: false }); } catch { /* уже неважно */ }
  }
}

/** Проверяем сохранённую сессию при загрузке страницы. */
export async function restore() {
  session.load();
  if (!session.tokens) return null;
  try {
    const { user } = await api.get('/auth/me');
    session.user = user;
    session.save();
    emit();
    return user;
  } catch {
    session.clear();
    emit();
    return null;
  }
}

// ---------------------------------- Каталог ----------------------------------

export const catalog = {
  categories: () => api.get('/catalog/categories'),
  brands: () => api.get('/catalog/brands'),
  products: (params) => api.get(`/catalog/products?${new URLSearchParams(params)}`),
  product: (slug) => api.get(`/catalog/products/${encodeURIComponent(slug)}`),
  priceHistory: (id) => api.get(`/catalog/products/${id}/price-history`),
};

// --------------------------------- Админка ---------------------------------

export const admin = {
  suppliers: (params = { limit: 50 }) => api.get(`/admin/suppliers?${new URLSearchParams(params)}`),
  supplier: (id) => api.get(`/admin/suppliers/${id}`),
  createSupplier: (body) => api.post('/admin/suppliers', body),
  updateSupplier: (id, body) => api.patch(`/admin/suppliers/${id}`, body),
  deleteSupplier: (id) => api.del(`/admin/suppliers/${id}`),

  pricingRules: () => api.get('/admin/pricing-rules'),
  createPricingRule: (body) => api.post('/admin/pricing-rules', body),
  deletePricingRule: (id) => api.del(`/admin/pricing-rules/${id}`),

  imports: (params = { limit: 30 }) => api.get(`/admin/imports?${new URLSearchParams(params)}`),
  importJob: (id) => api.get(`/admin/imports/${id}`),
  importPreview: (id, limit = 8) => api.get(`/admin/imports/${id}/preview?limit=${limit}`),
  importFields: () => api.get('/admin/imports/fields'),
  saveMapping: (id, body) => api.patch(`/admin/imports/${id}/mapping`, body),
  runImport: (id) => api.post(`/admin/imports/${id}/run`),
  uploadPriceList: (supplierId, file, options) => {
    const form = new FormData();
    form.append('file', file, file.name);
    if (options) form.append('options', JSON.stringify(options));
    return api.upload(`/admin/suppliers/${supplierId}/price-lists`, form);
  },

  unmatched: () => api.get('/admin/offers/unmatched'),
  linkOffer: (id, productId) => api.patch(`/admin/offers/${id}/link`, { productId }),
};
