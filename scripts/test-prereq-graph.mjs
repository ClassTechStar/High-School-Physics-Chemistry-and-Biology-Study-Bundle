#!/usr/bin/env node
/**
 * test-prereq-graph.mjs — 先修图纯函数单测 + 黄金路径（v1.13 S1）
 * 直接 import 1.12/js/modules/prereq-graph.js 与三科 knowledge.json。
 * 方案 §6.4 验收：覆盖率 ≥ 60%、无环、10 条人工路径顺序稳定。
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
const M = await import(pathToFileURL(join(APP, 'js', 'modules', 'prereq-graph.js')).href);

console.log('=== 先修图 · 结构契约 ===');
const SUBJECTS = ['physics', 'chemistry', 'biology'];
const idxOf = {};
for (const s of SUBJECTS) idxOf[s] = M.buildIndex(load(s));

const selfLoops = [];
for (const s of SUBJECTS) {
  const j = load(s);
  for (const ch of j.chapters) for (const t of ch.topics || []) {
    for (const e of t.prerequisites || []) if (e.id === t.id) selfLoops.push(s + ':' + t.id);
  }
}
ok(selfLoops.length === 0, '无自环（prerequisites 不指向自身）');

const allCycles = SUBJECTS.flatMap((s) => M.detectCycles(idxOf[s]));
ok(allCycles.length === 0, '三科先修图均为 DAG（无环）');

const badReasons = [];
const badStrength = [];
const badRefs = [];
for (const s of SUBJECTS) {
  const j = load(s);
  const ids = new Set();
  for (const ch of j.chapters) for (const t of ch.topics || []) ids.add(t.id);
  for (const ch of j.chapters) for (const t of ch.topics || []) {
    for (const e of t.prerequisites || []) {
      if (!String(e.reason || '').trim()) badReasons.push(s + ':' + t.id + '→' + e.id);
      if (!M.STRENGTHS.includes(e.strength)) badStrength.push(s + ':' + t.id + '→' + e.id);
      if (!ids.has(e.id)) badRefs.push(s + ':' + t.id + '→' + e.id);
    }
  }
}
ok(badReasons.length === 0, '每条先修边都有 reason');
ok(badStrength.length === 0, 'strength 只取 hard / soft');
ok(badRefs.length === 0, '先修边的 id 都指向本科真实专题');

console.log('\n=== 覆盖率与强度（方案 §6.4 ≥ 60%） ===');
for (const s of SUBJECTS) {
  const st = M.coverageStats(idxOf[s]);
  console.log('  [统计] ' + s + '：专题 ' + st.total + '，有先修 ' + st.withPrereq
    + '（' + Math.round(st.coverage * 100) + '%），hard ' + st.hard + '，soft ' + st.soft
    + '，最长先修链 ' + st.maxLayer + ' 层');
  ok(st.coverage >= 0.6, s + ' 先修覆盖率 ≥ 60%');
  ok(st.hard >= 30, s + ' hard 边 ≥ 30 条');
}

console.log('\n=== 稳定拓扑序（同数据同结果） ===');
for (const s of SUBJECTS) {
  const a = M.topoOrder(idxOf[s]);
  const b = M.topoOrder(M.buildIndex(load(s)));
  ok(a.length === idxOf[s].order.length && a.join(',') === b.join(','), s + ' 两次构建得到同一拓扑序');
}

const topoPhys = M.topoOrder(idxOf.physics);
const posPhys = new Map(topoPhys.map((id, i) => [id, i]));
let orderViolation = 0;
for (const u of idxOf.physics.order) {
  for (const kid of idxOf.physics.children.get(u) || []) {
    if ((posPhys.get(u) ?? 0) >= (posPhys.get(kid.id) ?? 0)) orderViolation += 1;
  }
}
ok(orderViolation === 0, '拓扑序里每条先修边都在子节点之前');

const lay = M.layers(idxOf.physics);
let layerViolation = 0;
for (const u of idxOf.physics.order) {
  for (const kid of idxOf.physics.children.get(u) || []) {
    if ((lay.get(u) ?? 0) >= (lay.get(kid.id) ?? 0)) layerViolation += 1;
  }
}
ok(layerViolation === 0, '分层严格递增：层(先修) < 层(后继)');

console.log('\n=== 黄金路径（10 条人工路径顺序稳定） ===');
const GOLDEN = [
  ['physics', ['motion', 'uniform-acceleration', 'fall-motion']],
  ['physics', ['forces', 'newton-laws', 'circular-motion', 'universal-gravitation']],
  ['physics', ['work-power', 'kinetic-theorem', 'mech-energy-conservation', 'function-energy']],
  ['physics', ['electric-field', 'electric-potential', 'capacitor']],
  ['physics', ['magnetic-field', 'lorentz-force', 'charged-particle-magnetic']],
  ['chemistry', ['物质的量', 'molar-mass-vm', 'average-molar-mass']],
  ['chemistry', ['electron-transfer', 'redox-balancing']],
  ['chemistry', ['water-ionization', 'ph-calculation', 'salt-hydrolysis', 'ion-concentration']],
  ['biology', ['dna', 'dna-structure', 'dna-replication', 'central-dogma']],
  ['biology', ['mendel', 'segregation-ratio', 'pedigree-analysis', 'human-genetics']]
];
for (const [s, path] of GOLDEN) {
  const topo = M.topoOrder(idxOf[s]);
  const pos = new Map(topo.map((id, i) => [id, i]));
  const missing = path.filter((id) => !pos.has(id));
  const ordered = path.every((id, i) => i === 0 || (pos.get(path[i - 1]) ?? -1) < (pos.get(id) ?? -1));
  ok(missing.length === 0 && ordered, '黄金路径 ' + s + '：' + path.join(' → '));
}

console.log('\n=== 祖先 / 后代 ===');
const anc = M.ancestorsOf(idxOf.physics, 'collision');
ok(anc.includes('momentum-conservation') && anc.includes('impulse') && anc.includes('momentum'),
  '碰撞的祖先包含动量守恒链条');
ok(!anc.includes('collision'), '祖先不含自身');
const hardAnc = M.ancestorsOf(idxOf.physics, 'collision', { hardOnly: true });
ok(hardAnc.every((id) => (idxOf.physics.parents.get(id) || []).length >= 0) && hardAnc.length > 0,
  'hard-only 祖先可用（诊断回溯口径）');
ok(hardAnc.length <= anc.length, 'hard 祖先不多于全部祖先');
const desc = M.descendantsOf(idxOf.physics, 'work-power');
ok(desc.includes('kinetic-theorem') && desc.includes('mech-energy-conservation'), '工作功率的后代包含动能定理与机械能守恒');

const node = M.describeNode(idxOf.chemistry, 'salt-hydrolysis');
ok(node.name && node.chapter && node.prerequisites.length > 0, 'describeNode 返回名称/章/先修');

console.log('\nprereq-graph 单测: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
