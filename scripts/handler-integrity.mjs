/**
 * handler-integrity: data-tool / onclick handlers vs window exports
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(ROOT, APP_DIR);
const html = readFileSync(join(APP, 'index.html'), 'utf8');

// collect window.X = and function declarations that look global
const exports = new Set();
const jsDir = join(APP, 'js');
for (const f of readdirSync(jsDir)) {
  if (!f.endsWith('.js')) continue;
  const src = readFileSync(join(jsDir, f), 'utf8');
  for (const m of src.matchAll(/window\.([A-Za-z_$][\w$]*)\s*=/g)) exports.add(m[1]);
  for (const m of src.matchAll(/(?:^|\n)(?:function|const|let|var)\s+([A-Za-z_$][\w$]*)/g)) exports.add(m[1]);
  // also object method assignments photosynthesisTrainerEnhanced.foo
}
// v1.3: 内联脚本同样可能定义 window.X（如 toggleTheme），一并纳入
for (const m of html.matchAll(/window\.([A-Za-z_$][\w$]*)\s*=/g)) exports.add(m[1]);

// onclick="foo.bar(" or onclick="foo("
const onclickFns = new Set();
for (const m of html.matchAll(/onclick="([^"]+)"/g)) {
  for (const call of m[1].matchAll(/([A-Za-z_$][\w$.]*)\s*\(/g)) {
    onclickFns.add(call[1]);
  }
}
// also from JS files
for (const f of readdirSync(jsDir)) {
  if (!f.endsWith('.js')) continue;
  const src = readFileSync(join(jsDir, f), 'utf8');
  for (const m of src.matchAll(/onclick=\\?"([A-Za-z_$][\w$.]*)\s*\(/g)) {
    onclickFns.add(m[1]);
  }
  for (const m of src.matchAll(/onclick="([A-Za-z_$][\w$.]*)\s*\(/g)) {
    onclickFns.add(m[1]);
  }
}

const missing = [];
for (const fn of onclickFns) {
  const root = fn.split('.')[0];
  // skip builtins
  if (['alert', 'confirm', 'prompt', 'event'].includes(root)) continue;
  if (!exports.has(root)) missing.push(fn);
}

console.log('onclick root symbols checked:', onclickFns.size);
console.log('potentially missing exports:', missing.length);
for (const m of missing.slice(0, 40)) console.log(' ', m);

// data-tool routing：case 分发表自 index.html 内联脚本 + main-nav.js
//（T3-4e 起内联脚本已外置；v1.8 P3 拆分后路由逻辑居 main-nav.js，只扫 html 会误报 unrouted）
const MAIN_INLINE = (() => {
  try { return readFileSync(join(APP, 'js', 'main-nav.js'), 'utf8'); } catch { return ''; }
})();
const routingScope = html + MAIN_INLINE;
const toolCases = new Set([...routingScope.matchAll(/case\s+'([^']+)'/g)].map((m) => m[1]));
const dataTools = new Set([...html.matchAll(/data-tool="([^"]+)"/g)].map((m) => m[1]));
const unrouted = [...dataTools].filter((t) => !toolCases.has(t) && !routingScope.includes(`id="${t}-section"`));
console.log('data-tool count', dataTools.size, 'switch cases', toolCases.size);
console.log('data-tool without case and without *-section:', unrouted.length);
// These may still be handled by default or other maps - info only
console.log(' sample unrouted:', unrouted.slice(0, 15).join(', '));

// check specific critical handlers used on home
const critical = ['navigateTo', 'loadModuleContent', 'toggleTheme', 'showSection', 'setActiveNav'];
for (const c of critical) {
  console.log(c, exports.has(c) ? 'OK' : 'MISSING');
}
