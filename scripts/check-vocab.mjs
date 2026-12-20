#!/usr/bin/env node
/**
 * check-vocab.mjs — 英语词汇数据门禁（v1.10 §3.2）
 * 契约：word/phonetic/pos/zh/phrases[]/example/exampleZh/scene
 * 红线：音标必须是 /.../ 形式；例句 ≥6 词；全表去重；scene 取值受限。
 * 用法：node scripts/check-vocab.mjs [--json]
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FILE = join(ROOT, APP_DIR, 'data', 'english', 'vocab.json');
const SCENES = new Set(['写作', '阅读', '完形', '听力', '语法']);
const MIN_WORDS = 3500;

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; } else { fail++; console.error('  ✗ ' + msg); } };

if (!existsSync(FILE)) {
  console.error(`  ✗ 缺少 ${APP_DIR}/data/english/vocab.json`);
  process.exit(1);
}
const data = JSON.parse(readFileSync(FILE, 'utf8'));
const words = Array.isArray(data.words) ? data.words : [];

ok(words.length >= MIN_WORDS, `词汇条数 ${words.length} < 下限 ${MIN_WORDS}`);
ok(data.subject === 'english', `subject 应为 english，实际 ${data.subject}`);

const seen = new Set();
let dup = 0;
for (const w of words) {
  const tag = w.word || '(缺 word)';
  if (seen.has(w.word)) dup++;
  seen.add(w.word);
  ok(typeof w.word === 'string' && /^[a-zA-Z][a-zA-Z '-]*$/.test(w.word || ''), `${tag}: word 非法`);
  ok(typeof w.phonetic === 'string' && /^\/.+\/$/.test(w.phonetic || ''), `${tag}: phonetic 必须形如 /.../`);
  ok(typeof w.pos === 'string' && /^(n|v|adj|adv|prep|conj|pron|num|art|int)\./.test(w.pos || ''), `${tag}: pos 非法`);
  ok(typeof w.zh === 'string' && w.zh.trim().length > 0, `${tag}: zh 为空`);
  ok(Array.isArray(w.phrases) && w.phrases.length >= 1, `${tag}: phrases 至少 1 条`);
  ok(typeof w.example === 'string' && (w.example || '').trim().split(/\s+/).length >= 6, `${tag}: example 少于 6 词`);
  ok(typeof w.exampleZh === 'string' && w.exampleZh.trim().length > 0, `${tag}: exampleZh 为空`);
  ok(SCENES.has(w.scene), `${tag}: scene "${w.scene}" 不在 ${[...SCENES].join('/')}`);
}
ok(dup === 0, `重复词 ${dup} 个`);

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ total: words.length, duplicates: dup, pass, fail }));
} else {
  console.log(`  vocab 门禁: ${words.length} 词 / 重复 ${dup} / ${pass} 项通过 / ${fail} 项失败`);
}
process.exit(fail ? 1 : 0);
