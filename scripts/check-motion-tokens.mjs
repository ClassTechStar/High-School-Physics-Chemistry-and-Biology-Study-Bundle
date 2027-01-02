#!/usr/bin/env node
/**
 * check-motion-tokens.mjs — 自研 CSS 动效时长只允许令牌（T1.2）
 *
 * 守什么：style/platform/craft/responsive/theme-dark/global-search/liquid-glass
 * 等**自研** CSS 里，transition / animation / *-duration 声明的时长一律走
 * var(--anim-*) / var(--transition-*) / var(--md3-*) 令牌；唯一豁免是
 * prefers-reduced-motion 回退块的 0 / 0.01ms（禁动效语义）。
 *
 * 为什么：裸时长（0.3s×N 处）散落时"全局放慢一档"要改几十处且必然漏。
 * 令牌化后改 tokens.css 一处全局生效（Rin-UI appearanceSpeed 思路）。
 * MD3 文件（md3-tokens/md3-components）由 check:md3 既有规则管，本门禁不重复扫。
 *
 * 自检（verify-gate-tamper 流程）：往 style.css 注入 transition: color .3s
 * 必须变红——已人工验证（见 T1.2 提交说明）。
 */
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FILES = [
    'style.css', 'platform.css', 'craft.css', 'responsive.css',
    'theme-dark.css', 'global-search.css', 'liquid-glass.css',
];

// 合法时长来源：三类令牌 / 零值 / reduced-motion 回退
const ALLOWED = /(var\(--(anim|transition|md3)-[\w-]+\)|^0(?:ms|s)$|^0\.01ms$)/;
// 时长字面量：0.3s / .3s / 300ms（前导 \b 会漏掉 .3s 缩写——首版真实翻车案例）
const DURATION = /\d*\.?\d+m?s(?=[\s,;)]|$)/;

let fail = 0;
for (const f of FILES) {
    const path = resolve(ROOT, APP_DIR + '/css/' + f);
    let s;
    try {
        s = readFileSync(path, 'utf8');
    } catch {
        continue; // 文件不存在（未来删减）不报错
    }
    const lines = s.split('\n');
    // 深度跟踪状态机（首版用"置位不复位"的布尔，reduced-motion 块之后的
    // 整个文件都被跳过——注入末尾的违规行抓不到，tamper 自检抓出来的洞）
    let depth = 0;
    let rootStartDepth = -1;   // 进入 :root 时的深度
    let reducedStartDepth = -1; // 进入 reduced-motion 块时的深度
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];

        const opens = (line.match(/\{/g) || []).length;
        const closes = (line.match(/\}/g) || []).length;

        if (reducedStartDepth === -1 && /@media[^{]*prefers-reduced-motion/.test(line) && opens > 0) {
            reducedStartDepth = depth;
        }
        if (rootStartDepth === -1 && /^\s*:root\s*\{/.test(line)) {
            rootStartDepth = depth;
        }

        depth += opens - closes;

        // 退出检测（depth 回到进入时的值即出块）
        const inReduced = reducedStartDepth !== -1 && depth > reducedStartDepth;
        const inRoot = rootStartDepth !== -1 && depth > rootStartDepth;
        if (reducedStartDepth !== -1 && !inReduced) reducedStartDepth = -1;
        if (rootStartDepth !== -1 && !inRoot) rootStartDepth = -1;

        // reduced-motion 块内（禁动效回退）豁免
        if (inReduced) continue;
        // :root 内的令牌定义行豁免（--anim-* / --transition-* 本体）
        if (inRoot && /^\s*--[a-z-]+\s*:/.test(line)) continue;

        // 只看动效声明
        if (!/(transition|animation)[\w-]*\s*:/.test(line)) continue;

        // 提取时长字面量，逐个检查是否在豁免名单
        const m = line.match(DURATION);
        if (m && !ALLOWED.test(m[0])) {
            fail += 1;
            console.error(`  ✗ ${f}:${i + 1} 裸动效时长 "${m[0]}"（应走 var(--anim-*) / var(--transition-*)）`);
            console.error(`      ${line.trim().slice(0, 90)}`);
        }
    }
}

console.log(fail ? `\n结果: FAIL（${fail} 处裸时长）` : '\n结果: 自研 CSS 动效时长全部令牌化 PASS');
process.exit(fail ? 1 : 0);
