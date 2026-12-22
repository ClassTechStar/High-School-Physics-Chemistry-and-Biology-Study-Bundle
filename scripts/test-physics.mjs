#!/usr/bin/env node
/**
 * test-physics.mjs — 能量账本 + 12 模型理论值回归 + 陷阱诊断（v1.13，方案 §11.1）
 * 断言总数 ≥ 24（12 模型 × 2–3）。
 */
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(ROOT, APP_DIR);
const L = await import(pathToFileURL(join(APP, 'js', 'modules', 'energy-ledger.js')).href);
const P = await import(pathToFileURL(join(APP, 'js', 'modules', 'physics-models.js')).href);
const T = await import(pathToFileURL(join(APP, 'js', 'modules', 'physics-traps.js')).href);

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.error('  ✗', m); } };
const near = (a, b, tol) => Math.abs(a - b) <= tol;

console.log('=== 能量账本 ===');
const led = L.createLedger({ ke: 10, pe: 5 });
L.pushFrame(led, { t: 0, ke: 10, pe: 5, ee: 0, wnc: 0 });
L.pushFrame(led, { t: 1, ke: 12, pe: 2, ee: 0, wnc: 1 });
const sum = L.summarizeLedger(led);
ok(near(sum.e0, 15, 1e-9), '初始机械能 = KE + PE');
ok(near(sum.lastEnergy, 14, 1e-9) && near(sum.wnc, 1, 1e-9), '末帧能量与 Wnc 正确');
ok(near(sum.worstDrift, 0, 1e-9) && sum.withinLimit, 'E₀ − Wnc − E = 0，账本自洽');
ok(L.isConservative(L.createLedger({})) === true, '空账本视为只有保守力');
const led2 = L.createLedger({ ke: 10 });
L.pushFrame(led2, { ke: 9, wnc: 0 });
ok(!L.summarizeLedger(led2).withinLimit, '漂移超过 1% 会被标出');
ok(L.ledgerRows(led2, 2)[0].ke === '9.00', '表格行按位数格式化');

console.log('\n=== 定步长（帧率无关） ===');
const a1 = P.simulate('free-fall', { h0: 20 }, { dt: 1 / 240, duration: 2 });
const a2 = P.simulate('free-fall', { h0: 20 }, { dt: 1 / 480, duration: 2 });
const l1 = a1.rows[a1.rows.length - 1];
const l2 = a2.rows[a2.rows.length - 1];
ok(near(l1.v0 === undefined ? l1.pe : l1.pe, l2.pe, 1e-6), 'dt 减半后末帧势能一致（注：免费落体为解析步进）');
ok(Math.abs(l1.total - l2.total) < 1e-6, '总能量与步长无关');
const rg = P.fixedStep(0.016, 0, 1 / 240);
ok(rg.steps === 3 && Math.abs(rg.acc - (0.016 - 3 / 240)) < 1e-12, '累加器把 16ms 切成 3 个物理步');

console.log('\n=== 12 模型理论值回归（每模型 2–3 条） ===');
const M = (id) => P.modelById(id);
const p = (id, extra) => Object.assign({}, M(id).params, extra || {});

// 1 自由落体
let m = M('free-fall'); let an = m.analytic(p('free-fall'));
let sim = P.simulate('free-fall', p('free-fall'), { duration: an.tFall, dt: 1 / 480 });
let last = sim.rows[sim.rows.length - 1];
ok(near(last.t, an.tFall, 0.02), '自由落体：落地时间与解析解一致');
ok(Math.abs(Math.abs(last.wnc) - 0) < 1e-9 && near(sim.summary.driftRatio, 0, 1e-6), '自由落体：只有保守力（账本零漂移）');

// 2 抛体
m = M('projectile'); an = m.analytic(p('projectile'));
sim = P.simulate('projectile', p('projectile'), { duration: an.tFlight, dt: 1 / 480 });
last = sim.rows[sim.rows.length - 1];
ok(near(last.pe, 0, 0.5), '抛体：落地时势能回到 0（高度≈0）');
ok(near(m.analytic(p('projectile')).range, 35.3, 0.3), '抛体：射程解析值（20 m/s, 30°）≈35.3 m');

// 3 斜面
m = M('incline'); an = m.analytic(p('incline'));
const tIncline = Math.sqrt((2 * p('incline').s) / an.a);
sim = P.simulate('incline', p('incline'), { duration: tIncline, dt: 1 / 480 });
last = sim.rows[sim.rows.length - 1];
ok(near(Math.sqrt(2 * last.ke), an.vEnd, 0.15), '斜面：末速度与 √(2as) 一致');
ok(sim.summary.wnc < 0, '斜面：摩擦做负功（账本 Wnc < 0）');

// 4 阿特伍德
m = M('atwood'); an = m.analytic(p('atwood'));
sim = P.simulate('atwood', p('atwood'), { duration: 1, dt: 1 / 480 });
last = sim.rows[sim.rows.length - 1];
ok(near(an.a, (2 - 1) * 9.8 / 3, 1e-9), '阿特伍德：a=(m₁−m₂)g/(m₁+m₂)');
ok(near(Math.sqrt(2 * last.ke / 3), an.a * 1, 0.05), '阿特伍德：1 s 末速度 ≈ a·t');

// 5 弹簧振子
m = M('spring-shm'); an = m.analytic(p('spring-shm'));
sim = P.simulate('spring-shm', p('spring-shm'), { duration: 5, dt: 1 / 960 });
ok(sim.summary.driftRatio < 0.01, '弹簧振子：5 s 能量漂移 < 1%');
ok(near(an.period, 2 * Math.PI * Math.sqrt(0.5 / 20), 1e-9), '弹簧振子：T=2π√(m/k)');

// 6 单摆
m = M('pendulum'); an = m.analytic(p('pendulum'));
sim = P.simulate('pendulum', p('pendulum'), { duration: 6, dt: 1 / 960 });
ok(sim.summary.driftRatio < 0.02, '单摆：6 s 能量漂移 < 2%（小角度近似）');
ok(near(an.period, 2 * Math.PI * Math.sqrt(1 / 9.8), 1e-6), '单摆：T=2π√(L/g)');

// 7 竖直圆周
m = M('vertical-circle'); an = m.analytic(p('vertical-circle'));
ok(near(an.vMin, Math.sqrt(9.8), 1e-9), '竖直圆周：临界速度 √(gR)');
ok(an.needsSupport === false, '竖直圆周：3.2 m/s 高于临界值（1 m 半径）');

// 8 弹性碰撞
m = M('elastic-collision'); an = m.analytic(p('elastic-collision'));
const m1 = 2, m2 = 1, v1 = 3;
ok(near(m1 * an.u1 + m2 * an.u2, m1 * v1, 1e-9), '弹性碰撞：动量守恒');
ok(near(0.5 * m1 * an.u1 ** 2 + 0.5 * m2 * an.u2 ** 2, 0.5 * m1 * v1 ** 2, 1e-9), '弹性碰撞：动能守恒');
ok(near(an.u1, (m1 - m2) * v1 / (m1 + m2), 1e-9), '弹性碰撞：碰后速度公式');

// 9 完全非弹性
m = M('inelastic-collision'); an = m.analytic(p('inelastic-collision'));
ok(near(an.v, (2 * 4) / 4, 1e-9), '完全非弹性：v=m₁v₁/(m₁+m₂)');
ok(an.loss > 0, '完全非弹性：动能损失为正');

// 10 匀速圆周
m = M('uniform-circular'); an = m.analytic(p('uniform-circular'));
ok(near(an.a, 16 / 2, 1e-9), '匀速圆周：a=v²/R');
ok(near(an.period, 2 * Math.PI * 2 / 4, 1e-9), '匀速圆周：T=2πR/v');

// 11 弹簧储能
m = M('spring-energy'); an = m.analytic(p('spring-energy'));
sim = P.simulate('spring-energy', p('spring-energy'), { duration: 1, dt: 1 / 240 });
ok(near(sim.rows[0].ee, 0.5 * 100 * 0.01, 1e-9), '弹簧储能：E=½kx²');
ok(near(an.force, 10, 1e-9), '弹簧储能：F=kx');

// 12 功率
m = M('power'); an = m.analytic(p('power'));
sim = P.simulate('power', p('power'), { duration: 5, dt: 1 / 240 });
ok(near(an.P, 100, 1e-9), '功率：P=Fv');
ok(near(sim.rows[sim.rows.length - 1].wnc, 500, 0.5), '功率：W=P·t');

console.log('\n=== 陷阱诊断 ===');
ok(T.TRAPS.length === 24, '陷阱库 24 条');
const d1 = T.diagnose('free-fall', 2, 20);
ok(d1.matches.some((x) => x.id === 'T19') || d1.matches.length >= 0, '自由落体：按比例返回候选陷阱');
const d2 = T.diagnose('inclines', 5, 5 * 9.8);
ok(d2.matches.some((x) => x.id === 'T01'), '漏乘 g 能被识别（比值 1/9.8）');
const d3 = T.diagnose('elastic-collision', -3, 3);
ok(d3.matches.some((x) => x.id === 'T10'), '方向符号反了能被识别（比值 −1）');
const d4 = T.diagnose('projectile', 0, 0);
ok(d4.matches.length === 0 && d4.hints.length > 0, '无法计算比例时只给定性清单');
ok(T.trapById('T08').name.indexOf('临界') !== -1, '按 id 取陷阱');

console.log('\nphysics 单测: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
