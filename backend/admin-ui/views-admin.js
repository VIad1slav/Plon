// Админка: поставщики, загрузка прайсов с разметкой колонок, правила наценки.

import { admin, catalog, session } from './api.js';
import { closeModal, dateTime, empty, esc, formValues, money, openModal, toast, toastError } from './ui.js';

const FIELD_LABELS = {
  supplierSku: ['Артикул поставщика', true],
  price: ['Цена', true],
  name: ['Наименование', false],
  stock: ['Остаток', false],
  brand: ['Бренд', false],
  barcode: ['Штрихкод', false],
  category: ['Категория', false],
  currency: ['Валюта', false],
  unit: ['Единица измерения', false],
  minOrder: ['Минимальная партия', false],
  leadTimeDays: ['Срок поставки, дней', false],
  description: ['Описание', false],
  image: ['Изображение', false],
};

const STATUS = {
  pending: ['ожидает запуска', 'pill'],
  running: ['выполняется', 'pill pill-warn'],
  done: ['выполнен', 'pill pill-good'],
  failed: ['ошибка', 'pill pill-bad'],
};

const statusPill = (status) => {
  const [label, cls] = STATUS[status] ?? [status, 'pill'];
  return `<span class="${cls}">${esc(label)}</span>`;
};

const pageHead = (eyebrow, title, sub, actions = '') => `
  <div class="page-head">
    <div class="grow">
      <p class="eyebrow">${esc(eyebrow)}</p>
      <h1 class="page-title">${esc(title)}</h1>
      <p class="page-sub">${esc(sub)}</p>
    </div>
    <div class="row">${actions}</div>
  </div>`;

// ============================== Поставщики ==============================

export async function renderSuppliers(root) {
  root.innerHTML = pageHead('Снабжение', 'Поставщики', 'Приоритет, наценка и правила загрузки прайсов.',
    session.isAdmin ? '<button class="btn btn-primary" id="add">Добавить поставщика</button>' : '') +
    '<div class="panel empty">Загружаем…</div>';

  root.querySelector('#add')?.addEventListener('click', supplierForm);

  try {
    const { items } = await admin.suppliers();
    const table = items.length === 0
      ? empty('Поставщиков пока нет', 'Добавьте первого, чтобы загрузить его прайс-лист.')
      : `<div class="panel"><div class="table-wrap"><table class="data">
          <thead><tr>
            <th>Код</th><th>Название</th><th class="num">Приоритет</th><th class="num">Наценка</th>
            <th>Валюта</th><th>Автосоздание</th><th>Статус</th>
          </tr></thead>
          <tbody>${items.map((s) => `
            <tr class="clickable" data-id="${s.id}">
              <td class="mono strong">${esc(s.code)}</td>
              <td>${esc(s.name)}</td>
              <td class="num">${s.priority}</td>
              <td class="num">${s.defaultMarkupPercent}%</td>
              <td class="mono">${esc(s.currency)}</td>
              <td>${s.autoCreateProducts ? 'да' : '<span class="muted">нет</span>'}</td>
              <td>${s.isActive ? '<span class="pill pill-good">активен</span>' : '<span class="pill">выключен</span>'}</td>
            </tr>`).join('')}</tbody>
        </table></div></div>`;

    root.querySelector('.panel').outerHTML = table;
    root.querySelectorAll('tr[data-id]').forEach((tr) =>
      tr.addEventListener('click', () => { location.hash = `#/suppliers/${tr.dataset.id}`; }),
    );
  } catch (err) {
    toastError(err);
    root.querySelector('.panel').outerHTML = empty('Нет доступа', err.message);
  }
}

function supplierForm(existing = null) {
  const s = existing ?? {};
  openModal(existing ? `Поставщик ${s.code}` : 'Новый поставщик', `
    <form id="supplier-form">
      <div class="split">
        <div class="field"><label>Код (латиницей)</label>
          <input name="code" required pattern="[a-zA-Z0-9_-]+" value="${esc(s.code ?? '')}" ${existing ? 'readonly' : ''}></div>
        <div class="field"><label>Название</label><input name="name" required value="${esc(s.name ?? '')}"></div>
      </div>
      <div class="split" style="margin-top:13px">
        <div class="field"><label>Приоритет (меньше — важнее)</label>
          <input name="priority" type="number" min="0" value="${s.priority ?? 100}"></div>
        <div class="field"><label>Наценка по умолчанию, %</label>
          <input name="defaultMarkupPercent" type="number" step="0.01" value="${s.defaultMarkupPercent ?? 25}"></div>
      </div>
      <div class="field"><label>Валюта</label><input name="currency" maxlength="3" value="${esc(s.currency ?? 'PLN')}"></div>
      <div class="field"><label>Контактный e-mail</label><input name="contactEmail" type="email" value="${esc(s.contactEmail ?? '')}"></div>
      <div class="field" style="margin-top:13px">
        <label class="check"><input type="checkbox" name="autoCreateProducts" ${s.autoCreateProducts !== false ? 'checked' : ''}>
          создавать товары, которых нет в каталоге</label>
      </div>
      <div class="field">
        <label class="check"><input type="checkbox" name="isActive" ${s.isActive !== false ? 'checked' : ''}>
          учитывать предложения в ценах</label>
      </div>
      <div class="row" style="margin-top:18px;justify-content:flex-end">
        <button type="button" class="btn btn-ghost" data-close-modal>Отмена</button>
        <button class="btn btn-primary" type="submit">${existing ? 'Сохранить' : 'Создать'}</button>
      </div>
    </form>`, (body) => {
    body.querySelector('#supplier-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      const values = formValues(event.target);
      const payload = {
        name: values.name,
        priority: Number(values.priority ?? 100),
        defaultMarkupPercent: Number(values.defaultMarkupPercent ?? 25),
        currency: (values.currency ?? 'PLN').toUpperCase(),
        autoCreateProducts: values.autoCreateProducts,
        isActive: values.isActive,
        ...(values.contactEmail ? { contactEmail: values.contactEmail } : {}),
      };
      try {
        if (existing) await admin.updateSupplier(existing.id, payload);
        else await admin.createSupplier({ ...payload, code: values.code });
        closeModal();
        toast(existing ? 'Поставщик сохранён' : 'Поставщик создан');
        renderRoute();
      } catch (err) {
        toastError(err);
      }
    });
  });
}

export async function renderSupplier(root, id) {
  root.innerHTML = '<div class="panel empty">Загружаем…</div>';

  let data;
  try {
    data = await admin.supplier(id);
  } catch (err) {
    root.innerHTML = empty('Поставщик не найден', err.message);
    return;
  }

  const { supplier, stats } = data;
  const jobs = await admin.imports({ supplierId: id, limit: 8 }).catch(() => ({ items: [] }));

  root.innerHTML = `
    <div class="breadcrumb"><a href="#/suppliers">Поставщики</a><span>/</span><span class="muted">${esc(supplier.name)}</span></div>
    ${pageHead('Поставщик', supplier.name, `Код ${supplier.code} · наценка по умолчанию ${supplier.defaultMarkupPercent}% · приоритет ${supplier.priority}`,
      session.isAdmin ? '<button class="btn" id="edit">Настроить</button>' : '')}

    <div class="stats-grid" style="margin-bottom:20px">
      <div class="stat"><b>${stats.offersTotal}</b><span>предложений</span></div>
      <div class="stat hl"><b>${stats.offersActive}</b><span>активных</span></div>
      <div class="stat"><b>${stats.offersMatched}</b><span>сопоставлено</span></div>
      <div class="stat"><b style="font-size:14px;padding-top:5px">${esc(dateTime(stats.lastImportAt))}</b><span>последний импорт</span></div>
    </div>

    <div class="split">
      <div>
        <h2 class="section-title">Загрузить прайс-лист</h2>
        <div class="drop" id="drop">
          <b>Перетащите файл сюда</b>
          CSV, XLSX или XML/YML · до 64 МБ
          <div style="margin-top:12px"><button class="btn" id="pick">Выбрать файл</button></div>
          <input type="file" id="file" accept=".csv,.xlsx,.xlsm,.xml,.yml,.txt" hidden>
        </div>
        <p class="page-sub" style="margin-top:10px">
          После загрузки откроется разметка колонок — можно проверить и запустить импорт.
        </p>
      </div>

      <div>
        <h2 class="section-title">Последние импорты</h2>
        ${jobs.items.length === 0 ? empty('Импортов ещё не было') : `
          <div class="panel"><div class="table-wrap"><table class="data">
            <thead><tr><th>Файл</th><th>Статус</th><th class="num">Строк</th><th>Когда</th></tr></thead>
            <tbody>${jobs.items.map((job) => `
              <tr class="clickable" data-job="${job.id}">
                <td class="mono">${esc(job.filename)}</td>
                <td>${statusPill(job.status)}</td>
                <td class="num">${job.rowsOk}${job.rowsFailed ? ` <span style="color:var(--bad)">+${job.rowsFailed}</span>` : ''}</td>
                <td class="muted mono">${esc(dateTime(job.createdAt))}</td>
              </tr>`).join('')}</tbody>
          </table></div></div>`}
      </div>
    </div>`;

  root.querySelector('#edit')?.addEventListener('click', () => supplierForm(supplier));
  root.querySelectorAll('tr[data-job]').forEach((tr) =>
    tr.addEventListener('click', () => { location.hash = `#/imports/${tr.dataset.job}`; }),
  );

  setupDropzone(root.querySelector('#drop'), root.querySelector('#file'), root.querySelector('#pick'), id);
}

function setupDropzone(drop, input, pick, supplierId) {
  const upload = async (file) => {
    if (!file) return;
    drop.innerHTML = `<b>Загружаем ${esc(file.name)}…</b>разбираем файл и угадываем колонки`;
    try {
      const { job } = await admin.uploadPriceList(supplierId, file);
      toast('Файл загружен, проверьте разметку колонок');
      location.hash = `#/imports/${job.id}`;
    } catch (err) {
      toastError(err);
      drop.innerHTML = `<b>Не удалось загрузить</b>${esc(err.message)}`;
    }
  };

  pick.addEventListener('click', () => input.click());
  input.addEventListener('change', () => upload(input.files[0]));
  ['dragenter', 'dragover'].forEach((type) =>
    drop.addEventListener(type, (event) => { event.preventDefault(); drop.classList.add('over'); }),
  );
  ['dragleave', 'drop'].forEach((type) =>
    drop.addEventListener(type, (event) => { event.preventDefault(); drop.classList.remove('over'); }),
  );
  drop.addEventListener('drop', (event) => upload(event.dataTransfer.files[0]));
}

// ============================== Импорты ==============================

export async function renderImports(root) {
  root.innerHTML = pageHead('Прайс-листы', 'Импорты', 'История загрузок: что и когда применилось к ценам.') +
    '<div class="panel empty">Загружаем…</div>';

  try {
    const [{ items }, suppliers] = await Promise.all([admin.imports(), admin.suppliers()]);

    root.querySelector('.panel').outerHTML = `
      <div class="panel panel-pad" style="margin-bottom:18px">
        <div class="row">
          <label style="font-size:13.5px;color:var(--ink-3)">Быстрая загрузка прайса</label>
          <select id="sup" style="width:auto;min-width:190px">
            ${suppliers.items.map((s) => `<option value="${s.id}">${esc(s.name)} (${esc(s.code)})</option>`).join('')}
          </select>
          <button class="btn" id="pick">Выбрать файл</button>
          <input type="file" id="file" accept=".csv,.xlsx,.xlsm,.xml,.yml,.txt" hidden>
          <span class="grow"></span>
          <span class="page-sub">CSV · XLSX · XML/YML</span>
        </div>
      </div>
      ${items.length === 0 ? empty('Импортов ещё не было', 'Загрузите первый прайс-лист.') : `
        <div class="panel"><div class="table-wrap"><table class="data">
          <thead><tr><th>Файл</th><th>Формат</th><th>Статус</th><th class="num">Всего</th><th class="num">Ок</th><th class="num">Ошибок</th><th>Когда</th></tr></thead>
          <tbody>${items.map((job) => `
            <tr class="clickable" data-job="${job.id}">
              <td class="mono">${esc(job.filename)}</td>
              <td class="mono muted">${esc(job.format)}</td>
              <td>${statusPill(job.status)}</td>
              <td class="num">${job.rowsTotal}</td>
              <td class="num">${job.rowsOk}</td>
              <td class="num ${job.rowsFailed ? 'strong' : 'muted'}" ${job.rowsFailed ? 'style="color:var(--bad)"' : ''}>${job.rowsFailed}</td>
              <td class="muted mono">${esc(dateTime(job.createdAt))}</td>
            </tr>`).join('')}</tbody>
        </table></div></div>`}`;

    root.querySelectorAll('tr[data-job]').forEach((tr) =>
      tr.addEventListener('click', () => { location.hash = `#/imports/${tr.dataset.job}`; }),
    );

    const input = root.querySelector('#file');
    root.querySelector('#pick').addEventListener('click', () => input.click());
    input.addEventListener('change', async () => {
      const file = input.files[0];
      if (!file) return;
      try {
        const { job } = await admin.uploadPriceList(root.querySelector('#sup').value, file);
        toast('Файл загружен, проверьте разметку колонок');
        location.hash = `#/imports/${job.id}`;
      } catch (err) {
        toastError(err);
      }
    });
  } catch (err) {
    toastError(err);
    root.querySelector('.panel').outerHTML = empty('Нет доступа', err.message);
  }
}

export async function renderImportJob(root, id) {
  root.innerHTML = '<div class="panel empty">Загружаем задачу…</div>';

  let job;
  let preview = null;
  try {
    ({ job } = await admin.importJob(id));
    preview = await admin.importPreview(id).catch(() => null);
  } catch (err) {
    root.innerHTML = empty('Задача не найдена', err.message);
    return;
  }

  const headers = preview?.headers ?? [];
  const mapping = { ...(preview?.mapping ?? {}), ...job.mapping };
  const editable = job.status === 'pending' || job.status === 'failed';

  root.innerHTML = `
    <div class="breadcrumb"><a href="#/imports">Импорты</a><span>/</span><span class="muted">${esc(job.filename)}</span></div>
    ${pageHead('Импорт прайс-листа', job.filename,
      `формат ${job.format}${preview?.sheetName ? ` · лист «${preview.sheetName}»` : ''} · строк в файле: ${preview?.rowsTotal ?? job.rowsTotal}`)}

    <div class="row" style="margin-bottom:18px">${statusPill(job.status)}
      <span class="page-sub">создан ${esc(dateTime(job.createdAt))}${job.finishedAt ? ` · завершён ${esc(dateTime(job.finishedAt))}` : ''}</span></div>

    ${job.errorMessage ? `<div class="panel panel-pad" style="border-color:var(--bad);margin-bottom:18px"><b style="color:var(--bad)">Импорт упал:</b> ${esc(job.errorMessage)}</div>` : ''}

    <div id="result">${job.status === 'done' ? resultBlock(job.stats, job.errors) : ''}</div>

    ${editable ? `
      <div class="panel panel-pad" style="margin-bottom:18px">
        <h2 class="section-title">Разметка колонок</h2>
        <p class="page-sub" style="margin-bottom:14px">
          Система угадала соответствие по заголовкам. Проверьте обязательные поля и запустите импорт.
        </p>
        <div class="mapping-grid">
          ${Object.entries(FIELD_LABELS).map(([field, [label, required]]) => `
            <div class="map-item">
              <label for="m-${field}">${esc(label)} ${required ? '<span class="req">обязательно</span>' : ''}</label>
              <select id="m-${field}" data-field="${field}">
                <option value="">— не использовать —</option>
                ${headers.map((h) => `<option value="${esc(h)}" ${mapping[field] === h ? 'selected' : ''}>${esc(h)}</option>`).join('')}
              </select>
            </div>`).join('')}
        </div>

        <div class="row" style="margin-top:20px;gap:18px">
          <label class="check"><input type="checkbox" id="opt-deactivate" checked> снимать с публикации то, чего нет в файле</label>
          <label class="check"><input type="checkbox" id="opt-dry"> пробный прогон (ничего не записывать)</label>
          <label class="check"><input type="checkbox" id="opt-save"> запомнить разметку для поставщика</label>
        </div>

        <div class="row" style="margin-top:18px">
          <button class="btn btn-primary" id="run">Запустить импорт</button>
          <span class="page-sub" id="run-hint"></span>
        </div>
      </div>` : ''}

    ${headers.length ? `
      <div class="panel">
        <div class="panel-pad" style="padding-bottom:0"><h2 class="section-title">Первые строки файла</h2></div>
        <div class="table-wrap">
          <table class="data">
            <thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
            <tbody>${(preview.sample ?? []).map((row) => `
              <tr>${headers.map((h) => `<td class="mono">${esc(row[h] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody>
          </table>
        </div>
      </div>` : ''}`;

  if (!editable) return;

  root.querySelector('#run').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    const chosen = {};
    root.querySelectorAll('select[data-field]').forEach((select) => {
      if (select.value) chosen[select.dataset.field] = select.value;
    });

    if (!chosen.supplierSku || !chosen.price) {
      toast('Укажите колонки «Артикул поставщика» и «Цена»', 'bad');
      return;
    }

    const options = {
      deactivateMissing: root.querySelector('#opt-deactivate').checked,
      dryRun: root.querySelector('#opt-dry').checked,
    };

    button.disabled = true;
    root.querySelector('#run-hint').textContent = 'Разбираем файл и применяем цены…';
    try {
      await admin.saveMapping(id, { mapping: chosen, options, saveToSupplier: root.querySelector('#opt-save').checked });
      const result = await admin.runImport(id);
      toast(options.dryRun ? 'Пробный прогон завершён — данные не изменены' : 'Импорт выполнен');
      root.querySelector('#result').innerHTML = resultBlock(result.stats, result.errors, options.dryRun);
      root.querySelector('#result').scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (!options.dryRun) setTimeout(() => renderImportJob(root, id), 900);
    } catch (err) {
      toastError(err);
    } finally {
      button.disabled = false;
      root.querySelector('#run-hint').textContent = '';
    }
  });
}

function resultBlock(stats, errors = [], dryRun = false) {
  if (!stats || Object.keys(stats).length === 0) return '';
  const cells = [
    ['rowsOk', 'строк принято', true],
    ['offersCreated', 'новых позиций'],
    ['offersUpdated', 'обновлено'],
    ['priceChanged', 'смена цены'],
    ['productsCreated', 'товаров создано'],
    ['productsMatched', 'сопоставлено'],
    ['offersDeactivated', 'снято с продажи'],
    ['rowsFailed', 'строк с ошибкой'],
  ];

  return `
    <div class="panel panel-pad" style="margin-bottom:18px">
      <h2 class="section-title">${dryRun ? 'Пробный прогон — данные не изменились' : 'Результат импорта'}</h2>
      <div class="stats-grid">
        ${cells.map(([key, label, hl]) => `
          <div class="stat ${hl ? 'hl' : ''}"><b ${key === 'rowsFailed' && stats[key] ? 'style="color:var(--bad)"' : ''}>${stats[key] ?? 0}</b><span>${label}</span></div>`).join('')}
      </div>
      ${errors.length ? `
        <h3 class="section-title" style="margin:20px 0 8px;font-size:16px">Строки с ошибками</h3>
        <div class="table-wrap"><table class="data">
          <thead><tr><th class="num">Строка</th><th>Причина</th></tr></thead>
          <tbody>${errors.slice(0, 20).map((e) => `<tr><td class="num">${e.row}</td><td>${esc(e.message)}</td></tr>`).join('')}</tbody>
        </table></div>` : ''}
    </div>`;
}

// ============================ Правила наценки ============================

export async function renderPricing(root) {
  root.innerHTML = pageHead('Ценообразование', 'Правила наценки',
    'Чем меньше приоритет, тем раньше применяется правило. Если ничего не подошло — берётся наценка поставщика.',
    session.isAdmin ? '<button class="btn btn-primary" id="add">Добавить правило</button>' : '') +
    '<div class="panel empty">Загружаем…</div>';

  try {
    const [{ items }, suppliers, cats] = await Promise.all([
      admin.pricingRules(),
      admin.suppliers().catch(() => ({ items: [] })),
      catalog.categories().catch(() => ({ items: [] })),
    ]);

    const supplierName = (id) => suppliers.items.find((s) => s.id === id)?.code ?? '—';
    const flat = [];
    const walk = (nodes, depth = 0) => nodes.forEach((n) => { flat.push({ ...n, depth }); walk(n.children, depth + 1); });
    walk(cats.items);
    const categoryName = (id) => flat.find((c) => c.id === id)?.name ?? '—';

    root.querySelector('.panel').outerHTML = items.length === 0
      ? empty('Правил нет', 'Пока для всех товаров действует наценка поставщика.')
      : `<div class="panel"><div class="table-wrap"><table class="data">
          <thead><tr><th class="num">Приоритет</th><th>Название</th><th>Условия</th><th class="num">Наценка</th><th class="num">Округление</th><th></th></tr></thead>
          <tbody>${items.map((rule) => `
            <tr>
              <td class="num">${rule.priority}</td>
              <td class="strong">${esc(rule.name)}</td>
              <td class="muted">
                ${[rule.supplierId ? `поставщик ${esc(supplierName(rule.supplierId))}` : '',
                   rule.categoryId ? `категория ${esc(categoryName(rule.categoryId))}` : '',
                   rule.brand ? `бренд ${esc(rule.brand)}` : ''].filter(Boolean).join(' · ') || 'для всех товаров'}
              </td>
              <td class="num strong">${rule.markupPercent}%</td>
              <td class="num muted">шаг ${rule.roundToMinor / 100}</td>
              <td class="num">${session.isAdmin ? `<button class="btn btn-sm btn-danger" data-del="${rule.id}">Удалить</button>` : ''}</td>
            </tr>`).join('')}</tbody>
        </table></div></div>`;

    root.querySelectorAll('[data-del]').forEach((button) =>
      button.addEventListener('click', async () => {
        try {
          await admin.deletePricingRule(button.dataset.del);
          toast('Правило удалено');
          renderPricing(root);
        } catch (err) { toastError(err); }
      }),
    );

    root.querySelector('#add')?.addEventListener('click', () => {
      openModal('Новое правило наценки', `
        <form id="rule-form">
          <div class="field"><label>Название</label><input name="name" required placeholder="Например: Bosch — сниженная наценка"></div>
          <div class="split" style="margin-top:13px">
            <div class="field"><label>Наценка, %</label><input name="markupPercent" type="number" step="0.01" value="20" required></div>
            <div class="field"><label>Приоритет</label><input name="priority" type="number" value="50"></div>
          </div>
          <div class="field" style="margin-top:13px"><label>Поставщик</label>
            <select name="supplierId"><option value="">любой</option>
              ${suppliers.items.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select></div>
          <div class="field"><label>Категория</label>
            <select name="categoryId"><option value="">любая</option>
              ${flat.map((c) => `<option value="${c.id}">${'— '.repeat(c.depth)}${esc(c.name)}</option>`).join('')}</select></div>
          <div class="field"><label>Бренд</label><input name="brand" placeholder="любой"></div>
          <div class="row" style="margin-top:18px;justify-content:flex-end">
            <button type="button" class="btn btn-ghost" data-close-modal>Отмена</button>
            <button class="btn btn-primary" type="submit">Создать</button>
          </div>
        </form>`, (body) => {
        body.querySelector('#rule-form').addEventListener('submit', async (event) => {
          event.preventDefault();
          const v = formValues(event.target);
          try {
            await admin.createPricingRule({
              name: v.name,
              markupPercent: Number(v.markupPercent),
              priority: Number(v.priority ?? 100),
              ...(v.supplierId ? { supplierId: v.supplierId } : {}),
              ...(v.categoryId ? { categoryId: v.categoryId } : {}),
              ...(v.brand ? { brand: v.brand } : {}),
            });
            closeModal();
            toast('Правило создано — цены пересчитаны');
            renderPricing(root);
          } catch (err) { toastError(err); }
        });
      });
    });
  } catch (err) {
    toastError(err);
    root.querySelector('.panel').outerHTML = empty('Нет доступа', err.message);
  }
}

// ========================= Несопоставленные позиции =========================

export async function renderUnmatched(root) {
  root.innerHTML = pageHead('Каталог', 'Без товара',
    'Позиции прайсов, которые не удалось связать с карточкой товара. Их не видно в каталоге.') +
    '<div class="panel empty">Загружаем…</div>';

  try {
    const { items } = await admin.unmatched();
    root.querySelector('.panel').outerHTML = items.length === 0
      ? empty('Все позиции сопоставлены', 'Каждое активное предложение привязано к товару.')
      : `<div class="panel"><div class="table-wrap"><table class="data">
          <thead><tr><th>Поставщик</th><th>Артикул</th><th>Название из прайса</th><th>Штрихкод</th><th class="num">Закупка</th><th></th></tr></thead>
          <tbody>${items.map((offer) => {
            const m = money(offer.cost);
            return `<tr>
              <td class="mono">${esc(offer.supplierCode)}</td>
              <td class="mono">${esc(offer.supplierSku)}</td>
              <td>${esc(offer.name ?? '—')} ${offer.brand ? `<span class="muted">${esc(offer.brand)}</span>` : ''}</td>
              <td class="mono muted">${esc(offer.barcode ?? '—')}</td>
              <td class="num">${esc(m.text)} ${esc(m.symbol)}</td>
              <td class="num"><button class="btn btn-sm" data-link="${offer.id}" data-name="${esc(offer.name ?? '')}">Привязать</button></td>
            </tr>`;
          }).join('')}</tbody>
        </table></div></div>`;

    root.querySelectorAll('[data-link]').forEach((button) =>
      button.addEventListener('click', () => linkOfferDialog(button.dataset.link, button.dataset.name, () => renderUnmatched(root))),
    );
  } catch (err) {
    toastError(err);
    root.querySelector('.panel').outerHTML = empty('Нет доступа', err.message);
  }
}

function linkOfferDialog(offerId, suggestion, done) {
  openModal('Привязать к товару', `
    <div class="field"><label>Поиск товара</label>
      <input id="q" placeholder="Название или артикул" value="${esc(suggestion)}"></div>
    <div id="found" style="margin-top:14px"></div>`, (body) => {
    const input = body.querySelector('#q');
    const found = body.querySelector('#found');

    const search = async () => {
      const q = input.value.trim();
      if (q.length < 2) { found.innerHTML = '<p class="page-sub">Введите хотя бы два символа.</p>'; return; }
      found.innerHTML = '<p class="page-sub">Ищем…</p>';
      try {
        const { items } = await catalog.products({ q, limit: 8 });
        found.innerHTML = items.length === 0
          ? '<p class="page-sub">Ничего не найдено.</p>'
          : `<div class="panel"><div class="table-wrap"><table class="data"><tbody>
              ${items.map((p) => `<tr class="clickable" data-product="${p.id}">
                 <td>${esc(p.name)}<br><span class="muted mono">${esc(p.sku)}</span></td>
                 <td class="num"><button class="btn btn-sm btn-primary">Выбрать</button></td>
               </tr>`).join('')}
             </tbody></table></div></div>`;
        found.querySelectorAll('[data-product]').forEach((tr) =>
          tr.addEventListener('click', async () => {
            try {
              await admin.linkOffer(offerId, tr.dataset.product);
              closeModal();
              toast('Предложение привязано к товару');
              done();
            } catch (err) { toastError(err); }
          }),
        );
      } catch (err) { toastError(err); }
    };

    let timer;
    input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(search, 300); });
    search();
  });
}

// Роутер подставляется из app.js, чтобы формы могли перерисовать текущий экран.
export let renderRoute = () => {};
export const setRouteRenderer = (fn) => { renderRoute = fn; };
