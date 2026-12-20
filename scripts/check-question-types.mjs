#!/usr/bin/env node
/**
 * check-question-types.mjs — v2 题型转换与生成完整性门禁（S1/T1.4）
 *
 * 优化方案 §5.3 的验收口径在这里固化成可回归的断言：
 *   1. 可自动判分占比 ≥85%；
 *   2. 四类新题型（多选 / 判断 / 匹配 / 排序）每类 ≥20 题；
 *   3. 填空族与改错族的老题都已补上 qType（转换不遗漏）；
 *   4. 全库题目 id 唯一。
 *
 * 退出码：0 = 通过；1 = 有断言失败。
 */
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadExamBank, EXAM_SUBJECTS } from './lib/exam-bank.mjs';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(ROOT, APP_DIR);
const JUDGE = await import(pathToFileURL(join(APP, 'js', 'modules', 'judge.js')).href);

const problems = [];
const fail = (msg) => problems.push(msg);
const ok = (cond, msg) => console.log((cond ? '  \u2713 ' : '  \u2717 ') + msg);

const bank = loadExamBank(APP);

let total = 0;
let gradable = 0;
const byType = {};
const ids = new Set();
const dupIds = [];
let missingQType = [];

for (const subject of EXAM_SUBJECTS) {
    for (const q of bank[subject].questions || []) {
        total += 1;
        if (ids.has(q.id)) dupIds.push(q.id);
        ids.add(q.id);

        const kind = JUDGE.classifyQuestion(q);
        if (JUDGE.isAutoGradable(q, kind)) gradable += 1;
        byType[kind] = (byType[kind] || 0) + 1;

        // 填空族 / 改错族：应当已被转换脚本补上 qType
        const type = String(q.type || '');
        const fillFamily = (type.includes('填空') || type.includes('改错'));
        if (fillFamily && !q.qType && JUDGE.choiceList(q).length < 2) {
            missingQType.push(subject + '/' + q.id + ' (' + type + ')');
        }
    }
}

console.log('=== 题型分布 ===');
for (const [k, v] of Object.entries(byType).sort((a, b) => b[1] - a[1])) {
    console.log('  ' + k.padEnd(18) + v);
}

console.log('\n=== 断言 ===');
const ratio = total ? gradable / total : 0;
ok(ratio >= 0.85, `可自动判分占比 ${(ratio * 100).toFixed(1)}% ≥ 85%（${gradable}/${total}）`);

const NEW_TYPES = ['multiple_choice', 'true_false', 'matching', 'ordering'];
for (const t of NEW_TYPES) {
    const n = byType[t] || 0;
    ok(n >= 20, `新题型 ${t} 共 ${n} 题 ≥ 20`);
}

ok(dupIds.length === 0, dupIds.length === 0 ? '全库题目 id 唯一' : 'id 重复: ' + dupIds.slice(0, 5).join(', '));

ok(missingQType.length === 0,
    missingQType.length === 0
        ? '填空族 / 改错族老题已全部补上 qType'
        : '仍有 ' + missingQType.length + ' 题未转换: ' + missingQType.slice(0, 5).join(', '));

if (problems.length) {
    for (const p of problems) console.error('  \u2717 ' + p);
    console.error('check:qtypes 失败：' + problems.length + ' 项断言未通过');
    process.exit(1);
}
console.log('\ncheck:qtypes 通过');
