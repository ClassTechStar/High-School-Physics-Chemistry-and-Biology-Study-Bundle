#!/usr/bin/env node
/**
 * test-content-data.mjs — 内容数据交叉一致性单测（v1.10 E1/E12）
 * 覆盖：词汇/公式/模型卡/易混/虚词/知识点六类数据的条数、唯一性、交叉引用。
 * 与门禁的区别：门禁按 Schema 判红；本单测断言「量与关系」，防止批次退化。
 */
import { readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(ROOT, APP_DIR, 'data');
const read = (p) => JSON.parse(readFileSync(join(APP, p), 'utf8'));

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; console.error('  ✗ ' + msg); }
}

// ---------- 英语词汇 ----------
const vocab = read('english/vocab.json').words;
ok(vocab.length === 3500, `词汇 3500 词（实际 ${vocab.length}）`);
const words = new Set(vocab.map((w) => w.word));
ok(words.size === vocab.length, '词汇无重复');
ok(vocab.filter((w) => !/^\/.+\/$/.test(w.phonetic)).length === 0, '音标全部为 /.../ 形式');
ok(vocab.filter((w) => w.phrases.length < 1).length === 0, '每词至少 1 条短语');

// ---------- 数学公式 ----------
const formulas = read('math/formulas.json').formulas;
ok(formulas.length === 120, `公式 120 条（实际 ${formulas.length}）`);
ok(new Set(formulas.map((f) => f.id)).size === formulas.length, '公式 id 唯一');
ok(formulas.every((f) => f.derivation.length >= 2), '每条公式推导 ≥2 步');

// ---------- 模型卡 / 易混 ----------
const examIds = new Set();
for (const s of ['physics', 'chemistry', 'biology', 'math', 'chinese', 'english']) {
  for (const q of read(`exam/${s}.json`).questions) examIds.add(q.id);
}
const cards = read('shared/model-cards.json').cards;
ok(cards.length === 60, `模型卡 60 张（实际 ${cards.length}）`);
ok(cards.every((c) => c.examples.every((id) => examIds.has(id))), '模型卡 examples 全部命中真题 id');
const bySubject = {};
cards.forEach((c) => { bySubject[c.subject] = (bySubject[c.subject] || 0) + 1; });
ok(bySubject.physics === 16 && bySubject.chemistry === 15 && bySubject.biology === 14 && bySubject.math === 15,
  '模型卡分科数量 16/15/14/15');

const confusions = read('shared/confusions.json').groups;
ok(confusions.length === 60, `易混对照 60 组（实际 ${confusions.length}）`);
ok(confusions.every((g) => g.pair.length === 2 && g.pair[0] !== g.pair[1]), '易混 pair 均为两个不同概念');
ok(confusions.every((g) => examIds.has(g.exampleQuestionId)), '易混例题全部命中真题 id');

// ---------- 文言虚词 ----------
const vw = read('chinese/virtual-words.json').words;
const uses = vw.reduce((a, w) => a + w.uses.length, 0);
ok(vw.length === 18, `18 个文言虚词（实际 ${vw.length}）`);
ok(uses >= 108, `虚词用法 ≥108 条（实际 ${uses}）`);
ok(vw.every((w) => w.uses.every((u) => u.example && u.source)), '每条用法均有例句与出处');

// ---------- 知识点扩展 ----------
const SUBJECTS = ['physics', 'chemistry', 'biology', 'math', 'chinese', 'english'];
let topics = 0, tagged = 0, graded = 0, related = 0, recite = 0;
for (const s of SUBJECTS) {
  const k = read(`${s}/knowledge.json`);
  for (const ch of k.chapters) {
    for (const t of ch.topics || []) {
      topics++;
      if (Array.isArray(t.tags) && t.tags.length) tagged++;
      if (t.grade) graded++;
      if (Array.isArray(t.relatedQuestions) && t.relatedQuestions.length) related++;
      if (t.recite) recite++;
    }
  }
}
ok(topics === 1000, `知识点 1000 条（实际 ${topics}）`);
ok(tagged === topics && graded === topics, `tags/grade 全覆盖（${tagged}/${graded}）`);
ok(related > 800, `关联真题覆盖 ${related} 条`);
ok(recite >= 190, `遮罩声明 ${recite} 条`);

// ---------- 专题库（C6-C9） ----------
const chineseTopics = read('chinese/topics.json');
ok(chineseTopics.sections.length === 4, `语文专题 4 个板块（实际 ${chineseTopics.sections.length}）`);
const chineseWords = chineseTopics.sections.reduce((a, s) => a + (s.items || []).filter((i) => i.word).length, 0);
ok(chineseWords === 95, `文言实词 95 个（实际 ${chineseWords}）`);

const patterns = read('english/sentence-patterns.json').patterns;
ok(patterns.length === 60, `高分句型 60 条（实际 ${patterns.length}）`);
ok(patterns.every((p) => p.examples.length >= 2), '每条句型至少 2 个例句');

const scenes = read('english/listening-scenes.json').scenes;
ok(scenes.length === 8, `听力场景 8 个（实际 ${scenes.length}）`);
ok(scenes.every((s) => s.words.length >= 12), '每个听力场景至少 12 词');

const eqs = read('chemistry/equations.json').groups.reduce((a, g) => a + g.equations.length, 0);
ok(eqs >= 150, `化学方程式 ≥150 条（实际 ${eqs}）`);

console.log(`\n内容数据单测: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
