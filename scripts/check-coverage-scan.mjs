#!/usr/bin/env node
/**
 * check-coverage-scan.mjs — 内容字段完整率 + 三维覆盖扫描（v1.10 §6）
 *
 * 对应 PRD 验收「字段完整率 100%」：
 *   1. 知识点 topics[]：id/name/keyPoints 必填；tags/grade 必须已补齐；
 *      relatedQuestions 必须为数组；recite 若存在需满足 fields[] + mode 契约。
 *   2. 四类新内容文件条数下限（种子批门槛，后续批次只增不减）。
 *   3. 输出「知识点 × 内容条目 × 题量」三维摘要。
 *
 * 用法：node scripts/check-coverage-scan.mjs [--json]
 * 退出码：0 = 通过；1 = 字段缺失或文件不达标。
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(ROOT, APP_DIR);
const SUBJECTS = ['physics', 'chemistry', 'biology', 'math', 'chinese', 'english'];
const MODES = new Set(['blank', 'flip', 'fill-blank']);

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; } else { fail++; console.error('  ✗ ' + msg); } };

const readJson = (p) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null);

const vocab = readJson(join(APP, 'data', 'english', 'vocab.json'));
const formulas = readJson(join(APP, 'data', 'math', 'formulas.json'));
const cards = readJson(join(APP, 'data', 'shared', 'model-cards.json'));
const confusions = readJson(join(APP, 'data', 'shared', 'confusions.json'));
const virtual = readJson(join(APP, 'data', 'chinese', 'virtual-words.json'));

const counts = {
  vocab: (vocab && vocab.words || []).length,
  formulas: (formulas && formulas.formulas || []).length,
  cards: (cards && cards.cards || []).length,
  confusions: (confusions && confusions.groups || []).length,
  virtualWords: (virtual && virtual.words || []).length
};
ok(counts.vocab >= 3500, `vocab 条数 ${counts.vocab} < 3500`);
ok(counts.formulas >= 120, `formulas 条数 ${counts.formulas} < 120`);
ok(counts.cards >= 60, `model-cards 条数 ${counts.cards} < 60`);
ok(counts.confusions >= 60, `confusions 条数 ${counts.confusions} < 60`);
ok(counts.virtualWords >= 18, `virtual-words 条数 ${counts.virtualWords} < 18`);

const summary = [];
for (const subject of SUBJECTS) {
  const p = join(APP, 'data', subject, 'knowledge.json');
  const data = readJson(p);
  ok(!!data, `缺少 data/${subject}/knowledge.json`);
  if (!data) continue;
  let topics = 0, withTags = 0, withGrade = 0, withRelated = 0, recite = 0;
  for (const ch of data.chapters || []) {
    for (const t of ch.topics || []) {
      topics++;
      const tag = `${subject}/${t.id || t.name || '?'}`;
      ok(typeof t.id === 'string' && t.id.trim().length > 0, `${tag}: 缺 id`);
      ok(typeof t.name === 'string' && t.name.trim().length > 0, `${tag}: 缺 name`);
      ok(Array.isArray(t.keyPoints) && t.keyPoints.length > 0, `${tag}: keyPoints 为空`);
      ok(Array.isArray(t.tags) && t.tags.length > 0, `${tag}: tags 未补齐`);
      ok(typeof t.grade === 'string' && t.grade.trim().length > 0, `${tag}: grade 未补齐`);
      ok(Array.isArray(t.relatedQuestions), `${tag}: relatedQuestions 必须为数组`);
      if (Array.isArray(t.tags) && t.tags.length) withTags++;
      if (t.grade) withGrade++;
      if (Array.isArray(t.relatedQuestions) && t.relatedQuestions.length) withRelated++;
      if (t.recite) {
        recite++;
        ok(Array.isArray(t.recite.fields) && t.recite.fields.length > 0, `${tag}: recite.fields 为空`);
        ok(MODES.has(t.recite.mode), `${tag}: recite.mode "${t.recite.mode}" 非法`);
      }
    }
  }
  const bank = readJson(join(APP, 'data', 'exam', `${subject}.json`));
  summary.push({
    subject,
    topics,
    tags: `${withTags}/${topics}`,
    grade: `${withGrade}/${topics}`,
    related: `${withRelated}/${topics}`,
    recite,
    questions: ((bank && bank.questions) || []).length
  });
}

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ counts, summary, pass, fail }, null, 2));
} else {
  console.log('  三维覆盖摘要（知识点 / 内容条目 / 题量）：');
  for (const s of summary) {
    console.log(`    ${s.subject}: ${s.topics} 知识点（tags ${s.tags} · grade ${s.grade} · 关联题 ${s.related} · 遮罩 ${s.recite}） / ${s.questions} 题`);
  }
  console.log(`    内容条目: vocab ${counts.vocab} · formulas ${counts.formulas} · cards ${counts.cards} · confusions ${counts.confusions} · virtual-words ${counts.virtualWords}`);
  console.log(`  coverage-scan: ${pass} 项通过 / ${fail} 项失败`);
}
process.exit(fail ? 1 : 0);
