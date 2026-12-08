// Оболочка интерфейса: маршрутизация по hash, тема, вход, переключение разделов.

import { login, logout, onSessionChange, register, restore, session } from './api.js';
import { closeModal, empty, esc, formValues, openModal, toast, toastError } from './ui.js';
import { renderCatalog, renderProduct } from './views-catalog.js';
import {
  renderImportJob,
  renderImports,
  renderPricing,
  renderSupplier,
  renderSuppliers,
  renderUnmatched,
  setRouteRenderer,
} from './views-admin.js';

const view = document.getElementById('view');

// ================================ Тема ================================

const THEME_KEY = 'plon.theme';

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem(THEME_KEY, theme); } catch { /* ignore */ }
}

(function initTheme() {
  let saved = null;
  try { saved = localStorage.getItem(THEME_KEY); } catch { /* ignore */ }
  const preferred = window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  applyTheme(saved ?? preferred);
})();

document.getElementById('theme-toggle').addEventListener('click', () => {
  applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
});

// ================================ Вход ================================

// Консоль — для сотрудников площадки; рестораны, фермеры и водители работают в основном приложении.
const DEMO = [
  ['admin@plon.local', 'Admin12345!', 'администратор'],
  ['manager@plon.local', 'Manager12345!', 'менеджер'],
];

function authDialog(mode = 'login') {
  const isLogin = mode === 'login';
  openModal(isLogin ? 'Вход' : 'Регистрация', `
    <div class="tabs">
      <button type="button" class="${isLogin ? 'active' : ''}" data-mode="login">Вход</button>
      <button type="button" class="${isLogin ? '' : 'active'}" data-mode="register">Регистрация</button>
    </div>

    <form id="auth-form">
      ${isLogin ? '' : '<div class="field"><label>Имя</label><input name="fullName" placeholder="Как к вам обращаться"></div>'}
      <div class="field"><label>E-mail</label><input name="email" type="email" required autocomplete="username"></div>
      <div class="field"><label>Пароль</label>
        <input name="password" type="password" required minlength="${isLogin ? 1 : 10}"
               autocomplete="${isLogin ? 'current-password' : 'new-password'}">
        ${isLogin ? '' : '<span class="hint">Не короче 10 символов, буквы и цифры.</span>'}
      </div>
      <div class="row" style="margin-top:18px;justify-content:flex-end">
        <button type="button" class="btn btn-ghost" data-close-modal>Отмена</button>
        <button class="btn btn-primary" type="submit">${isLogin ? 'Войти' : 'Создать аккаунт'}</button>
      </div>
    </form>

    ${isLogin ? `
      <div style="margin-top:20px;border-top:1px solid var(--rule);padding-top:14px">
        <p class="page-sub" style="margin-bottom:8px">Демо-доступы — нажмите, чтобы подставить:</p>
        <div class="row">
          ${DEMO.map(([email, password, role]) =>
            `<button class="btn btn-sm" type="button" data-fill="${esc(email)}|${esc(password)}">${esc(role)}</button>`).join('')}
        </div>
      </div>` : ''}
  `, (body) => {
    body.querySelectorAll('[data-mode]').forEach((button) =>
      button.addEventListener('click', () => authDialog(button.dataset.mode)),
    );

    body.querySelectorAll('[data-fill]').forEach((button) =>
      button.addEventListener('click', () => {
        const [email, password] = button.dataset.fill.split('|');
        body.querySelector('[name="email"]').value = email;
        body.querySelector('[name="password"]').value = password;
      }),
    );

    body.querySelector('#auth-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      const submit = event.target.querySelector('[type="submit"]');
      submit.disabled = true;
      const values = formValues(event.target);
      try {
        const user = isLogin
          ? await login(values.email, values.password)
          : await register({ email: values.email, password: values.password, ...(values.fullName ? { fullName: values.fullName } : {}) });
        closeModal();
        toast(`Здравствуйте, ${user.fullName ?? user.email}`);
        renderRoute();
      } catch (err) {
        toastError(err);
        submit.disabled = false;
      }
    });
  });
}

// ============================== Шапка ==============================

const NAV = [
  ['#/', 'Каталог', () => true],
  ['#/suppliers', 'Поставщики', () => session.isStaff],
  ['#/imports', 'Прайс-листы', () => session.isStaff],
  ['#/pricing', 'Наценки', () => session.isStaff],
  ['#/unmatched', 'Без товара', () => session.isStaff],
];

const ROLE_LABEL = {
  admin: 'администратор',
  manager: 'менеджер',
  restaurant: 'ресторан',
  farmer: 'фермер',
  logistics: 'логистика',
};

function renderChrome() {
  const current = location.hash || '#/';
  const base = `#/${current.slice(2).split('?')[0].split('/')[0]}`;

  document.getElementById('mainnav').innerHTML = NAV.filter(([, , show]) => show())
    .map(([href, label]) => `<a href="${href}" class="${base === href ? 'active' : ''}">${label}</a>`)
    .join('');

  const slot = document.getElementById('user-slot');
  if (session.user) {
    slot.innerHTML = `
      <div class="user-chip">
        <span class="who">
          <b>${esc(session.user.fullName ?? session.user.email)}</b>
          <span>${esc(ROLE_LABEL[session.user.role] ?? session.user.role)}</span>
        </span>
        <button class="btn btn-sm" id="logout">Выйти</button>
      </div>`;
    slot.querySelector('#logout').addEventListener('click', async () => {
      await logout();
      toast('Вы вышли из системы');
      location.hash = '#/';
      renderRoute();
    });
  } else {
    slot.innerHTML = '<button class="btn btn-primary btn-sm" id="login">Войти</button>';
    slot.querySelector('#login').addEventListener('click', () => authDialog('login'));
  }
}

onSessionChange(renderChrome);

// ============================= Маршрутизация =============================

function parseHash() {
  const raw = (location.hash || '#/').slice(1);
  const [path, search = ''] = raw.split('?');
  const segments = path.split('/').filter(Boolean);
  return { segments, query: Object.fromEntries(new URLSearchParams(search)) };
}

function setQuery(next) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(next)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, value);
  }
  const search = params.toString();
  location.hash = `#/${search ? `?${search}` : ''}`;
}

const needStaff = () => {
  view.innerHTML = empty(
    session.user ? 'Недостаточно прав' : 'Нужен вход',
    session.user ? 'Раздел доступен менеджерам и администраторам.' : 'Войдите как менеджер или администратор.',
  );
  if (!session.user) {
    const button = document.createElement('button');
    button.className = 'btn btn-primary';
    button.textContent = 'Войти';
    button.style.marginTop = '14px';
    button.addEventListener('click', () => authDialog('login'));
    view.querySelector('.empty').append(button);
  }
};

async function renderRoute() {
  renderChrome();
  const { segments, query } = parseHash();
  const [first, second] = segments;

  try {
    if (!first) return await renderCatalog(view, query, setQuery);
    if (first === 'p' && second) return await renderProduct(view, decodeURIComponent(second));

    // Дальше — только для сотрудников.
    if (!session.isStaff) return needStaff();

    if (first === 'suppliers') return second ? await renderSupplier(view, second) : await renderSuppliers(view);
    if (first === 'imports') return second ? await renderImportJob(view, second) : await renderImports(view);
    if (first === 'pricing') return await renderPricing(view);
    if (first === 'unmatched') return await renderUnmatched(view);

    view.innerHTML = empty('Страница не найдена', 'Проверьте ссылку или вернитесь в каталог.');
  } catch (err) {
    toastError(err);
    view.innerHTML = empty('Что-то пошло не так', err.message);
  }
}

setRouteRenderer(renderRoute);
window.addEventListener('hashchange', renderRoute);

// ================================ Старт ================================

await restore();
renderChrome();
await renderRoute();
