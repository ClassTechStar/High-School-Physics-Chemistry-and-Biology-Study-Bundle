#!/usr/bin/env node
/**
 * check-wiring.mjs — 全站接线交叉校验（第六轮体检，2026-12-25）
 *
 * 已有门禁各自只盯一类事实（数据 schema、CSP 白名单、声明值、渲染安全…），
 * 没人检查「文件之间是否真的接得上」。本门禁专门抓断链：
 *
 *   A. HTML 引用的本地资源（script/link/img/a[href]）是否存在；
 *   B. ESM import 的相对路径是否存在、命名导入的符号是否真的被导出；
 *   C. 动态 import（new URL('js/modules/x.js', document.baseURI)）的模块是否存在；
 *   D. sw.js CORE_ASSETS 里的每一项是否存在于站点目录；
 *   E. JS 里 fetch('data/…'|'games/…') 的数据文件是否存在；
 *   F. 静态 HTML 的 id 是否重复；games registry 的文件/路径是否落地。
 *
 * 退出码：0 全通过；1 有断链（逐条打印）。
 */
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, resolve, relative, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WEB = join(ROOT, APP_DIR);
const problems = [];
const add = (file, msg) => problems.push(relative(ROOT, file) + ' :: ' + msg);

function walk(dir, out) {
    for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        const st = statSync(p);
        if (st.isDirectory()) walk(p, out);
        else out.push(p);
    }
    return out;
}

const files = walk(WEB, []).filter((p) => !/\\node_modules\\/.test(p));

/* ───────── A. HTML 资源引用 ───────── */

const htmlFiles = files.filter((p) => p.endsWith('.html'));
const SKIP = /^(https?:|data:|blob:|mailto:|tel:|javascript:|#)/i;

for (const html of htmlFiles) {
    const src = readFileSync(html, 'utf8');
    const dir = dirname(html);
    const refs = [];
    for (const m of src.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)) refs.push({ kind: 'script', v: m[1] });
    for (const m of src.matchAll(/<link\b[^>]*\bhref\s*=\s*["']([^"']+)["']/gi)) refs.push({ kind: 'link', v: m[1] });
    for (const m of src.matchAll(/<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)) refs.push({ kind: 'img', v: m[1] });
    for (const m of src.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"']+)["']/gi)) refs.push({ kind: 'a', v: m[1] });

    for (const r of refs) {
        if (SKIP.test(r.v) || r.v.startsWith('//')) continue;
        const clean = r.v.split('#')[0].split('?')[0];
        if (!clean) continue;
        const target = clean.startsWith('/') ? join(WEB, clean) : resolve(dir, clean);
        if (!existsSync(target)) add(html, '<' + r.kind + '> 引用的 ' + r.v + ' 不存在');
    }

    // F. 静态 id 重复
    const ids = new Map();
    for (const m of src.matchAll(/\bid\s*=\s*["']([^"']+)["']/gi)) {
        const id = m[1];
        if (!/^[A-Za-z][-\w:.]*$/.test(id)) continue;
        ids.set(id, (ids.get(id) || 0) + 1);
    }
    for (const [id, n] of ids) if (n > 1) add(html, 'id 重复 ' + n + ' 次：' + id);
}

/* ───────── B/C. ESM import 路径与导出符号 ───────── */

const jsFiles = files.filter((p) => p.endsWith('.js'));
const exportCache = new Map();

function exportsOf(file) {
    if (exportCache.has(file)) return exportCache.get(file);
    let names = new Set();
    try {
        const src = readFileSync(file, 'utf8');
        for (const m of src.matchAll(/export\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/g)) names.add(m[1]);
        for (const m of src.matchAll(/export\s+(?:const|let|var|class)\s+([A-Za-z_$][\w$]*)/g)) names.add(m[1]);
        for (const m of src.matchAll(/export\s*\{([^}]*)\}/g)) {
            for (const part of m[1].split(',')) {
                const seg = part.trim().split(/\s+as\s+/);
                const name = (seg[1] || seg[0] || '').trim();
                if (/^[A-Za-z_$][\w$]*$/.test(name)) names.add(name);
            }
        }
        if (/export\s+default\b/.test(src)) names.add('default');
        if (/export\s*\*/.test(src)) names.add('*');
    } catch (e) { /* ignore */ }
    exportCache.set(file, names);
    return names;
}

for (const js of jsFiles) {
    const src = readFileSync(js, 'utf8');
    const dir = dirname(js);

    for (const m of src.matchAll(/^\s*import\s+([^;]+?)\s+from\s+["']([^"']+)["']/gm)) {
        const clause = m[1].trim();
        const spec = m[2];
        if (!spec.startsWith('.')) continue;
        const target = resolve(dir, spec);
        if (!existsSync(target)) { add(js, 'import 目标不存在：' + spec); continue; }
        const named = /\{([^}]*)\}/.exec(clause);
        if (named) {
            const avail = exportsOf(target);
            if (avail.has('*')) continue;
            for (const part of named[1].split(',')) {
                const name = part.trim().split(/\s+as\s+/)[0].trim();
                if (!name) continue;
                if (!avail.has(name)) add(js, '导入的 ' + name + ' 未在 ' + spec + ' 导出');
            }
        }
        const def = /^([A-Za-z_$][\w$]*)\s*(?:,|$)/.exec(clause);
        if (def && avail.has('default') === false && !named) {
            add(js, '默认导入但目标无 export default：' + spec);
        }
    }

    // 动态 import(new URL('…', document.baseURI)) 或 import('…')
    for (const m of src.matchAll(/import\s*\(\s*new URL\(\s*["']([^"']+)["']/g)) {
        const target = resolve(WEB, m[1]);
        if (!existsSync(target)) add(js, '动态 import 目标不存在：' + m[1]);
    }
    for (const m of src.matchAll(/import\s*\(\s*["'](\.\/[^"']+)["']\s*\)/g)) {
        const target = resolve(dir, m[1]);
        if (!existsSync(target)) add(js, '动态 import 目标不存在：' + m[1]);
    }
}

/* ───────── D. sw.js 预缓存清单 ───────── */

const swPath = join(WEB, 'sw.js');
if (existsSync(swPath)) {
    const sw = readFileSync(swPath, 'utf8');
    const arr = /CORE_ASSETS\s*=\s*\[([\s\S]*?)\]/.exec(sw);
    if (!arr) add(swPath, '未找到 CORE_ASSETS 数组');
    else {
        for (const m of arr[1].matchAll(/["']([^"']+)["']/g)) {
            const p = m[1];
            if (/^(https?:|data:|\/)/.test(p)) continue;
            if (!existsSync(join(WEB, p))) add(swPath, '预缓存文件不存在：' + p);
        }
    }
}

/* ───────── E. fetch 数据引用 ───────── */

// fetch 的基准是页面地址（document.baseURI = 站点根），不是 JS 文件所在目录。
// 以目录结尾的字符串是「前缀 + 运行时拼文件名」（如 data/exam/ + subject + '.json'），跳过。
for (const js of jsFiles) {
    const src = readFileSync(js, 'utf8');
    for (const m of src.matchAll(/fetch\(\s*["']((?:data|games|vendor|prompts)\/[^"']+)["']/g)) {
        const p = m[1];
        if (p.endsWith('/')) continue;
        if (!existsSync(resolve(WEB, p))) add(js, 'fetch 目标不存在（相对站点根）：' + p);
    }
}

/* ───────── F. games registry ───────── */

// 注册表必须在站点目录内：lab.html 的「游戏清单来自 games/registry.json」按站点根解析。
const regPath = join(WEB, 'games', 'registry.json');
if (!existsSync(regPath)) {
    problems.push('1.12/games/registry.json 不存在（lab.html 的清单路径会 404）');
} else {
    const reg = JSON.parse(readFileSync(regPath, 'utf8'));
    for (const g of reg.games || []) {
        if (!g.path || !existsSync(resolve(WEB, g.path))) add(regPath, g.id + ' 的 path 不存在：' + g.path);
        const dir = g.path ? dirname(resolve(WEB, g.path)) : join(WEB, 'games', g.id);
        for (const f of g.files || []) {
            if (!existsSync(join(dir, f))) add(regPath, g.id + ' 的文件缺失：' + f);
        }
    }
}

/* ───────── 输出 ───────── */

if (!problems.length) {
    console.log('接线检查：' + htmlFiles.length + ' 个 HTML / ' + jsFiles.length + ' 个 JS，无断链');
    process.exit(0);
}
console.error('接线检查发现 ' + problems.length + ' 处问题：');
for (const p of problems) console.error('  ✗ ' + p);
process.exit(1);
