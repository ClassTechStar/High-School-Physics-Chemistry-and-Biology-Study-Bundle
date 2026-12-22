#!/usr/bin/env node
/**
 * test-judge-qtypes.mjs — 四类新题型判分单测（v1.13，方案 §10.4）
 * 数值 / 表达式 / 数轴 / 坐标图，各 ≥10 例；另测 classify / judgeQuestion 接线。
 */
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(ROOT, APP_DIR);
const M = await import(pathToFileURL(join(APP, 'js', 'modules', 'judge.js')).href);
const N = await import(pathToFileURL(join(APP, 'js', 'modules', 'judge-numeric.js')).href);
const E = await import(pathToFileURL(join(APP, 'js', 'modules', 'judge-expression.js')).href);
const L = await import(pathToFileURL(join(APP, 'js', 'modules', 'judge-numberline.js')).href);
const G = await import(pathToFileURL(join(APP, 'js', 'modules', 'judge-graph.js')).href);

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('  ✓', msg); }
  else { fail++; console.error('  ✗', msg); }
}

console.log('=== 数值输入（numeric） ===');
ok(N.judgeNumeric('3', { answer: 3, tolerance: { type: 'percent', value: 1 } }).correct, '整数精确命中');
ok(N.judgeNumeric('2.94', { answer: 3, tolerance: { type: 'percent', value: 2 } }).correct, '2% 容差内命中');
ok(!N.judgeNumeric('3.2', { answer: 3, tolerance: { type: 'percent', value: 1 } }).correct, '超出 1% 容差不命中');
ok(N.judgeNumeric('9.8 m/s^2', { answer: 9.8, unit: 'm/s^2', tolerance: 1 }).correct, '带单位 m/s^2 命中');
ok(!N.judgeNumeric('10 m/s', { answer: 10, unit: 'm/s^2', tolerance: 1 }).correct, '单位不符判错');
ok(N.judgeNumeric('10', { answer: 10, unit: 'm/s^2', tolerance: 1 }).correct, '未填单位默认不判错（unitRequired=false）');
ok(!N.judgeNumeric('10', { answer: 10, unit: 'm/s^2', unitRequired: true, tolerance: 1 }).correct, 'unitRequired=true 时缺单位判错');
ok(N.judgeNumeric('1/2', { answer: 0.5, tolerance: 1 }).correct, '分数写法 1/2 = 0.5');
ok(N.judgeNumeric('1,000', { answer: 1000, tolerance: 1 }).correct, '千分位逗号被识别');
ok(N.judgeNumeric('50%', { answer: 0.5, unit: '%', tolerance: 1 }).correct, '百分数 50% = 0.5');
ok(!N.judgeNumeric('abc', { answer: 3, tolerance: 1 }).correct, '非数字输入判错');
ok(N.judgeNumeric('0.30', { answer: 0.25, tolerance: { type: 'absolute', value: 0.1 } }).correct, '绝对容差命中');
ok(!N.judgeNumeric('0.36', { answer: 0.25, tolerance: { type: 'absolute', value: 0.1 } }).correct, '绝对容差外不命中');
ok(N.normalizeUnit('m·s-1') === 'm/s' && N.normalizeUnit('米/秒') === 'm/s', '单位别名归一');
ok(N.roundSignificant(3.14159, 4) === 3.142, '有效数字（展示用）');

console.log('\n=== 表达式（expression） ===');
ok(E.judgeExpression('x^2+2x+1', { answer: '(x+1)^2' }).correct, '展开式 ↔ 完全平方');
ok(E.judgeExpression('x^2-1', { answer: '(x-1)(x+1)' }).correct, '平方差分解');
ok(!E.judgeExpression('2x+3', { answer: '2x+4' }).correct, '差常数判错');
ok(E.judgeExpression('sin(x)^2+cos(x)^2', { answer: '1' }).correct, '三角恒等式（采样）');
ok(E.judgeExpression('x(x+1)', { answer: 'x^2+x' }).correct, '隐式乘法识别');
ok(E.judgeExpression('x/2', { answer: '0.5x' }).correct, '系数写法等价');
ok(E.judgeExpression('x(2x+2)', { answer: '2x^2+2x' }).correct, '提取公因式形式');
ok(E.judgeExpression('sqrt(4)', { answer: '2' }).correct, '常值表达式');
ok(!E.judgeExpression('x^2', { answer: 'x^3' }).correct, '幂次不同判错');
ok(E.judgeExpression('2(x+1)', { answer: '2x+2' }).correct, '括号展开');
ok(E.judgeExpression('随便写', { answer: 'x+1' }).reason !== 'ok', '含未知名字判错并给理由');
ok(E.judgeExpression('', { answer: 'x' }).reason === 'empty', '空输入判错');
ok(E.judgeExpression('(x+1)^2', { answer: 'x^2+2x+1', accept: ['(x+1)(x+1)'] }).correct, 'accept 列表参与判分');

console.log('\n=== 数轴（number_line） ===');
ok(L.judgeNumberLine('x>2', { answer: 'x>2' }).correct, '同一不等式');
ok(!L.judgeNumberLine('x>2', { answer: 'x≥2' }).correct, '开闭不同判错');
ok(L.judgeNumberLine('-1≤x<3', { answer: '-1≤x<3' }).correct, '双端开闭一致');
ok(L.judgeNumberLine('x≥2或x≤-1', { answer: 'x≤-1或x≥2' }).correct, '并集顺序无关');
ok(L.judgeNumberLine('2<x', { answer: 'x>2' }).correct, '左端写法等价');
ok(!L.judgeNumberLine('x<1或x>3', { answer: '1<x<3' }).correct, '补集不等于原区间');
ok(L.judgeNumberLine('x=2', { answer: 'x=2' }).correct, '单点解');
ok(L.judgeNumberLine('x≥2或x<2', { answer: [{ lo: -Infinity, hi: Infinity, loClosed: false, hiClosed: false }] }).correct, '并集覆盖全体实数');
ok(L.judgeNumberLine('0<x<1或1≤x<2', { answer: '0<x<2' }).correct, '首尾相接的区间合并');
ok(!L.judgeNumberLine('abc', { answer: 'x>1' }).correct, '无法解析判错');
ok(L.judgeNumberLine('x>=-2', { answer: 'x≥-2' }).correct, 'ASCII >= 与 ≥ 等价');
ok(!L.judgeNumberLine('-2≤x≤-1', { answer: '-2<x<-1' }).correct, '端点开闭严格比较');

console.log('\n=== 坐标图（coordinate_graph） ===');
ok(G.judgeGraph([{ kind: 'point', x: 2, y: 3 }], { answer: [{ kind: 'point', x: 2, y: 3 }] }).correct, '点精确命中');
ok(G.judgeGraph([{ kind: 'point', x: 2.03, y: 3 }], { answer: [{ kind: 'point', x: 2, y: 3 }], tolerance: 0.08 }).correct, '点在容差内');
ok(!G.judgeGraph([{ kind: 'point', x: 2.5, y: 3 }], { answer: [{ kind: 'point', x: 2, y: 3 }], tolerance: 0.08 }).correct, '点超出容差');
ok(!G.judgeGraph([{ kind: 'point', x: 2, y: 3 }, { kind: 'point', x: 1, y: 1 }], { answer: [{ kind: 'point', x: 2, y: 3 }] }).correct, '元素数量不符判错');
ok(G.judgeGraph([{ kind: 'line', a: 1, b: -1, c: 0 }], { answer: [{ kind: 'line', a: 1, b: -1, c: 0 }] }).correct, '同一条直线');
ok(G.judgeGraph([{ kind: 'line', a: 2, b: -2, c: 0 }], { answer: [{ kind: 'line', a: 1, b: -1, c: 0 }] }).correct, '同解方程（系数成比例）');
ok(!G.judgeGraph([{ kind: 'line', a: 1, b: -1, c: 1 }], { answer: [{ kind: 'line', a: 1, b: -1, c: 0 }] }).correct, '平行但偏移判错');
ok(!G.judgeGraph([{ kind: 'point', x: 0, y: 0 }], { answer: [{ kind: 'line', a: 1, b: -1, c: 0 }] }).correct, '类型不符判错');
ok(G.judgeGraph([{ kind: 'function', expr: 'x*x' }], { answer: [{ kind: 'function', expr: 'x^2' }] }).correct, '函数表达式等价');
ok(!G.judgeGraph([{ kind: 'function', expr: 'x^3' }], { answer: [{ kind: 'function', expr: 'x^2' }] }).correct, '不同函数判错');
ok(!G.judgeGraph([], { answer: [] }).correct, '空标准答案不给分');
ok(G.judgeGraph([{ kind: 'point', x: -1, y: 0.5 }], { answer: [{ kind: 'point', x: -1, y: 0.5 }], tolerance: 0.001 }).correct, '可覆盖容差');

console.log('\n=== classify / judgeQuestion 接线 ===');
ok(M.classifyQuestion({ qType: 'numeric', answer: 3, tolerance: 1 }) === 'numeric', '显式 qType 优先');
ok(M.classifyQuestion({ answer: 3, tolerance: 1 }) === 'numeric', '数值答案 + tolerance 推断为 numeric');
ok(M.classifyQuestion({ answer: 'x>2' }) === 'number_line', '不等式答案推断为 number_line');
ok(M.isAutoGradable({ qType: 'numeric', answer: 3 }), 'numeric 可自动判分');
ok(M.isAutoGradable({ qType: 'expression', answer: 'x+1' }), 'expression 可自动判分');
var r1 = M.judgeQuestion({ qType: 'numeric', answer: 6, tolerance: { type: 'percent', value: 1 } }, '6');
ok(r1.correct && r1.kind === 'numeric' && r1.auto === true, 'judgeQuestion 分发到 numeric');
var r2 = M.judgeQuestion({ qType: 'number_line', answer: 'x<3' }, 'x<3');
ok(r2.correct && r2.kind === 'number_line', 'judgeQuestion 分发到 number_line');
var r3 = M.judgeQuestion({ qType: 'coordinate_graph', answer: [{ kind: 'point', x: 1, y: 1 }] }, [{ kind: 'point', x: 1, y: 1 }]);
ok(r3.correct && r3.kindLabel === '坐标图题', 'judgeQuestion 分发到 coordinate_graph 且标签正确');

console.log('\njudge-qtypes 单测: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
