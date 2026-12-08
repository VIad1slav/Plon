// Витрина: список товаров с фильтрами и карточка товара.

import { catalog, session } from './api.js';
import { dateTime, empty, esc, money, priceHtml, plural, skeleton, stockPill, toastError } from './ui.js';

const SORTS = [
  ['name', 'по названию'],
  ['price_asc', 'сначала дешёвые'],
  ['price_desc', 'сначала дорогие'],
  ['new', 'сначала новые'],
];

let cachedCategories = null;
let cachedBrands = null;

const categoryTreeHtml = (nodes, active) =>
  nodes
    .map(
      (node) => `
      <li>
        <button type="button" data-category="${esc(node.slug)}" class="${active === node.slug ? 'active' : ''}">
          <span>${esc(node.name)}</span><span class="count">${node.productCount}</span>
        </button>
        ${node.children.length ? `<ul class="cat-list child">${categoryTreeHtml(node.children, active)}</ul>` : ''}
      </li>`,
    )
    .join('');

function productCard(product) {
  const cost = session.isStaff && product.cost ? money(product.cost) : null;
  return `
    <a class="product-card" href="#/p/${encodeURIComponent(product.slug)}">
      <span class="pc-cat">${esc(product.category?.name ?? 'без категории')}</span>
      <h3 class="pc-name">${esc(product.name)}</h3>
      <span class="pc-brand">${esc(product.brand ?? '—')} · <span class="mono">${esc(product.sku)}</span></span>
      <span class="pc-foot">
        <span>
          ${priceHtml(product.price)}
          ${cost ? `<br><span class="cost-line">закупка ${esc(cost.text)} ${esc(cost.symbol)}</span>` : ''}
        </span>
        ${stockPill(product.stock, product.inStock)}
      </span>
    </a>`;
}

export async function renderCatalog(root, query, setQuery) {
  const page = Number(query.page ?? 1);
  const params = {
    page,
    limit: 24,
    sort: query.sort ?? 'name',
    ...(query.q ? { q: query.q } : {}),
    ...(query.category ? { category: query.category } : {}),
    ...(query.brand ? { brand: query.brand } : {}),
    ...(query.minPrice ? { minPrice: query.minPrice } : {}),
    ...(query.maxPrice ? { maxPrice: query.maxPrice } : {}),
    ...(query.inStock === '1' ? { inStock: 'true' } : {}),
  };

  root.innerHTML = `
    <div class="page-head">
      <div class="grow">
        <p class="eyebrow">Каталог</p>
        <h1 class="page-title">Товары и цены</h1>
        <p class="page-sub">Цена каждой позиции — лучшее предложение поставщиков плюс наценка.</p>
      </div>
    </div>
    <div class="catalog-layout">
      <aside class="sidebar" id="filters"></aside>
      <section id="results">${skeleton()}</section>
    </div>`;

  const filters = root.querySelector('#filters');
  const results = root.querySelector('#results');

  // ------------------------------- Фильтры -------------------------------

  if (!cachedCategories) {
    try {
      [cachedCategories, cachedBrands] = await Promise.all([catalog.categories(), catalog.brands()]);
    } catch (err) {
      toastError(err);
      cachedCategories = { items: [] };
      cachedBrands = { items: [] };
    }
  }

  const hasFilters = Boolean(query.q || query.category || query.brand || query.minPrice || query.maxPrice || query.inStock);

  filters.innerHTML = `
    <div class="panel">
      <div class="filter-group">
        <h3>Поиск</h3>
        <input type="search" id="f-q" placeholder="Название или артикул" value="${esc(query.q ?? '')}">
      </div>

      <div class="filter-group">
        <h3>Категории</h3>
        <ul class="cat-list">
          <li><button type="button" data-category="" class="${!query.category ? 'active' : ''}"><span>Все категории</span></button></li>
          ${categoryTreeHtml(cachedCategories.items, query.category)}
        </ul>
      </div>

      <div class="filter-group">
        <h3>Бренд</h3>
        <select id="f-brand">
          <option value="">Любой</option>
          ${cachedBrands.items
            .map(
              (b) => `<option value="${esc(b.brand)}" ${query.brand === b.brand ? 'selected' : ''}>${esc(b.brand)} (${b.count})</option>`,
            )
            .join('')}
        </select>
      </div>

      <div class="filter-group">
        <h3>Цена, zł</h3>
        <div class="row-tight">
          <input type="number" id="f-min" min="0" placeholder="от" value="${esc(query.minPrice ?? '')}">
          <input type="number" id="f-max" min="0" placeholder="до" value="${esc(query.maxPrice ?? '')}">
        </div>
      </div>

      <div class="filter-group">
        <label class="check"><input type="checkbox" id="f-stock" ${query.inStock === '1' ? 'checked' : ''}> только в наличии</label>
      </div>

      ${hasFilters ? '<div class="filter-group"><button class="btn btn-ghost btn-sm" id="f-reset">Сбросить фильтры</button></div>' : ''}
    </div>`;

  const update = (patch) => setQuery({ ...query, page: undefined, ...patch });

  let debounce;
  filters.querySelector('#f-q').addEventListener('input', (event) => {
    clearTimeout(debounce);
    const value = event.target.value.trim();
    debounce = setTimeout(() => update({ q: value || undefined }), 320);
  });
  filters.querySelectorAll('[data-category]').forEach((button) =>
    button.addEventListener('click', () => update({ category: button.dataset.category || undefined })),
  );
  filters.querySelector('#f-brand').addEventListener('change', (event) => update({ brand: event.target.value || undefined }));
  filters.querySelector('#f-min').addEventListener('change', (event) => update({ minPrice: event.target.value || undefined }));
  filters.querySelector('#f-max').addEventListener('change', (event) => update({ maxPrice: event.target.value || undefined }));
  filters.querySelector('#f-stock').addEventListener('change', (event) => update({ inStock: event.target.checked ? '1' : undefined }));
  filters.querySelector('#f-reset')?.addEventListener('click', () => setQuery({ sort: query.sort }));

  // ------------------------------- Товары -------------------------------

  let data;
  try {
    data = await catalog.products(params);
  } catch (err) {
    toastError(err);
    results.innerHTML = empty('Не удалось загрузить каталог', err.message);
    return;
  }

  const { items, meta } = data;
  results.innerHTML = `
    <div class="toolbar">
      <span class="result-count">${meta.total} ${plural(meta.total, 'товар', 'товара', 'товаров')}</span>
      <span class="grow"></span>
      <label class="row-tight" style="font-size:13.5px;color:var(--ink-3)">
        Сортировка
        <select id="f-sort" style="width:auto">
          ${SORTS.map(([value, label]) => `<option value="${value}" ${params.sort === value ? 'selected' : ''}>${label}</option>`).join('')}
        </select>
      </label>
    </div>
    ${
      items.length === 0
        ? empty('Ничего не найдено', 'Попробуйте изменить фильтры или сбросить их.')
        : `<div class="product-grid">${items.map(productCard).join('')}</div>`
    }
    ${
      meta.pages > 1
        ? `<div class="pager">
             <button class="btn btn-sm" data-page="${meta.page - 1}" ${meta.page <= 1 ? 'disabled' : ''}>Назад</button>
             <span class="page-of">${meta.page} / ${meta.pages}</span>
             <button class="btn btn-sm" data-page="${meta.page + 1}" ${meta.page >= meta.pages ? 'disabled' : ''}>Вперёд</button>
           </div>`
        : ''
    }`;

  results.querySelector('#f-sort').addEventListener('change', (event) => update({ sort: event.target.value }));
  results.querySelectorAll('[data-page]').forEach((button) =>
    button.addEventListener('click', () => {
      setQuery({ ...query, page: button.dataset.page });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }),
  );
}

// ------------------------------ Карточка товара ------------------------------

export async function renderProduct(root, slug) {
  root.innerHTML = `<div class="panel empty">Загружаем товар…</div>`;

  let data;
  try {
    data = await catalog.product(slug);
  } catch (err) {
    root.innerHTML = empty('Товар не найден', err.message);
    return;
  }

  const { product, offers } = data;
  const cost = product.cost ? money(product.cost) : null;
  const attributes = Object.entries(product.attributes ?? {});

  root.innerHTML = `
    <div class="breadcrumb">
      <a href="#/">Каталог</a>
      ${product.category ? `<span>/</span><a href="#/?category=${encodeURIComponent(product.category.slug)}">${esc(product.category.name)}</a>` : ''}
      <span>/</span><span class="muted">${esc(product.name)}</span>
    </div>

    <div class="detail-layout">
      <div>
        <div class="page-head" style="margin-bottom:14px">
          <div class="grow">
            <h1 class="page-title">${esc(product.name)}</h1>
            <p class="page-sub">
              ${esc(product.brand ?? 'без бренда')} · артикул <span class="mono">${esc(product.sku)}</span>
              ${product.barcode ? ` · штрихкод <span class="mono">${esc(product.barcode)}</span>` : ''}
            </p>
          </div>
        </div>

        ${product.description ? `<div class="panel panel-pad" style="margin-bottom:16px">${esc(product.description)}</div>` : ''}

        ${
          attributes.length
            ? `<div class="panel panel-pad" style="margin-bottom:16px">
                 <h2 class="section-title">Характеристики</h2>
                 <dl class="kv" style="grid-template-columns:auto 1fr">
                   ${attributes.map(([k, v]) => `<dt>${esc(k)}</dt><dd style="text-align:left">${esc(v)}</dd>`).join('')}
                 </dl>
               </div>`
            : ''
        }

        ${offers ? offersPanel(offers) : staffHint()}
        <div id="history"></div>
      </div>

      <aside>
        <div class="panel price-box">
          <span class="big">${money(product.price)?.text ?? '—'}${product.price ? `<span class="cur" style="font-size:18px;color:var(--ink-3)"> ${esc(money(product.price).symbol)}</span>` : ''}</span>
          <div>${stockPill(product.stock, product.inStock)}</div>
          <dl class="kv" style="border-top:1px solid var(--rule);padding-top:11px">
            <dt>Единица</dt><dd>${esc(product.unit)}</dd>
            ${cost ? `<dt>Закупка</dt><dd style="color:var(--ochre)">${esc(cost.text)} ${esc(cost.symbol)}</dd>` : ''}
            ${product.markupPercent !== null && product.markupPercent !== undefined ? `<dt>Наценка</dt><dd>${product.markupPercent}%</dd>` : ''}
          </dl>
          ${
            product.price
              ? '<p class="page-sub" style="margin:0;font-size:12.5px">Цена пересчитывается автоматически при каждом импорте прайса.</p>'
              : '<p class="page-sub" style="margin:0;font-size:12.5px">Ни один поставщик сейчас не предлагает эту позицию.</p>'
          }
        </div>
      </aside>
    </div>`;

  if (session.isStaff) loadHistory(root.querySelector('#history'), product.id);
}

const staffHint = () => `
  <div class="callout">
    Предложения поставщиков и закупочные цены видны только сотрудникам — войдите как
    <code>manager@plon.local</code> или <code>admin@plon.local</code>.
  </div>`;

function offersPanel(offers) {
  if (offers.length === 0) return empty('Нет предложений поставщиков');
  const best = offers.find((o) => o.isActive && o.stock > 0) ?? offers[0];

  return `
    <div class="panel" style="margin-bottom:16px">
      <div class="panel-pad" style="padding-bottom:0">
        <h2 class="section-title">Предложения поставщиков</h2>
      </div>
      <div class="table-wrap">
        <table class="data">
          <thead>
            <tr><th>Поставщик</th><th>Артикул</th><th class="num">Закупка</th><th class="num">Остаток</th><th>Статус</th></tr>
          </thead>
          <tbody>
            ${offers
              .map((offer) => {
                const m = money(offer.cost);
                const isBest = offer.id === best.id && offer.isActive;
                return `
                  <tr>
                    <td class="strong">${esc(offer.supplier.name)} <span class="muted mono">${esc(offer.supplier.code)}</span>
                        ${isBest ? '<span class="pill pill-accent" style="margin-left:6px">выбран</span>' : ''}</td>
                    <td class="mono">${esc(offer.supplierSku)}</td>
                    <td class="num">${esc(m.text)} ${esc(m.symbol)}</td>
                    <td class="num">${offer.stock}</td>
                    <td>${offer.isActive ? '<span class="pill pill-good">активно</span>' : '<span class="pill">снято</span>'}</td>
                  </tr>`;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    </div>`;
}

async function loadHistory(container, productId) {
  try {
    const { items } = await catalog.priceHistory(productId);
    if (!items.length) return;

    const values = items.map((i) => i.cost.minor).reverse();
    const max = Math.max(...values);
    const min = Math.min(...values);
    const span = Math.max(1, max - min);

    container.innerHTML = `
      <div class="panel">
        <div class="panel-pad" style="padding-bottom:12px">
          <h2 class="section-title" style="margin-bottom:10px">История закупочных цен</h2>
          <div class="spark">
            ${values
              .map((v, i) => `<i style="height:${30 + ((v - min) / span) * 70}%" class="${i === values.length - 1 ? 'last' : ''}"></i>`)
              .join('')}
          </div>
        </div>
        <div class="table-wrap">
          <table class="data">
            <thead><tr><th>Когда</th><th>Поставщик</th><th class="num">Цена</th><th class="num">Остаток</th></tr></thead>
            <tbody>
              ${items
                .map((row) => {
                  const m = money(row.cost);
                  return `<tr>
                    <td class="mono muted">${esc(dateTime(row.recordedAt))}</td>
                    <td class="mono">${esc(row.supplierCode)}</td>
                    <td class="num">${esc(m.text)} ${esc(m.symbol)}</td>
                    <td class="num">${row.stock}</td>
                  </tr>`;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      </div>`;
  } catch {
    // История — вспомогательный блок: молча пропускаем, если нет прав.
  }
}
