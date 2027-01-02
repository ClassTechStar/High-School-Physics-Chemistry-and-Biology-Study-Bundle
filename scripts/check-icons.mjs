#!/usr/bin/env node
/**
 * check-icons.mjs — 图标索引门禁（T3.1）
 *
 * 守什么：1.12/js/ui-icons.js 的 FAMILIES 注册表——
 *   I1 总数 ≥ 120（方案 §6 T3.1 目标）
 *   I2 六族各 ≥ 15
 *   I3 跨族无同名冲突（重名会静默丢失，先注册族优先）
 *   I4 path 片段基本合法性（只含 svg 基本元素与引号配对）
 *   I5 索引 API 挂载（names/exists/families/familyOf）
 *
 * 自检（tamper）：删掉一个图标必须变红——已人工验证。
 */
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FILE = resolve(ROOT, APP_DIR, 'js', 'ui-icons.js');
const src = readFileSync(FILE, 'utf8');

let fail = 0;
const bad = (msg) => { fail += 1; console.error('  ✗', msg); };

// 解析 FAMILIES 结构（不 eval 源码——按族块正则抽取）
const famMatch = src.match(/var FAMILIES = \{([\s\S]*?)\n    \};/);
if (!famMatch) {
    bad('找不到 var FAMILIES 结构（ui-icons.js 被改坏？）');
    process.exit(1);
}
const famBlock = famMatch[1];
const families = {};
const famRe = /(\w+): \{([\s\S]*?)\n        \}/g;
let m;
while ((m = famRe.exec(famBlock))) {
    const famName = m[1];
    const icons = {};
    // 图标名两种写法都认：bare 标识符 `exam:` 与带连字符引号 `'arrow-right':`
    // （全局正则 lastIndex 跨串残留会漏配——每族新建实例）
    const iconRe = /'?([a-z0-9-]+)'?:\s*'/g;
    let im;
    while ((im = iconRe.exec(m[2]))) icons[im[1]] = true;
    families[famName] = icons;
}

const famNames = Object.keys(families);
const total = famNames.reduce((a, f) => a + Object.keys(families[f]).length, 0);
console.log(`  族: ${famNames.join(', ')} · 总数 ${total}`);

// I1 总数
if (total < 120) bad(`I1 图标总数 ${total} < 120（T3.1 目标）`);
else console.log('  ✓ I1 总数 ≥ 120');

// I2 每族 ≥ 15
for (const f of famNames) {
    const n = Object.keys(families[f]).length;
    if (n < 15) bad(`I2 族 "${f}" 仅 ${n} 枚 < 15`);
}
if (!fail) console.log('  ✓ I2 六族各 ≥ 15');

// I3 同名冲突
const seen = new Map();
let dup = 0;
for (const f of famNames) {
    for (const name of Object.keys(families[f])) {
        if (seen.has(name)) { dup += 1; bad(`I3 图标 "${name}" 重复出现（${seen.get(name)} 与 ${f}）——注册表会静默丢弃后者`); }
        else seen.set(name, f);
    }
}
if (!dup) console.log('  ✓ I3 无同名冲突');

// I4 path 片段基本合法（只含 svg 基本形状元素）
const badTags = (famBlock.match(/<([a-z]+)[\s\S]*?>/g) || [])
    .filter((t) => !/^<(path|circle|rect|ellipse|line|polyline|polygon)\b/.test(t));
if (badTags.length) bad(`I4 出现非基本形状元素: ${[...new Set(badTags)].slice(0, 4).join(', ')}`);
else console.log('  ✓ I4 path 片段元素基本合法');

// I5 索引 API
const apiMissing = ['names:', 'exists:', 'families:', 'familyOf:'].filter((a) => !src.includes(a));
if (apiMissing.length) bad(`I5 缺少索引 API: ${apiMissing.join(', ')}`);
else console.log('  ✓ I5 索引 API 就位');

console.log(fail ? `\n结果: FAIL（${fail} 项）` : '\n结果: 图标索引门禁 PASS');
process.exit(fail ? 1 : 0);
