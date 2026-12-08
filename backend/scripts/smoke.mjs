/**
 * Живая проверка Plon по HTTP на демо-данных (npm run seed):
 * ресторан ищет товар, фермер меняет цену — каталог и график это видят.
 * Запуск: node scripts/smoke.mjs [http://127.0.0.1:3100]
 */
const BASE = process.argv[2] ?? 'http://127.0.0.1:3100';
const API = `${BASE}/api/v1`;

const call = async (method, path, { token, body } = {}) => {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${API}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
};

const login = async (email, password) => {
  const res = await call('POST', '/auth/login', { body: { email, password } });
  if (res.status !== 200) throw new Error(`Вход ${email} не удался: ${JSON.stringify(res.json)}`);
  return res.json.tokens.accessToken;
};

const line = (title) => console.log(`\n── ${title} ${'─'.repeat(Math.max(0, 60 - title.length))}`);
const zl = (m) => (m ? `${m.amount.toFixed(2)} zł` : '—');

line('Ресторан: поиск по-русски');
const restaurant = await login('restaurant@plon.local', 'Restaurant123!');
const found = await call('GET', `/catalog/products?hasPrice=true&q=${encodeURIComponent('картофель')}`, { token: restaurant });
for (const p of found.json.items) console.log(`  ${p.nameI18n.RU ?? p.name} — ${zl(p.price)} / ${p.unit} · ${p.supplier.name}`);

line('Фильтры: местные фермеры + быстрая доставка');
const local = await call('GET', '/catalog/products?hasPrice=true&tags=local-farmers,fast-delivery');
console.log(`  найдено: ${local.json.meta.total}`);
for (const p of local.json.items.slice(0, 5)) console.log(`    ${p.nameI18n.PL} — ${zl(p.price)}`);

line('Фермер меняет цену — каталог видит сразу');
const farmer = await login('farmer@plon.local', 'Farmer12345!');
const stock = await call('GET', '/farmer/products', { token: farmer });
const tomato = stock.json.items.find((i) => i.nameI18n.PL?.startsWith('Pomidory'));
const before = tomato.price.amount;
const next = Math.round((before - 0.3) * 100) / 100;
await call('PATCH', `/farmer/products/${tomato.offerId}`, { token: farmer, body: { price: next } });
const card = await call('GET', `/catalog/products/${tomato.productId}`);
console.log(`  было ${before.toFixed(2)} zł, фермер поставил ${next.toFixed(2)} zł`);
console.log(`  в каталоге: ${zl(card.json.product.price)} от «${card.json.product.supplier.name}»`);
const trend = await call('GET', `/catalog/products/${tomato.productId}/price-trend`);
console.log(`  график цены: ${trend.json.points.map((p) => p.price.amount.toFixed(2)).join(' → ')}`);
await call('PATCH', `/farmer/products/${tomato.offerId}`, { token: farmer, body: { price: before } });
console.log(`  цена возвращена: ${before.toFixed(2)} zł`);

line('Загруженные прайсы (консоль /admin)');
const admin = await login('admin@plon.local', 'Admin12345!');
const imports = await call('GET', '/admin/imports', { token: admin });
for (const job of imports.json.items) {
  console.log(`  ${job.filename}: ${job.status}, принято ${job.rowsOk}, ошибок ${job.rowsFailed}`);
}

line('Разграничение доступа');
console.log(`  ресторан → склад фермера: ${(await call('GET', '/farmer/products', { token: restaurant })).status}`);
console.log(`  фермер → консоль поставщиков: ${(await call('GET', '/admin/suppliers', { token: farmer })).status}`);
console.log(`  без входа → профиль: ${(await call('GET', '/auth/me')).status}`);

console.log('\nПроверка завершена.');
