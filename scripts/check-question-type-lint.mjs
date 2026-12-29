#!/usr/bin/env node
/**
 * check-question-type-lint.mjs — 题型 linter（v1.13，方案 §10.3）
 *
 * 每种题型一条 lint，缺一条就打红：
 *   numeric          必须有 tolerance；unit 若给必须非空
 *   expression       accept 至少 2 个等价形式（answer 本身可算 1 个，accept 至少 1 条不同写法）
 *   number_line      区间端点必须是有限数字或 ±Infinity；字符串能被 judge-numberline 解析
 *   coordinate_graph 元素 kind 合法；point/line 的数字齐全
 *
 * 用法：node scripts/check-question-type-lint.mjs
 */
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(ROOT, APP_DIR);
const SUBJECTS = ['physics', 'chemistry', 'biology', 'math', 'chinese', 'english'];
const L = await import(pathToFileURL(join(APP, 'js', 'modules', 'judge-numberline.js')).href);
const T = await import(pathToFileURL(join(APP, 'js', 'modules', 'tag-vocab.js')).href);
const TAG_VOCAB = JSON.parse(readFileSync(join(APP, 'data', 'tag-vocabulary.json'), 'utf8'));

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.error('  ✗', m); } };

const counts = { numeric: 0, expression: 0, number_line: 0, coordinate_graph: 0 };
const problems = [];

for (const subject of SUBJECTS) {
  const bank = JSON.parse(readFileSync(join(APP, 'data', 'exam', subject + '.json'), 'utf8'));
  for (const q of bank.questions || []) {
    if (q.tags != null) {
      const tres = T.validateTags(q.tags, TAG_VOCAB);
      if (!tres.ok) problems.push(subject + '/' + q.id + ': tags 含闭集外标签 ' + tres.invalid.join(','));
    }
    const t = String(q.qType || '');
    if (!(t in counts)) continue;
    counts[t] += 1;
    const tag = subject + '/' + q.id;
    if (t === 'numeric') {
      if (q.tolerance == null) problems.push(tag + ': numeric 缺 tolerance');
      if (q.unit != null && !String(q.unit).trim()) problems.push(tag + ': unit 为空字符串');
    } else if (t === 'expression') {
      const accept = Array.isArray(q.accept) ? q.accept : [];
      if (accept.length < 2) problems.push(tag + ': expression 的 accept 少于 2 个等价形式（当前 ' + accept.length + '）');
    } else if (t === 'number_line') {
      if (typeof q.answer === 'string') {
        const parsed = L.parseSet(q.answer);
        if (!parsed || parsed.error) problems.push(tag + ': number_line answer 无法解析（' + (parsed && parsed.error) + '）');
        else {
          for (const iv of parsed.intervals) {
            if (!isFinite(iv.lo) && iv.lo !== -Infinity) problems.push(tag + ': 区间左端点非法');
            if (!isFinite(iv.hi) && iv.hi !== Infinity) problems.push(tag + ': 区间右端点非法');
          }
        }
      } else if (!Array.isArray(q.answer) || !q.answer.length) {
        problems.push(tag + ': number_line answer 形态不合法');
      }
    } else if (t === 'coordinate_graph') {
      for (const item of Array.isArray(q.answer) ? q.answer : []) {
        if (item.kind === 'point' && (!isFinite(item.x) || !isFinite(item.y))) problems.push(tag + ': point 坐标非法');
        if (item.kind === 'line' && [item.a, item.b, item.c].some((v) => !isFinite(v))) problems.push(tag + ': line 系数非法');
        if (item.kind === 'function' && !String(item.expr || '').trim()) problems.push(tag + ': function 缺 expr');
      }
    }
  }
}

console.log('=== 题型 linter（lint:qtype） ===');
console.log('  题量：' + Object.entries(counts).map(([k, v]) => k + '=' + v).join(' '));
ok(counts.numeric >= 1, '数值题存在且字段齐全');
ok(counts.expression >= 1, '表达式题存在且 accept ≥2');
ok(counts.number_line >= 1, '数轴题存在');
ok(counts.coordinate_graph >= 1, '坐标图题存在');
ok(problems.length === 0, '每种题型 lint 无违规' + (problems.length ? '（' + problems.length + ' 项）' : ''));
for (const p of problems.slice(0, 20)) console.error('    ' + p);

console.log('\nlint:qtype: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
