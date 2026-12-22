#!/usr/bin/env node
/**
 * check-graph.mjs — 先修图门禁（v1.13 S1，方案 §6.4）
 *
 * 断言：
 *   G1 三科（物理/化学/生物）先修覆盖率 ≥ 60%（有先修的专题 / 全部专题）
 *   G2 每科 hard 边 ≥ 30 条（方案 S1 的「每科 30–60 条」下限）
 *   G3 全图无环、无自环
 *   G4 每科最长先修链 ≥ 2 层（否则图谱只是并列节点）
 * 报告项（不失败）：数学/语文/英语的边数 —— 方案 §20 说明先做物化生必修部分。
 */
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(ROOT, APP_DIR);
const G = await import(pathToFileURL(join(APP, 'js', 'modules', 'prereq-graph.js')).href);

const SUBJECTS = [
  { key: 'physics', zh: '物理', strict: true },
  { key: 'chemistry', zh: '化学', strict: true },
  { key: 'biology', zh: '生物', strict: true },
  { key: 'math', zh: '数学', strict: false },
  { key: 'chinese', zh: '语文', strict: false },
  { key: 'english', zh: '英语', strict: false }
];

let fail = 0;
function ok(cond, msg) {
  if (cond) console.log('  ✓', msg);
  else { fail += 1; console.error('  ✗', msg); }
}

console.log('=== 先修图门禁 ===');
for (const s of SUBJECTS) {
  const data = JSON.parse(readFileSync(join(APP, 'data', s.key, 'knowledge.json'), 'utf8'));
  const idx = G.buildIndex(data);
  const st = G.coverageStats(idx);
  const cycles = G.detectCycles(idx);
  const tag = s.zh + '（' + s.key + '）';
  console.log('  [统计] ' + tag + '：专题 ' + st.total + '，有先修 ' + st.withPrereq
    + '（' + Math.round(st.coverage * 100) + '%），hard ' + st.hard + '，soft ' + st.soft
    + '，最长链 ' + st.maxLayer + ' 层' + (s.strict ? '' : '（报告项）'));
  ok(cycles.length === 0, tag + ' 先修图无环');
  if (s.strict) {
    ok(st.coverage >= 0.6, tag + ' 先修覆盖率 ≥ 60%');
    ok(st.hard >= 30, tag + ' hard 边 ≥ 30 条');
    ok(st.maxLayer >= 2, tag + ' 最长先修链 ≥ 2 层');
  }
}

console.log('\n结果: ' + (fail ? 'FAIL（' + fail + ' 项）' : 'PASS'));
process.exit(fail ? 1 : 0);
