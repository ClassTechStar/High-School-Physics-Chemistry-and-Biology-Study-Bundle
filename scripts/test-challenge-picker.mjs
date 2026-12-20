#!/usr/bin/env node
/**
 * test-challenge-picker.mjs — 随机挑战抽题内核单测（v1.12 S2 / T2.1）
 * 直接 import 1.12/js/modules/challenge-picker.js（ESM 纯函数）。
 */
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, APP_DIR, 'js', 'modules', 'challenge-picker.js');
const P = await import(pathToFileURL(SRC).href);

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('  ✓', msg); }
  else { fail++; console.error('  ✗', msg); }
}

const NOW = Date.now();

function mk(id, kind, kps, subject) {
  return { id: id, kind: kind, subject: subject || 'physics', knowledgePoints: kps || [] };
}

/* ───────── 题型白名单 ───────── */
console.log('=== CHALLENGE_TYPES ===');
ok(P.CHALLENGE_TYPES.length === 5, '挑战题型共 5 类');
ok(P.CHALLENGE_TYPES.indexOf('single_choice') !== -1
  && P.CHALLENGE_TYPES.indexOf('multiple_choice') !== -1
  && P.CHALLENGE_TYPES.indexOf('true_false') !== -1
  && P.CHALLENGE_TYPES.indexOf('matching') !== -1
  && P.CHALLENGE_TYPES.indexOf('ordering') !== -1, '五类可自动判分题型齐备');
ok(P.CHALLENGE_TYPES.indexOf('subjective') === -1, '主观题不进挑战池');
ok(P.CHALLENGE_TYPES.indexOf('fill') === -1, '填空题不进挑战池（需要文本输入，不适合快节奏挑战）');

/* ───────── 薄弱权重 ───────── */
console.log('\n=== weaknessWeights ===');
const recs = {
  'physics::牛顿定律': { attempts: 10, correct: 10, lastAt: NOW },
  'physics::电磁感应': { attempts: 10, correct: 1, lastAt: NOW },
  'physics::未练过': { attempts: 0, correct: 0, lastAt: 0 }
};
const w = P.weaknessWeights(recs, NOW);
ok(w['physics::牛顿定律'] < 1, '已掌握的知识点权重 < 1');
ok(w['physics::电磁感应'] > w['physics::牛顿定律'], '薄弱的知识点权重大于已掌握');
ok(w['physics::未练过'] > w['physics::电磁感应'], '未练过的知识点权重最高');
ok(P.weaknessWeights(null, NOW) && Object.keys(P.weaknessWeights(null, NOW)).length === 0, '空记录返回空权重表');

/* ───────── 单题权重 ───────── */
console.log('\n=== questionWeight ===');
ok(P.questionWeight(mk('a', 'single_choice', ['牛顿定律']), w) > 1, '命中薄弱知识点时权重 > 基准');
ok(P.questionWeight(mk('a', 'single_choice', ['无关考点']), w) === 1, '未命中时权重 = 基准 1');
ok(P.questionWeight(mk('a', 'single_choice', []), w) === 1, '无考点时权重 = 基准 1');

/* ───────── 抽题 ───────── */
console.log('\n=== pickChallenge ===');
const pool = [];
for (let i = 0; i < 30; i++) pool.push(mk('q' + i, 'single_choice', ['牛顿定律']));
pool.push(mk('s1', 'subjective', ['x']));

let picked = P.pickChallenge(pool, { count: 10, rnd: () => 0.5 });
ok(picked.length === 10, '抽到 10 题');
ok(picked.every(q => q.kind !== 'subjective'), '主观题被排除');
ok(new Set(picked.map(q => q.id)).size === 10, '同一局不重复');

picked = P.pickChallenge(pool, { count: 999, rnd: () => 0.5 });
ok(picked.length === 30, '题量超过候选数时返回全部候选');

ok(P.pickChallenge([], { count: 10 }).length === 0, '空候选池返回空数组');
ok(P.pickChallenge(null, { count: 10 }).length === 0, 'null 候选池返回空数组');

// 曝光上限
const expo = { q0: 9, q1: 9, q2: 9 };
picked = P.pickChallenge(pool, { count: 10, exposures: expo, maxExposure: 3, rnd: () => 0.5 });
ok(!picked.some(q => ['q0', 'q1', 'q2'].indexOf(q.id) !== -1), '超过曝光上限的题被剔除');

// 候选不足时放宽曝光上限（宁可重复也不让一局开不出来）
const small = [mk('a', 'single_choice', []), mk('b', 'single_choice', [])];
picked = P.pickChallenge(small, { count: 5, exposures: { a: 99, b: 99 }, maxExposure: 1, rnd: () => 0.5 });
ok(picked.length === 2, '候选不足时放宽曝光上限');

// 题型白名单可覆盖
const onlyTf = [mk('t1', 'true_false', []), mk('s2', 'single_choice', [])];
picked = P.pickChallenge(onlyTf, { count: 5, types: ['true_false'], rnd: () => 0.5 });
ok(picked.length === 1 && picked[0].kind === 'true_false', 'types 可限定只抽指定题型');

// 随机源可复现
const a1 = P.pickChallenge(pool, { count: 5, rnd: (() => { let s = 1; return () => (s = (s * 9301 + 49297) % 233280) / 233280; })() }).map(q => q.id).join(',');
const a2 = P.pickChallenge(pool, { count: 5, rnd: (() => { let s = 1; return () => (s = (s * 9301 + 49297) % 233280) / 233280; })() }).map(q => q.id).join(',');
ok(a1 === a2, '同一随机源结果可复现');

// 薄弱加权：薄弱考点更容易被抽中
const weakPool = [];
for (let i = 0; i < 20; i++) weakPool.push(mk('strong' + i, 'single_choice', ['牛顿定律']));
for (let i = 0; i < 20; i++) weakPool.push(mk('weak' + i, 'single_choice', ['电磁感应']));
const weakW = { 'physics::电磁感应': 5 };
let weakHits = 0;
for (let t = 0; t < 40; t++) {
  const res = P.pickChallenge(weakPool, { count: 10, weights: weakW, rnd: () => 0.5 });
  weakHits += res.filter(q => q.id.indexOf('weak') === 0).length;
}
ok(weakHits > 200, '薄弱知识点被抽中的次数明显更多（40 局共 400 题，薄弱命中 ' + weakHits + '）');

console.log('\nchallenge-picker 单测: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
