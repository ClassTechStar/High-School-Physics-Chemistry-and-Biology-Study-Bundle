/**
 * tokenize-motion-css.mjs — 自研 CSS 动效时长令牌化（T1.2）
 *
 * 背景：style.css / platform.css / craft.css / global-search.css 的 transition /
 * animation 声明里散落裸时长（0.2s / 0.3s / 0.35s…）与裸曲线（ease）。
 * 节奏不可控：想全局放慢一档要改几十处，且改不全。
 *
 * 本脚本把**声明值**中的裸时长替换为 var(--anim-*) 引用、裸曲线替换为
 * var(--ease-*)：
 * - :root 里 transition / anim / ease 各令牌的**定义行**不碰（那是令牌本体）
 * - prefers-reduced-motion 回退块里的 0.01ms / 0ms 保留（禁动效语义）
 * - 保留带特殊曲线的个别值（本仓库当前无此类使用，规则留作防御）
 *
 * 映射表（视觉差异 ≤ 50ms，方案 §6 T1.2 口径）：
 *   0.1s/100ms/0.15s → var(--anim-fast)      120ms
 *   0.2s/0.25s/0.28s/0.3s → var(--anim-surface) 250ms
 *   0.35s → var(--anim-expand)               333ms
 *   ease / ease-in-out / ease-out / ease-in → var(--ease-standard)
 *   linear（进度条线性）→ 保留（线性语义，曲线令牌无对应档）
 *
 * 运行：node scripts/tokenize-motion-css.mjs （dry-run，只报告）
 *       node scripts/tokenize-motion-css.mjs --apply （写入文件）
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_DIR } from './lib/app-dir.mjs';

const APPLY = process.argv.includes('--apply');
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FILES = ['style.css', 'platform.css', 'craft.css', 'global-search.css'];

const DUR_MAP = [
    [/0?\.5s/g, 'var(--anim-emphasis)'],
    [/0?\.35s/g, 'var(--anim-expand)'],
    [/0?\.3s/g, 'var(--anim-surface)'],
    [/0?\.28s/g, 'var(--anim-surface)'],
    [/0?\.25s/g, 'var(--anim-surface)'],
    [/0?\.2s/g, 'var(--anim-surface)'],
    [/0?\.15s/g, 'var(--anim-fast)'],
    [/100ms/g, 'var(--anim-fast)'],
    [/0?\.1s/g, 'var(--anim-fast)'],
];
// 曲线用**单次回调替换**：分多条规则顺序替换会让先产出的 var(--ease-…)
// 里的 "ease" 再被 \bease\b 命中，产生 var(--var(--ease-standard)-standard)
// 式灾难嵌套（首版真实翻车案例）。
const EASE_RE = /\bease(-in-out|-out|-in)?(?=[\s,)]|$)/g;

let grandTotal = 0;
for (const f of FILES) {
    const path = resolve(ROOT, APP_DIR + '/css/' + f);
    let s = readFileSync(path, 'utf8');
    const orig = s;
    let fileCount = 0;

    // 逐行处理：定义行（:root 内 --xxx: 值）与 reduced-motion 回退（0.01ms/0s）不动
    const lines = s.split('\n');
    let inRoot = false;
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (/^\s*:root\s*\{/.test(line)) inRoot = true;
        if (inRoot && /^\s*\}/.test(line)) inRoot = false;
        if (inRoot && /^\s*--[a-z-]+\s*:/.test(line)) continue; // 令牌定义行
        if (/0\.01ms|animation-duration:\s*0|transition-duration:\s*0/.test(line)) continue; // 禁动效回退

        let next = line;
        for (const [re, tok] of DUR_MAP) next = next.replace(re, tok);
        next = next.replace(EASE_RE, () => 'var(--ease-standard)');
        if (next !== line) fileCount++;
        lines[i] = next;
    }
    s = lines.join('\n');

    if (APPLY && s !== orig) writeFileSync(path, s);
    grandTotal += fileCount;
    console.log(`${f}: ${fileCount} 行含裸时长/曲线 ${APPLY && s !== orig ? '→ 已令牌化' : '(dry-run)'}`);
}

console.log(APPLY ? `\n共替换 ${grandTotal} 行。` : `\n共 ${grandTotal} 行待替换（加 --apply 执行）。`);
