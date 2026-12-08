// Обход кнопок в живом интерфейсе: выполняется в странице (вставить в консоль или через инструмент).
// Для каждого раздела меню: открыть раздел заново, нажать i-ю кнопку и проверить,
// произошло ли хоть что-то — изменился экран, открылось окно, ушёл запрос, вызвались
// alert / confirm / print / window.open. Кнопка, после которой не изменилось ничего, — «мёртвая».
// Не нажимаются: выход, переключатели (пишут в базу), кнопки удаления подтверждаются отказом.
window.__crawl = async function crawl({ only = null, maxPerScreen = 80 } = {}) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const calls = [];
  const orig = { alert: window.alert, confirm: window.confirm, print: window.print, open: window.open, fetch: window.fetch };
  window.alert = (m) => calls.push(`alert: ${String(m).slice(0, 60)}`);
  window.confirm = (m) => { calls.push(`confirm: ${String(m).slice(0, 60)}`); return false; };
  window.print = () => calls.push('print');
  window.open = (u) => { calls.push(`open: ${u}`); return null; };
  window.fetch = (...a) => { calls.push(`fetch: ${String(a[0]).slice(0, 60)}`); return orig.fetch(...a); };

  const SKIP = /Выйти|Wyloguj|Logout|Вийти/i;
  const nav = () => [...document.querySelectorAll('aside nav button, aside button')].filter((b) => b.offsetParent && b.textContent.trim());
  const navItems = nav().map((b) => b.textContent.trim()).filter((t) => !SKIP.test(t));
  const main = () => document.querySelector('main');
  const snapshot = () => `${document.body.innerHTML.length}:${main()?.innerHTML.length}:${main()?.innerHTML.slice(0, 2000)}:${document.querySelectorAll('.fixed').length}`;
  const label = (b) => (b.getAttribute('aria-label') || b.title || b.textContent || b.innerHTML.match(/lucide-([a-z0-9-]+)/)?.[1] || '?').trim().replace(/\s+/g, ' ').slice(0, 50);

  async function open(screen) {
    const other = navItems.find((n) => n !== screen);
    nav().find((b) => b.textContent.trim() === other)?.click();
    await sleep(250);
    nav().find((b) => b.textContent.trim() === screen)?.click();
    await sleep(500);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  }

  const report = {};
  for (const screen of navItems) {
    if (only && !only.includes(screen)) continue;
    await open(screen);
    const total = [...main().querySelectorAll('button')].length;
    const dead = [];
    for (let i = 0; i < Math.min(total, maxPerScreen); i++) {
      await open(screen);
      const btn = [...main().querySelectorAll('button')][i];
      if (!btn || !btn.offsetParent || btn.disabled) continue;
      if (SKIP.test(btn.textContent) || btn.getAttribute('role') === 'switch') continue;
      const name = label(btn);
      const before = snapshot();
      const url = location.href;
      calls.length = 0;
      btn.click();
      await sleep(450);
      const changed = snapshot() !== before || location.href !== url || calls.length > 0;
      if (!changed) dead.push(`#${i} «${name}»`);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    }
    report[screen] = { buttons: total, dead };
  }
  Object.assign(window, orig);
  return report;
};
'crawler ready';
