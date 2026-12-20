#!/usr/bin/env node
/**
 * check-achievements.mjs — 成就声明式阈值表门禁（v1.12 S6/T6.1）
 *
 * 优化方案 §2.3 第 23 条「声明式成就表」与 §12「成就文案禁『学霸/天才』类词」。
 * 这里把两条要求固化成可回归的断言：
 *   1. 成就表是**声明式**的：表里不写 check 函数，只写 metric + goal；
 *   2. 每条成就的 metric 必须真实存在于 gatherStats() 的统计字段里；
 *   3. id 唯一、字段齐全；
 *   4. 名称/描述不含标签化称呼。
 *
 * 退出码：0 = 通过；1 = 有断言失败。
 */
import { readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, APP_DIR, 'js', 'gamification-system.js');
const src = readFileSync(SRC, 'utf8');

const problems = [];
const fail = (m) => problems.push(m);
const ok = (cond, m) => console.log((cond ? '  \u2713 ' : '  \u2717 ') + m);

/* ── 1. 抽取 ACHIEVEMENTS 表 ── */
const tableMatch = src.match(/var ACHIEVEMENTS = \[([\s\S]*?)\n    \];/);
if (!tableMatch) {
    console.error('  \u2717 找不到 ACHIEVEMENTS 表');
    process.exit(1);
}
const body = tableMatch[1];
const entries = [];
const entryRe = /\{ id: '([^']+)',[\s\S]*?\}/g;
let m;
while ((m = entryRe.exec(body)) !== null) entries.push(m[0]);

console.log('=== 声明式成就表 ===');
ok(entries.length > 0, '解析到 ' + entries.length + ' 条成就');

/* ── 2. 表里不得再有 check 函数 ── */
ok(!/check:\s*function/.test(body), '表内不再写 check 函数（纯数据声明）');

/* ── 3. 字段齐全 ── */
const REQUIRED = ['id', 'cat', 'icon', 'name', 'desc', 'goal', 'score', 'metric'];
let missing = [];
for (const e of entries) {
    for (const f of REQUIRED) {
        if (!new RegExp('\\b' + f + ':').test(e)) missing.push(f);
    }
}
ok(missing.length === 0, missing.length === 0 ? '每条成就字段齐全（' + REQUIRED.join('/') + '）' : '缺字段: ' + missing.slice(0, 5).join(','));

/* ── 4. metric 必须真实存在 ── */
const statsBlock = src.match(/var stats = \{([\s\S]*?)\n        \};/);
if (!statsBlock) {
    fail('找不到 gatherStats() 的统计字段块');
} else {
    const statFields = new Set([...statsBlock[1].matchAll(/^\s*([A-Za-z_][A-Za-z0-9_]*):/gm)].map((x) => x[1]));
    const badMetrics = [];
    for (const e of entries) {
        const mm = e.match(/metric: '([^']+)'/);
        if (!mm) { badMetrics.push('(缺 metric)'); continue; }
        if (!statFields.has(mm[1])) badMetrics.push(mm[1]);
    }
    ok(badMetrics.length === 0,
        badMetrics.length === 0
            ? '全部 metric 命中 gatherStats() 字段（' + statFields.size + ' 个可用指标）'
            : 'metric 不存在: ' + badMetrics.join(', '));
}

/* ── 5. id 唯一 ── */
const ids = [...body.matchAll(/id: '([^']+)'/g)].map((x) => x[1]);
ok(new Set(ids).size === ids.length, '成就 id 唯一（' + ids.length + ' 条）');

/* ── 6. 文案禁用标签化称呼 ── */
const BANNED = ['学霸', '天才', '神童', '天才少年', '学神'];
const hits = [];
for (const e of entries) {
    const name = (e.match(/name: '([^']*)'/) || [])[1] || '';
    const desc = (e.match(/desc: '([^']*)'/) || [])[1] || '';
    for (const w of BANNED) {
        if (name.includes(w) || desc.includes(w)) hits.push(name + '(' + w + ')');
    }
}
ok(hits.length === 0, hits.length === 0 ? '成就文案无「学霸/天才」类标签化称呼' : '命中禁用词: ' + hits.join(', '));

/* ── 7. 展示总数与实际条数一致 ── */
const counter = src.match(/\/(\d+)<\/span>/);
if (counter) {
    ok(Number(counter[1]) === entries.length,
        '界面展示总数 ' + counter[1] + ' 与实际成就条数 ' + entries.length + ' 一致');
} else {
    fail('找不到成就总数的展示文本');
}

if (problems.length) {
    for (const p of problems) console.error('  \u2717 ' + p);
    console.error('check:achievements 失败：' + problems.length + ' 项断言未通过');
    process.exit(1);
}
console.log('\ncheck:achievements 通过');
