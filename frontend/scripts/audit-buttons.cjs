/**
 * Аудит интерактивных элементов интерфейса Plon.
 * Разбирает все .tsx через компилятор TypeScript и находит:
 *  - кнопки без onClick (и не submit внутри формы с onSubmit);
 *  - обработчики-пустышки: пустая функция, только console.log / alert / комментарий;
 *  - Switch / Checkbox / Slider без onCheckedChange / onValueChange;
 *  - input / select / textarea с value, но без onChange (поле не редактируется).
 *
 * Запуск: node scripts/audit-buttons.cjs [--json]
 */
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const ROOT = path.join(__dirname, '..', 'src', 'app');
const SKIP_DIRS = new Set(['ui']); // библиотека shadcn — обёртки, а не экраны

const files = [];
(function walk(dir) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) {
      if (!SKIP_DIRS.has(name)) walk(full);
    } else if (name.endsWith('.tsx')) files.push(full);
  }
})(ROOT);

const findings = [];

/**
 * Тело функции «ничего не делает»: пусто, только console.*, alert, комментарии —
 * или вызов другой локальной функции, которая сама ничего не делает.
 */
function isNoopBody(node, sf, localFns, depth = 0) {
  if (!node || depth > 4) return false;
  const isNoopCall = (call) => {
    const callee = call.expression.getText(sf);
    if (/^console\.\w+$/.test(callee) || callee === 'alert' || callee === 'window.alert') return true;
    if (/stopPropagation|preventDefault/.test(callee)) return true;
    if (ts.isIdentifier(call.expression) && localFns.has(callee)) {
      return isNoopBody(localFns.get(callee).body, sf, localFns, depth + 1);
    }
    return false;
  };
  if (ts.isBlock(node)) {
    const meaningful = node.statements.filter(
      (st) => !(ts.isExpressionStatement(st) && ts.isCallExpression(st.expression) && isNoopCall(st.expression)),
    );
    return meaningful.length === 0;
  }
  if (ts.isCallExpression(node)) return isNoopCall(node);
  return false;
}

function handlerIsNoop(expr, sf, localFns) {
  if (!expr) return false;
  if (ts.isArrowFunction(expr) || ts.isFunctionExpression(expr)) return isNoopBody(expr.body, sf, localFns);
  if (ts.isIdentifier(expr)) {
    const fn = localFns.get(expr.text);
    return fn ? isNoopBody(fn.body, sf, localFns) : false;
  }
  return false;
}

function textOf(el, sf) {
  const children = ts.isJsxElement(el) ? el.children : [];
  const parts = [];
  const visit = (n) => {
    if (ts.isJsxText(n)) parts.push(n.getText(sf).trim());
    else if (ts.isJsxExpression(n) && n.expression) {
      const txt = n.expression.getText(sf);
      const m = /t\('([^']+)'\)/.exec(txt);
      if (m) parts.push(`t(${m[1]})`);
      else if (txt.length < 40 && !/className/.test(txt)) parts.push(`{${txt.replace(/\s+/g, ' ')}}`);
    } else n.forEachChild(visit);
  };
  children.forEach(visit);
  return parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').slice(0, 70);
}

for (const file of files) {
  const src = fs.readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const rel = path.relative(path.join(__dirname, '..'), file).replace(/\\/g, '/');

  // Именованные функции файла: const handleX = () => {...} / function handleX() {...}
  const localFns = new Map();
  const collect = (n) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer &&
        (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))) {
      localFns.set(n.name.text, n.initializer);
    }
    if (ts.isFunctionDeclaration(n) && n.name) localFns.set(n.name.text, n);
    n.forEachChild(collect);
  };
  collect(sf);

  const report = (node, kind, tag, detail, el) => {
    const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
    findings.push({ file: rel, line: line + 1, kind, tag, text: el ? textOf(el, sf) : '', detail });
  };

  const visit = (node, formHasSubmit) => {
    let insideForm = formHasSubmit;
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const opening = ts.isJsxElement(node) ? node.openingElement : node;
      const tag = opening.tagName.getText(sf);
      const attrs = new Map();
      for (const a of opening.attributes.properties) {
        if (ts.isJsxAttribute(a)) attrs.set(a.name.getText(sf), a.initializer);
        if (ts.isJsxSpreadAttribute(a)) attrs.set('...spread', a.expression);
      }
      const exprOf = (name) => {
        const init = attrs.get(name);
        return init && ts.isJsxExpression(init) ? init.expression : undefined;
      };
      const hasSpread = attrs.has('...spread');

      if (tag === 'form') insideForm = attrs.has('onSubmit');

      if (tag === 'button' || tag === 'motion.button' || tag === 'Button') {
        const typeInit = attrs.get('type');
        const isSubmit = !typeInit || typeInit.getText(sf).includes('submit');
        const disabled = attrs.has('disabled');
        if (!attrs.has('onClick') && !hasSpread && !attrs.has('asChild')) {
          if (!(isSubmit && insideForm) && !(disabled && exprOf('disabled') === undefined)) {
            report(node, 'NO_HANDLER', tag, 'кнопка без onClick', node);
          }
        } else if (handlerIsNoop(exprOf('onClick'), sf, localFns)) {
          report(node, 'NOOP_HANDLER', tag, `onClick: ${exprOf('onClick').getText(sf).replace(/\s+/g, ' ').slice(0, 60)}`, node);
        }
      }

      if (['Switch', 'Checkbox'].includes(tag) && !attrs.has('onCheckedChange') && !hasSpread) {
        report(node, 'NO_HANDLER', tag, 'переключатель без onCheckedChange', null);
      } else if (['Switch', 'Checkbox'].includes(tag) && handlerIsNoop(exprOf('onCheckedChange'), sf, localFns)) {
        report(node, 'NOOP_HANDLER', tag, 'onCheckedChange-пустышка', null);
      }
      if (tag === 'Slider' && !attrs.has('onValueChange') && !hasSpread) {
        report(node, 'NO_HANDLER', tag, 'слайдер без onValueChange', null);
      }
      if (['input', 'select', 'textarea'].includes(tag) && (attrs.has('value') || attrs.has('checked')) &&
          !attrs.has('onChange') && !attrs.has('readOnly') && !hasSpread) {
        report(node, 'NO_HANDLER', tag, 'поле с value без onChange (не редактируется)', null);
      }
      if (['input', 'select', 'textarea'].includes(tag) && attrs.has('onChange') &&
          handlerIsNoop(exprOf('onChange'), sf, localFns)) {
        report(node, 'NOOP_HANDLER', tag, 'onChange-пустышка', null);
      }
      if (tag === 'a' && (!attrs.has('href') || /^["']#["']$/.test((attrs.get('href') || { getText: () => '' }).getText(sf))) &&
          !attrs.has('onClick')) {
        report(node, 'NO_HANDLER', tag, 'ссылка без href/onClick', node);
      }
    }
    node.forEachChild((child) => visit(child, insideForm));
  };
  visit(sf, false);
}

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(findings, null, 2));
} else {
  const byFile = new Map();
  for (const f of findings) {
    if (!byFile.has(f.file)) byFile.set(f.file, []);
    byFile.get(f.file).push(f);
  }
  for (const [file, list] of [...byFile].sort()) {
    console.log(`\n${file} (${list.length})`);
    for (const f of list) console.log(`  ${String(f.line).padStart(4)}  ${f.kind.padEnd(12)} <${f.tag}> ${f.text ? `«${f.text}» ` : ''}— ${f.detail}`);
  }
  console.log(`\nИтого: ${findings.length} (без обработчика: ${findings.filter((f) => f.kind === 'NO_HANDLER').length}, пустышек: ${findings.filter((f) => f.kind === 'NOOP_HANDLER').length})`);
}
