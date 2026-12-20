#!/usr/bin/env node
/**
 * check-library.mjs — 专题库数据门禁（v1.11 C6–C9）
 * 契约：
 *   data/chinese/topics.json            语文 4 专题 + 95 实词
 *   data/english/sentence-patterns.json 高分句型 ≥60
 *   data/english/listening-scenes.json  听力场景 8 个，每场景 ≥12 词
 *   data/chemistry/equations.json       化学方程式 ≥150
 * 用法：node scripts/check-library.mjs [--json]
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, APP_DIR, 'data');

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; } else { fail++; console.error('  ✗ ' + msg); } };
const read = (p) => JSON.parse(readFileSync(p, 'utf8'));

// ---------- 语文专题 ----------
const chinesePath = join(DATA, 'chinese', 'topics.json');
if (!existsSync(chinesePath)) fail++;
else {
  const d = read(chinesePath);
  ok(d.subject === 'chinese', `chinese/topics.json subject 应为 chinese`);
  const sections = d.sections || [];
  ok(sections.length === 4, `语文专题 sections ${sections.length} ≠ 4`);
  const ids = new Set();
  let words = 0;
  for (const sec of sections) {
    ok(typeof sec.name === 'string' && sec.name.trim().length > 0, '语文专题 section 缺 name');
    for (const it of sec.items || []) {
      ok(typeof it.id === 'string' && it.id.trim().length > 0, `${sec.name}: 条目缺 id`);
      ok(!ids.has(it.id), `${sec.name}: id 重复 ${it.id}`);
      ids.add(it.id);
      if (it.word) {
        words++;
        ok(Array.isArray(it.meanings) && it.meanings.length >= 1, `${it.word}: meanings 为空`);
        ok((it.meanings || []).every((m) => m && typeof m.zh === 'string' && m.zh.trim()), `${it.word}: 义项中文为空`);
      } else {
        ok(typeof it.title === 'string' && it.title.trim().length > 0, `${sec.name}: 条目缺 title`);
        ok(Boolean(it.meaning || it.prompt || it.answer), `${it.title}: 缺少释义/题干/参考`);
      }
    }
  }
  ok(words === 95, `文言实词 ${words} 个 ≠ 95`);
}

// ---------- 高分句型 ----------
const patternPath = join(DATA, 'english', 'sentence-patterns.json');
if (!existsSync(patternPath)) fail++;
else {
  const d = read(patternPath);
  ok(d.subject === 'english', `sentence-patterns subject 应为 english`);
  const list = d.patterns || [];
  ok(list.length >= 60, `高分句型 ${list.length} < 60`);
  const ids = new Set();
  const scenes = new Set(['写作', '读后续写', '应用文', '口语']);
  for (const p of list) {
    const tag = p.id || '(缺 id)';
    ok(/^ENG-SP-\d{3}$/.test(p.id || ''), `${tag}: id 需形如 ENG-SP-001`);
    ok(!ids.has(p.id), `${tag}: id 重复`);
    ids.add(p.id);
    ok(typeof p.pattern === 'string' && p.pattern.trim().length >= 5, `${tag}: pattern 过短`);
    ok(typeof p.zh === 'string' && p.zh.trim().length >= 4, `${tag}: zh 过短`);
    ok(Array.isArray(p.usage) && p.usage.length >= 2, `${tag}: usage 至少 2 条`);
    ok(Array.isArray(p.examples) && p.examples.length >= 2
      && p.examples.every((e) => e && e.en && e.zh), `${tag}: examples 至少 2 条且中英齐全`);
    ok(scenes.has(p.scene), `${tag}: scene "${p.scene}" 非法`);
  }
}

// ---------- 听力场景 ----------
const listenPath = join(DATA, 'english', 'listening-scenes.json');
if (!existsSync(listenPath)) fail++;
else {
  const d = read(listenPath);
  ok(d.subject === 'english', `listening-scenes subject 应为 english`);
  const scenes = d.scenes || [];
  ok(scenes.length === 8, `听力场景 ${scenes.length} ≠ 8`);
  const ids = new Set();
  let totalWords = 0;
  for (const s of scenes) {
    const tag = s.id || s.name || '(缺 id)';
    ok(/^ENG-LS-\d{2}$/.test(s.id || ''), `${tag}: id 需形如 ENG-LS-01`);
    ok(!ids.has(s.id), `${tag}: id 重复`);
    ids.add(s.id);
    ok(typeof s.name === 'string' && s.name.trim().length > 0, `${tag}: 缺 name`);
    ok(Array.isArray(s.words) && s.words.length >= 12, `${tag}: words 少于 12`);
    totalWords += (s.words || []).length;
    for (const w of s.words || []) {
      ok(typeof w.word === 'string' && w.word.trim(), `${tag}: 单词缺 word`);
      ok(/^\/.+\/$/.test(w.phonetic || ''), `${tag}/${w.word}: phonetic 需 /.../`);
      ok(typeof w.zh === 'string' && w.zh.trim(), `${tag}/${w.word}: 缺中文`);
    }
    ok(Array.isArray(s.phrases) && s.phrases.length >= 6, `${tag}: phrases 少于 6`);
    ok(Array.isArray(s.traps) && s.traps.length >= 2, `${tag}: traps 少于 2`);
  }
  ok(totalWords >= 96, `听力场景词总数 ${totalWords} < 96`);
}

// ---------- 化学方程式 ----------
const eqPath = join(DATA, 'chemistry', 'equations.json');
if (!existsSync(eqPath)) fail++;
else {
  const d = read(eqPath);
  ok(d.subject === 'chemistry', `equations subject 应为 chemistry`);
  const groups = d.groups || [];
  ok(groups.length >= 8, `方程式分组 ${groups.length} < 8`);
  const ids = new Set();
  let total = 0;
  for (const g of groups) {
    ok(typeof g.name === 'string' && g.name.trim().length > 0, '方程式分组缺 name');
    ok(Array.isArray(g.equations) && g.equations.length >= 1, `${g.name}: equations 为空`);
    for (const eq of g.equations || []) {
      total++;
      const tag = eq.id || '(缺 id)';
      ok(/^CHEM-EQ-\d{3}$/.test(eq.id || ''), `${tag}: id 需形如 CHEM-EQ-001`);
      ok(!ids.has(eq.id), `${tag}: id 重复`);
      ids.add(eq.id);
      ok(typeof eq.equation === 'string' && /[=→]/.test(eq.equation), `${tag}: equation 缺 = 或 →`);
      ok(typeof eq.type === 'string' && eq.type.trim().length > 0, `${tag}: 缺 type`);
      ok(typeof eq.conditions === 'string' && eq.conditions.trim().length > 0, `${tag}: 缺 conditions`);
    }
  }
  ok(total >= 150, `化学方程式 ${total} < 150`);
}

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ pass, fail }));
} else {
  console.log(`  library 门禁: ${pass} 项通过 / ${fail} 项失败`);
}
process.exit(fail ? 1 : 0);
