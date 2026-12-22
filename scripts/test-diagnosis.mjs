#!/usr/bin/env node
/**
 * test-diagnosis.mjs — 两题规则诊断单测（v1.13 S2，方案 §7.1/§19 S2）
 * 覆盖：四态、两题上限、二错回溯、路径稳定、预算、三列汇总。
 */
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(ROOT, APP_DIR);
let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('  ✓', msg); }
  else { fail++; console.error('  ✗', msg); }
}
function load(subject) {
  return JSON.parse(readFileSync(join(APP, 'data', subject, 'knowledge.json'), 'utf8'));
}
const D = await import(pathToFileURL(join(APP, 'js', 'modules', 'diagnosis.js')).href);
const G = await import(pathToFileURL(join(APP, 'js', 'modules', 'prereq-graph.js')).href);
const idx = G.buildIndex(load('physics'));

console.log('=== 状态机：两题规则 ===');
let st = D.initState();
ok(D.nextQuestion(st, 'motion').phase === 1, '首题 phase=1');
let r = D.applyAnswer(st, 'motion', true);
ok(r.status === 'mastered' && r.decided, '首题答对 → 已掌握');
ok(D.nextQuestion(st, 'motion') === null, '已掌握后不再出题');

st = D.initState();
D.applyAnswer(st, 'uniform-acceleration', false);
ok(D.statusOf(st, 'uniform-acceleration') === 'unknown', '首题答错仍为未测（还要再问一题）');
ok(D.nextQuestion(st, 'uniform-acceleration').phase === 2, '首错后追问第二题');
r = D.applyAnswer(st, 'uniform-acceleration', true);
ok(r.status === 'shaky', '首错 + 二对 → 不稳');
ok(D.nextQuestion(st, 'uniform-acceleration') === null, '每点最多 2 题');

st = D.initState();
D.applyAnswer(st, 'electric-field', false);
r = D.applyAnswer(st, 'electric-field', false);
ok(r.status === 'weak', '首错 + 二错 → 薄弱');
ok(st.budget.used === 2, '预算 used 随作答累加');

console.log('\n=== 回溯与路径 ===');
st = D.initState();
D.applyAnswer(st, 'collision', false);
D.applyAnswer(st, 'collision', false);
const back = D.backtrack(st, 'collision', idx);
ok(back.length > 0, '薄弱点可回溯出待补先修');
ok(back.includes('momentum-conservation'), '回溯沿 hard 先修找到动量守恒');
ok(!back.includes('collision'), '回溯不含自身');
const hardSet = new Set(G.ancestorsOf(idx, 'collision', { hardOnly: true }));
const firstSoftOnly = back.findIndex((id) => !hardSet.has(id));
const lastHard = back.map((id) => hardSet.has(id)).lastIndexOf(true);
ok(firstSoftOnly === -1 || lastHard < firstSoftOnly, '回溯把 hard 先修整体排在 soft-only 之前');
ok(D.backtrack(D.initState(), 'collision', idx).length === 0, '未判定薄弱时不回溯');

st = D.initState();
D.applyAnswer(st, 'work-power', true);
D.applyAnswer(st, 'kinetic-theorem', false);
D.applyAnswer(st, 'kinetic-theorem', false);
const path = D.planPath(st, idx, ['kinetic-theorem']);
ok(path.length > 0 && path.indexOf('work-power') === -1, '已掌握的先修不进路径（可跳过）');
ok(path.every((id) => idx.parents.has(id)), '路径节点都来自先修图');

const pathSet = new Set(path);
let pathOrderOk = true;
for (const id of path) {
  for (const e of idx.parents.get(id) || []) {
    if (pathSet.has(e.id) && path.indexOf(e.id) > path.indexOf(id)) pathOrderOk = false;
  }
}
ok(pathOrderOk, '路径按拓扑序（先修在前）');

function replay() {
  const s = D.initState();
  D.applyAnswer(s, 'forces', false);
  D.applyAnswer(s, 'forces', false);
  D.applyAnswer(s, 'newton-laws', true);
  D.applyAnswer(s, 'circular-motion', false);
  D.applyAnswer(s, 'circular-motion', false);
  return s;
}
ok(JSON.stringify(D.planPath(replay(), idx)) === JSON.stringify(D.planPath(replay(), idx)),
  '同样作答 → 同样路径（黄金用例）');

console.log('\n=== 预算与汇总 ===');
ok(D.budgetFor('topic', 1) === 8, '单点预算 8 题');
ok(D.budgetFor('chapter', 12) === 24, '整章预算 = 专题数 × 2（并在 20–60 内）');
ok(D.budgetFor('chapter', 50) === 60, '整章预算上限 60');
st = D.initState();
D.setBudget(st, 2);
ok(D.canAsk(st), '未到上限可继续出题');
D.applyAnswer(st, 'motion', true);
D.applyAnswer(st, 'forces', true);
ok(!D.canAsk(st), '到预算上限后停止出题');

st = D.initState();
D.applyAnswer(st, 'motion', true);
D.applyAnswer(st, 'forces', false);
D.applyAnswer(st, 'forces', false);
D.applyAnswer(st, 'energy', true);
const sum = D.summarize(st);
ok(sum.mastered.length === 3 || sum.mastered.length === 2, '三列汇总：已掌握集合正确');
ok(sum.weak.length === 1 && sum.shaky.length === 0, '薄弱/不稳分列');
ok(D.summarize(st, ['motion', 'nowhere']).unknown.length === 1, '未测专题进「未测」列');
ok(D.STATUS_ZH.unknown === '未测', '未测的中文口径（不等于不会）');
const round = JSON.parse(JSON.stringify(st));
ok(round.topics.forces.status === 'weak', '状态可 JSON 序列化（可存本地）');

console.log('\ndiagnosis 单测: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
