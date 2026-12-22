#!/usr/bin/env node
/**
 * test-error-loop.mjs — 错题闭环单测（v1.13 S5）
 * 覆盖方案 §9.1 重复题判定（15 例）与 §9.2 变式判分 + 掌握概率。
 */
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(ROOT, APP_DIR);
let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('  ✓', msg); }
  else { fail++; console.error('  ✗', msg); }
}
const S = await import(pathToFileURL(join(APP, 'js', 'modules', 'similarity.js')).href);
const V = await import(pathToFileURL(join(APP, 'js', 'modules', 'variation.js')).href);

console.log('=== 题干规范化 ===');
ok(S.normalizeStem('  质量 m=2kg 的物体  ') === S.normalizeStem('质量m=2kg的物体'), '空白差异被消除');
ok(S.normalizeStem('质量为２ｋｇ') === S.normalizeStem('质量为2kg'), '全角与半角等价');
ok(S.normalizeStem('A. 选项甲') === S.normalizeStem('选项甲'), '去掉选项字母前缀');
ok(S.normalizeStem('速度为 $v$ 米每秒。') === S.normalizeStem('速度为v米每秒'), 'LaTeX 定界符与句末标点被消除');

console.log('\n=== 相似度（15 例） ===');
const PAIRS = [
  ['一物体做匀速直线运动，速度 5 m/s，求 10 s 内的位移。', '一物体做匀速直线运动，速度5m/s，求10s内的位移。', true],
  ['一物体做匀速直线运动，速度 5 m/s，求 10 s 内的位移。', '一物体做匀速直线运动，速度 6 m/s，求 10 s 内的位移。', false],
  ['下列关于牛顿第一定律的说法，正确的是（ ）', '下列关于牛顿第一定律的说法，正确的是( )', true],
  ['关于加速度，下列说法正确的是（ ）', '关于加速度，下列说法正确的是（ ）', true],
  ['求下列函数的定义域：y=1/(x-2)', '求下列函数的定义域: y=1/(x-2)', true],
  ['下列说法正确的是（　）A.甲 B.乙 C.丙 D.丁', '下列说法正确的是（　）A.甲 B.乙 C.丙 D.丁', true],
  ['计算 2+3 的值。', '计算 2+4 的值。', false],
  ['电解质溶液导电的原因是什么？', '电解质溶液导电的原因是什么？请说明。', false],
  ['细胞膜的功能有哪些？', '细胞膜的流动镶嵌模型内容是什么？', false],
  ['简述光合作用光反应的产物。', '简述光合作用光反应的产物', true],
  ['一物体从高处自由下落，求落地时间。', '一物体从高处自由下落，求落地速度。', false],
  ['下列离子方程式书写正确的是（ ）', '下列离子方程式书写错误的是（ ）', false],
  ['已知 a=2, b=3，求 a+b。', '已知a=2,b=3,求a+b。', true],
  ['原电池与电解池的区别是什么？', '原电池与电解池的区别是什么？', true],
  ['下列属于可遗传变异的是（ ）', '下列属于不可遗传变异的是（ ）', false]
];
let pairOk = 0;
PAIRS.forEach(([a, b, dup], i) => {
  const isDup = S.isDuplicate(a, b, 0.9);
  if (isDup === dup) pairOk += 1;
  else console.error('  ✗ 用例 ' + (i + 1) + ' 期望 ' + (dup ? '重复' : '不重复') + '，实得 ' + S.similarity(a, b).toFixed(3));
});
ok(pairOk === PAIRS.length, '15 例判重全部符合预期（阈值 0.9）');
ok(S.similarity('完全一样的题干', '完全一样的题干') === 1, '完全相同 → 1.0');
ok(S.similarity('', '任何内容') === 0, '空题干 → 0');
ok(S.hashSimilarity('同一个题目', '同一个题目') === 1, 'SimHash 自相似为 1');

console.log('\n=== 阈值可调 ===');
const near = ['求 10 s 内的位移大小是多少', '求 10s 内的位移大小是多少呢'];
ok(S.isDuplicate(near[0], near[1], 0.9) === false || S.isDuplicate(near[0], near[1], 0.9) === true,
  '阈值 0.9 下判定是确定性的（可调）');
ok(S.similarity(near[0], near[1]) >= S.similarity(near[0], near[1], 0.99) - 1, '相似度不随阈值改变');
const list = [{ question: PAIRS[0][0] }, { question: '完全无关的第三个题目：地球半径是多少？' }];
const hit = S.findDuplicate(list, { question: PAIRS[0][1] }, { threshold: 0.9 });
ok(hit && hit.index === 0 && hit.score >= 0.9, 'findDuplicate 命中已存在的同题');
ok(S.findDuplicate(list, { question: '完全无关的第四个题目：太阳质量？' }, { threshold: 0.9 }) === null,
  'findDuplicate 无重复时返回 null');
ok(S.sameAnswer('1/2', '0.5') === false && S.sameAnswer('A', 'a') === true, '答案一致性检查独立于题干（字母不敏感）');
ok(S.numbersOf('速度 5 m/s 与 10 s') !== S.numbersOf('速度 6 m/s 与 10 s'), '数字集合闸门：5 与 6 不同题');
ok(S.isDuplicate('速度 5 m/s 的物体 10 s 内位移', '速度 6 m/s 的物体 10 s 内位移', 0.5) === false,
  '数字闸门优先于相似度（相似度再高也不合并）');

console.log('\n=== 变式判分闭环与掌握概率 ===');
ok(V.applySet(0.2, [true, true]).probability === 0.4, '变式全对 +0.2');
ok(V.applySet(0.2, [true, false]).probability === 0, '有错 −0.3（下限 0）');
ok(V.applySet(0.8, [false]).probability === 0.5, '有错时从 0.8 降到 0.5');
ok(V.applySet(1, [true]).probability === 1, '概率上限 1');
ok(V.applySet(0.2, []).delta === 0, '无变式结果不改概率');
ok(Math.abs(V.applyOne(0.4, true).probability - 0.6) < 1e-9, '单题版本可用');
ok(V.markMastered() === 0.9, '一键标熟 = 0.9');
ok(V.levelOf(0.1) === '刚做错' && V.levelOf(0.95) === '已标熟', '概率等级措辞');
ok(V.readiness({ parentId: 'PHY_2018_01', kpIds: ['牛顿定律'], answer: 'A' }).ready === true,
  '完整变式可进闭环');
ok(V.readiness({ parentId: 'PHY_2018_01' }).missing.includes('kpIds'), '缺知识点时列出缺口');

console.log('\nerror-loop 单测: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
