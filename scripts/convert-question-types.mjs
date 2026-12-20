#!/usr/bin/env node
/**
 * convert-question-types.mjs — 老题补 v2 题型字段（T1.2）
 *
 * 优化方案 §5.2「转换策略（不改动原题）」：只**新增** qType（及必要的 judgeMode），
 * 绝不改动任何既有字段的值。转换是幂等的：已带 qType 的题跳过。
 *
 * 转换规则（按题目 type 与形状判定，命中即转）：
 *   · 填空题（数学 38 道）            → qType = 'fill'，规范化精确判
 *   · 语法填空（英语 27 道）          → qType = 'fill'，空在 passage 里，同样规范化判
 *   · 短文改错（英语 23 道）          → qType = 'fill' + judgeMode = 'corrections'
 *
 * 用法:
 *   node scripts/convert-question-types.mjs            # 实际写入
 *   node scripts/convert-question-types.mjs --dry-run  # 只报告不写
 *   node scripts/convert-question-types.mjs --check    # 校验已转换（不改文件），不一致退出 1
 *
 * 文件格式：题库 JSON 是 JSON.stringify(obj, null, 2) + CRLF。本脚本按同一格式写回，
 * 保证 diff 只有新增的几行。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { EXAM_SUBJECTS } from './lib/exam-bank.mjs';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(ROOT, APP_DIR);
const JUDGE = await import(pathToFileURL(join(APP, 'js', 'modules', 'judge.js')).href);

const dryRun = process.argv.includes('--dry-run');
const checkOnly = process.argv.includes('--check');

/** 判定这道题应该转成什么 v2 题型；返回 null 表示不转换。 */
export function targetFor(q) {
    const type = String(q.type || '');
    const answer = q.answer == null ? '' : String(q.answer);

    // 短文改错：答案形如 "them -> it; that -> what"，可判定为「改错题」
    if (type.includes('改错')) {
        const corrections = JUDGE.parseCorrections(answer);
        if (!corrections.length) return null;
        return { qType: 'fill', judgeMode: 'corrections' };
    }

    // 填空题 / 语法填空：答案短且有空格标记。
    // 必须排除「有选项」的填空族题型（英语完形填空 29 道是四选一选择题，
    // 转成 fill 会把「比字母」误换成「比答案文本」，直接判错）。
    if (type.includes('填空')) {
        if (JUDGE.choiceList(q).length >= 2) return null;
        const blanks = JUDGE.countBlanks(q.question) + JUDGE.countBlanks(q.passage);
        if (blanks < 1) return null;
        if (answer.length > 60) return null;
        return { qType: 'fill' };
    }

    return null;
}

/** 给题对象补 v2 字段（返回实际新增的字段数）。 */
function applyTarget(q, target) {
    let n = 0;
    if (q.qType !== target.qType) { q.qType = target.qType; n += 1; }
    if (target.judgeMode && q.judgeMode !== target.judgeMode) { q.judgeMode = target.judgeMode; n += 1; }
    return n;
}

/** 序列化：与题库既有格式一致（2 空格缩进 + CRLF + 末尾换行）。 */
export function serialize(node) {
    return JSON.stringify(node, null, 2).replace(/\n/g, '\r\n') + '\r\n';
}

let totalAdded = 0;
let totalChecked = 0;
const skipped = [];

for (const subject of EXAM_SUBJECTS) {
    const rel = join(APP, 'data', 'exam', subject + '.json');
    const raw = readFileSync(rel, 'utf8');
    const node = JSON.parse(raw);
    const list = node.questions || [];
    let added = 0;

    for (const q of list) {
        if (q.qType) { totalChecked += 1; continue; }
        const target = targetFor(q);
        if (!target) {
            // 只报告「本来该转但条件不满足」的题；选择题不属于转换范围，不打扰
            const t = String(q.type || '');
            if (t.includes('填空') || t.includes('改错')) skipped.push(subject + '/' + q.id + ' (' + t + ')');
            continue;
        }
        added += applyTarget(q, target);
    }

    totalAdded += added;
    if (added > 0) {
        console.log('  ' + subject + ': 新增 v2 字段 ' + added + ' 处');
        if (!dryRun && !checkOnly) writeFileSync(rel, serialize(node), 'utf8');
    }
}

console.log('\n转换统计：新增 ' + totalAdded + ' 处，已有 qType 跳过 ' + totalChecked + ' 题');
if (skipped.length) {
    console.log('未转换 ' + skipped.length + ' 题（形状不满足判定条件，保持原状）：');
    for (const s of skipped.slice(0, 12)) console.log('  · ' + s);
    if (skipped.length > 12) console.log('  … 其余 ' + (skipped.length - 12) + ' 题见 --dry-run 完整列表');
}
if (checkOnly && totalAdded > 0) {
    console.error('\ncheck 模式：仍有 ' + totalAdded + ' 处未转换');
    process.exit(1);
}
if (dryRun) console.log('\n(--dry-run，未写入文件)');
