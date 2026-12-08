// Мелкие помощники представления: экранирование, деньги, тосты, модалка.

export const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (ch) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
  );

const SYMBOL = { PLN: 'zł', RUB: '₽', USD: '$', EUR: '€', KZT: '₸', BYN: 'Br', UAH: '₴', CNY: '¥' };

/** 631400 грошей -> «6 314 zł» (дробную часть показываем только когда она есть). */
export function money(value) {
  if (!value) return null;
  const amount = value.minor / 100;
  const text = amount.toLocaleString('ru-RU', {
    minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return { text, symbol: SYMBOL[value.currency] ?? value.currency, amount };
}

export function priceHtml(value, extraClass = '') {
  const m = money(value);
  if (!m) return `<span class="price none ${extraClass}">нет предложений</span>`;
  return `<span class="price ${extraClass}">${esc(m.text)}<span class="cur">${esc(m.symbol)}</span></span>`;
}

export const plural = (n, one, few, many) => {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return few;
  return many;
};

export const stockPill = (stock, inStock) =>
  inStock
    ? `<span class="pill pill-good"><i class="dot"></i>${stock} ${plural(stock, 'шт', 'шт', 'шт')}</span>`
    : '<span class="pill pill-bad"><i class="dot"></i>нет в наличии</span>';

export const dateTime = (iso) =>
  iso ? new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';

// --------------------------------- Тосты ---------------------------------

let toastTimer = null;
export function toast(message, kind = 'ok') {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.className = `toast show${kind === 'bad' ? ' bad' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = 'toast'; }, 3800);
}

export const toastError = (err) => toast(err?.message ?? 'Не удалось выполнить запрос', 'bad');

// -------------------------------- Модалка --------------------------------

const backdrop = () => document.getElementById('modal');

export function openModal(title, bodyHtml, onMount) {
  const root = backdrop();
  document.getElementById('modal-title').textContent = title;
  const body = document.getElementById('modal-body');
  body.innerHTML = bodyHtml;
  root.hidden = false;
  onMount?.(body);
  body.querySelector('input, select, textarea, button')?.focus();
}

export function closeModal() {
  backdrop().hidden = true;
  document.getElementById('modal-body').innerHTML = '';
}

document.addEventListener('click', (event) => {
  if (event.target.closest('[data-close-modal]') || event.target === backdrop()) closeModal();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !backdrop().hidden) closeModal();
});

// -------------------------------- Состояния --------------------------------

export const skeleton = (count = 8) =>
  `<div class="skeleton">${'<div></div>'.repeat(count)}</div>`;

export const empty = (title, hint = '') =>
  `<div class="panel empty"><b>${esc(title)}</b>${hint ? esc(hint) : ''}</div>`;

/** Собирает значения формы в объект, отбрасывая пустые строки. */
export function formValues(form) {
  const out = {};
  for (const [key, value] of new FormData(form).entries()) {
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed !== '') out[key] = trimmed;
    } else {
      out[key] = value;
    }
  }
  for (const input of form.querySelectorAll('input[type="checkbox"]')) {
    out[input.name] = input.checked;
  }
  return out;
}
