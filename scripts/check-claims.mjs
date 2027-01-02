#!/usr/bin/env node
/**
 * check-claims.mjs — README 宣称值校验（v1.13 S3，方案 §14.5/§16.8）
 *
 * 背景：README 里的「题库 N 题 / 自动判分 M 题 / 先修边 K 条 / 分级分布」是给外部看的
 * 承诺值。手工维护必然漂移，本门禁把它们与数据实况对一遍：
 * 数字只从数据算，README 只是被校验的一方，不许反过来「改数字凑绿」。
 *
 * 校验的 README 行（必须原样存在）：
 *   数据实况（由 checkpoint 校验）：题库 N 题 · 自动判分 M 题 · 先修边 K 条 · 分级 B b / C c · 带图题 d 题
 */
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(ROOT, APP_DIR);
const SUBJECTS = ['physics', 'chemistry', 'biology', 'math', 'chinese', 'english'];
const J = await import(pathToFileURL(join(APP, 'js', 'modules', 'judge.js')).href);

const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');

let total = 0, auto = 0, img = 0;
const grade = { S: 0, A: 0, B: 0, C: 0, D: 0 };
const ids = new Set();
let dupId = 0;
const hashes = new Set();
let dupHash = 0;
for (const s of SUBJECTS) {
  const bank = JSON.parse(readFileSync(join(APP, 'data', 'exam', s + '.json'), 'utf8'));
  for (const q of bank.questions || []) {
    total += 1;
    if (J.isAutoGradable(q)) auto += 1;
    if (q.image) img += 1;
    if (q.grade && q.grade in grade) grade[q.grade] += 1;
    if (ids.has(q.id)) dupId += 1; else ids.add(q.id);
    if (q.contentHash) { if (hashes.has(q.contentHash)) dupHash += 1; else hashes.add(q.contentHash); }
  }
}

let edges = 0;
for (const s of SUBJECTS) {
  const k = JSON.parse(readFileSync(join(APP, 'data', s, 'knowledge.json'), 'utf8'));
  for (const ch of k.chapters || []) for (const t of ch.topics || []) {
    edges += Array.isArray(t.prerequisites) ? t.prerequisites.length : 0;
  }
}

const num = (re, label) => {
  const m = readme.match(re);
  if (!m) { console.error('  ✗ README 缺少宣称行："' + label + '"'); return null; }
  return Number(m[1]);
};
const mTotal = num(/题库 (\d+) 题/, '题库 N 题');
const mAuto = num(/自动判分 (\d+) 题/, '自动判分 M 题');
const mEdges = num(/先修边 (\d+) 条/, '先修边 K 条');
const mGrade = readme.match(/分级 B (\d+) \/ C (\d+)/);
const mImg = num(/带图题 (\d+) 题/, '带图题 d 题');

let fail = 0;
function ok(cond, msg) {
  if (cond) console.log('  ✓', msg);
  else { fail += 1; console.error('  ✗', msg); }
}

console.log('=== README 宣称值 ===');
ok(mTotal === total, '题库题数 ' + total + (mTotal === total ? '' : '（README 写 ' + mTotal + '）'));
ok(mAuto === auto, '可自动判分 ' + auto + ' 题 = ' + Math.round(auto / total * 100) + '%' + (mAuto === auto ? '' : '（README 写 ' + mAuto + '）'));
ok(mEdges === edges, '先修边 ' + edges + ' 条' + (mEdges === edges ? '' : '（README 写 ' + mEdges + '）'));
ok(!!mGrade && Number(mGrade[1]) === grade.B && Number(mGrade[2]) === grade.C,
  '分级分布 B ' + grade.B + ' / C ' + grade.C + (mGrade ? '（README 写 B ' + mGrade[1] + ' / C ' + mGrade[2] + '）' : ''));
ok(mImg === img, '带图题 ' + img + ' 题（目标 ≥10% 未达成，README 需如实写）' + (mImg === img ? '' : '（README 写 ' + mImg + '）'));
ok(dupId === 0, '题库 id 无重复');
ok(dupHash === 0, 'contentHash 无重复（同内容未重复入库）');

// ── T8.3: 活文档口径对账 ─────────────────────────────────────────────
// 门禁数/单测组数不手写：从 package.json 的 verify / test 链推导，
// 与五份"活文档"中「N 道门禁」「N 组单测」的每一处出现比对。
// 不校验 CHANGELOG 与 release-notes——它们是历史记录，数字冻结在发布当时。
// 手工维护必然漂移（实测同一数字曾有 31/25、28/22、14 三种说法并存）。
console.log('=== 活文档口径对账（T8.3） ===');
import { readdirSync } from 'node:fs';
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const gateCount = pkg.scripts.verify.split('&&').length;
const testCount = pkg.scripts.test.split('&&').length;
const e2eCount = readdirSync(join(ROOT, 'e2e')).filter((f) => f.endsWith('.spec.js')).length;
console.log(`  推导：verify ${gateCount} 道 · test ${testCount} 组 · E2E ${e2eCount} 个 spec`);

const LIVE_DOCS = ['README.md', 'ARCHITECTURE.md', 'AGENTS.md', 'DEV-PLAN.md', 'DESIGN-MD3.md'];
for (const doc of LIVE_DOCS) {
  const text = readFileSync(join(ROOT, doc), 'utf8');
  // 「N 道门禁」/「共 N 道」（+ 门禁）——每处出现都必须等于当前链长
  for (const m of text.matchAll(/(\d+)\s*道(?=[^\n]{0,10}?门禁)|门禁[^\n]{0,10}?共\s*(\d+)\s*道/g)) {
    const n = Number(m[1] ?? m[2]);
    ok(n === gateCount, `${doc}: 门禁数 ${n} = verify 链 ${gateCount} 道`);
  }
  // 「N 组单测」/「单测 N 组」
  for (const m of text.matchAll(/(\d+)\s*组单测|单测\s*(\d+)\s*组/g)) {
    const n = Number(m[1] ?? m[2]);
    ok(n === testCount, `${doc}: 单测组数 ${n} = test 链 ${testCount} 组`);
  }
  // 「N 个 spec」/「N 个 Playwright 规格」（有此说法才校验）
  for (const m of text.matchAll(/(\d+)\s*(?:个|份)\s*(?:Playwright\s*)?(?:spec|规格|用例文件)/g)) {
    const n = Number(m[1]);
    ok(n === e2eCount, `${doc}: E2E spec 数 ${n} = e2e/ 实有 ${e2eCount} 个`);
  }
}

console.log('\n结果: ' + (fail ? 'FAIL（' + fail + ' 项）' : 'PASS'));
process.exit(fail ? 1 : 0);
