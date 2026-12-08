/** Простые «документы» без сервера: CSV-файл для скачивания и печать HTML. */

const csvCell = (v: string | number) => {
  const s = String(v);
  return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Скачать таблицу как CSV (разделитель «;» и BOM — Excel открывает кириллицу и польские буквы). */
export function downloadCsv(filename: string, rows: (string | number)[][]): void {
  const body = rows.map((r) => r.map(csvCell).join(';')).join('\r\n');
  const blob = new Blob(['﻿' + body], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * Печать документа через скрытый iframe: всплывающие окна не нужны,
 * в диалоге печати можно выбрать «Сохранить как PDF».
 */
export function printDocument(title: string, bodyHtml: string): void {
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.appendChild(frame);
  const doc = frame.contentDocument!;
  doc.open();
  doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>
  body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#111;margin:32px}
  h1{font-size:22px;margin:0 0 4px} .muted{color:#666;font-size:13px}
  table{width:100%;border-collapse:collapse;margin-top:20px;font-size:14px}
  th,td{border-bottom:1px solid #ddd;padding:8px;text-align:left} td.num,th.num{text-align:right}
  .total{font-size:18px;font-weight:700;margin-top:16px;text-align:right}
  .box{border:2px solid #16a34a;border-radius:12px;padding:24px;margin-top:20px}
</style></head><body>${bodyHtml}</body></html>`);
  doc.close();
  const run = () => {
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
    setTimeout(() => frame.remove(), 1000);
  };
  if (doc.readyState === 'complete') setTimeout(run, 50);
  else frame.onload = run;
}

export { escapeHtml };
