#!/usr/bin/env node
/**
 * check-cards.mjs — 题型模型卡 + 易混对照门禁（v1.10 §3.2）
 * 契约：
 *   模型卡 id/subject/modelName/features[]/steps[]/traps[]/examples[]
 *   易混组 id/subject/pair[2]/table[{dim,a,b}]/tip/exampleQuestionId
 * 红线：examples / exampleQuestionId 必须命中真题库真实 id——模型卡与真题打通。
 * 用法：node scripts/check-cards.mjs [--json]
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const EXAM_DIR = join(ROOT, APP_DIR, 'data', 'exam');
const SUBJECTS = ['physics', 'chemistry', 'biology', 'math', 'chinese', 'english'];
const CARDS_FILE = join(ROOT, APP_DIR, 'data', 'shared', 'model-cards.json');
const CONF_FILE = join(ROOT, APP_DIR, 'data', 'shared', 'confusions.json');

const ids = new Set();
for (const s of SUBJECTS) {
  const p = join(EXAM_DIR, `${s}.json`);
  if (!existsSync(p)) continue;
  const bank = JSON.parse(readFileSync(p, 'utf8'));
  for (const q of bank.questions || []) if (q.id) ids.add(q.id);
}

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; } else { fail++; console.error('  ✗ ' + msg); } };

// ---------- 模型卡 ----------
if (!existsSync(CARDS_FILE)) {
  console.error(`  ✗ 缺少 ${APP_DIR}/data/shared/model-cards.json`);
  process.exit(1);
}
const cards = (JSON.parse(readFileSync(CARDS_FILE, 'utf8')).cards) || [];
ok(cards.length >= 60, `模型卡 ${cards.length} 张 < 下限 60`);
const cardIds = new Set();
for (const c of cards) {
  const tag = c.id || '(缺 id)';
  ok(typeof c.id === 'string' && /^MC-[A-Z]+-\d{2}$/.test(c.id), `${tag}: id 需形如 MC-PHY-01`);
  ok(!cardIds.has(c.id), `${tag}: id 重复`);
  cardIds.add(c.id);
  ok(SUBJECTS.includes(c.subject), `${tag}: subject 非法`);
  ok(typeof c.modelName === 'string' && c.modelName.trim().length >= 2, `${tag}: modelName 过短`);
  ok(Array.isArray(c.features) && c.features.length >= 2, `${tag}: features 至少 2 条`);
  ok(Array.isArray(c.steps) && c.steps.length >= 3, `${tag}: steps 至少 3 步`);
  ok(Array.isArray(c.traps) && c.traps.length >= 2, `${tag}: traps 至少 2 条`);
  ok(Array.isArray(c.examples) && c.examples.length >= 1, `${tag}: examples 至少 1 个真题 id`);
  const missing = (c.examples || []).filter((id) => !ids.has(id));
  ok(missing.length === 0, `${tag}: examples 含不存在的题目 id ${missing.join(',')}`);
}

// ---------- 易混对照 ----------
if (!existsSync(CONF_FILE)) {
  console.error(`  ✗ 缺少 ${APP_DIR}/data/shared/confusions.json`);
  process.exit(1);
}
const groups = (JSON.parse(readFileSync(CONF_FILE, 'utf8')).groups) || [];
ok(groups.length >= 60, `易混组 ${groups.length} 组 < 下限 60`);
const groupIds = new Set();
for (const g of groups) {
  const tag = g.id || '(缺 id)';
  ok(typeof g.id === 'string' && /^CF-[A-Z]+-\d{2}$/.test(g.id), `${tag}: id 需形如 CF-BIO-01`);
  ok(!groupIds.has(g.id), `${tag}: id 重复`);
  groupIds.add(g.id);
  ok(SUBJECTS.includes(g.subject), `${tag}: subject 非法`);
  ok(Array.isArray(g.pair) && g.pair.length === 2 && g.pair[0] !== g.pair[1], `${tag}: pair 必须为 2 个不同概念`);
  ok(Array.isArray(g.table) && g.table.length >= 3
    && g.table.every((r) => r && r.dim && r.a && r.b), `${tag}: table 需 ≥3 行且每行 dim/a/b 非空`);
  ok(typeof g.tip === 'string' && g.tip.trim().length >= 4, `${tag}: tip 过短`);
  ok(ids.has(g.exampleQuestionId), `${tag}: exampleQuestionId "${g.exampleQuestionId}" 不在真题库`);
}

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ cards: cards.length, groups: groups.length, pass, fail }));
} else {
  console.log(`  cards 门禁: 模型卡 ${cards.length} 张 / 易混 ${groups.length} 组 / ${pass} 项通过 / ${fail} 项失败`);
}
process.exit(fail ? 1 : 0);
