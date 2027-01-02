#!/usr/bin/env node
/**
 * check-emoji.mjs — emoji 基线门禁（T3.3）
 *
 * 守什么：1.12/js/*.js（除 ui-icons.js 图标注册表自身）与 1.12/index.html 里
 * 的 emoji 总数不得超过 scripts/lint-baseline.json 登记的基线。
 * 基线只许随替换批次下调——上调基线等于拆门禁，AGENTS.md 诚信条款 + review 把关。
 *
 * 口径：EMOJI_RE 覆盖 emoji 主区 + 变体选择符 + 杂项符号（⚠️✅★ 等）。
 * 注意 ★/☆ 是难度评级功能符号，被统计进基线（替换星标为 SVG 时同步下调）。
 */
import { readFileSync, readdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP = resolve(ROOT, APP_DIR);

// emoji 主区 + 变体选择符 + 杂项符号（g 标志全局统计）
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{2B00}-\u{2BFF}]/gu;

const baseline = JSON.parse(readFileSync(resolve(ROOT, 'scripts/lint-baseline.json'), 'utf8'));

let jsTotal = 0;
const offenders = [];
const files = readdirSync(resolve(APP, 'js')).filter((f) => f.endsWith('.js') && f !== 'ui-icons.js');
for (const f of files) {
    const s = readFileSync(resolve(APP, 'js', f), 'utf8');
    const n = (s.match(EMOJI_RE) || []).length;
    if (n) { jsTotal += n; offenders.push({ f, n }); }
}
const html = readFileSync(resolve(APP, 'index.html'), 'utf8');
const htmlTotal = (html.match(EMOJI_RE) || []).length;
const total = jsTotal + htmlTotal;

let fail = 0;
const jsBase = baseline.emoji.js;
const htmlBase = baseline.emoji.indexHtml;
if (jsTotal > jsBase) { fail += 1; console.error(`  ✗ JS emoji ${jsTotal} > 基线 ${jsBase}（只许降不许升）`); }
else console.log(`  ✓ JS emoji ${jsTotal} ≤ 基线 ${jsBase}${jsTotal < jsBase ? '（已低于基线 ' + (jsBase - jsTotal) + '，记得下调 lint-baseline.json）' : ''}`);
if (htmlTotal > htmlBase) { fail += 1; console.error(`  ✗ index.html emoji ${htmlTotal} > 基线 ${htmlBase}`); }
else console.log(`  ✓ index.html emoji ${htmlTotal} ≤ 基线 ${htmlBase}`);

console.log(fail ? `\n结果: FAIL（${fail} 项）` : '\n结果: emoji 基线门禁 PASS');
process.exit(fail ? 1 : 0);
