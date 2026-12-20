#!/usr/bin/env node
/**
 * check-formulas.mjs — 公式库门禁（v1.10 §3.2）
 * 契约：id/name/formula/derivation[]/applies[]/cautions[]
 * 红线：每条推导 ≥2 步且每步非空；id 唯一；公式本体非空。
 * 用法：node scripts/check-formulas.mjs [--json]
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FILES = ['math', 'physics', 'chemistry', 'biology'].map((s) => ({
  subject: s,
  path: join(ROOT, APP_DIR, 'data', s, 'formulas.json')
}));
const MIN_FORMULAS = 120;

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; } else { fail++; console.error('  ✗ ' + msg); } };

let total = 0;
const seen = new Set();
for (const f of FILES) {
  if (!existsSync(f.path)) continue;
  const data = JSON.parse(readFileSync(f.path, 'utf8'));
  const list = Array.isArray(data.formulas) ? data.formulas : [];
  total += list.length;
  let fileFail = 0;
  for (const item of list) {
    const tag = item.id || '(缺 id)';
    const before = fail;
    ok(typeof item.id === 'string' && /^[A-Z]+-F-\d{3}$/.test(item.id), `${f.subject} ${tag}: id 需形如 MATH-F-001`);
    ok(!seen.has(item.id), `${f.subject} ${tag}: id 重复`);
    seen.add(item.id);
    ok(typeof item.name === 'string' && item.name.trim().length >= 2, `${tag}: name 过短`);
    ok(typeof item.formula === 'string' && item.formula.trim().length >= 3, `${tag}: formula 为空`);
    ok(Array.isArray(item.derivation) && item.derivation.length >= 2
      && item.derivation.every((s) => typeof s === 'string' && s.trim().length >= 4), `${tag}: derivation 需 ≥2 步且每步非空`);
    ok(Array.isArray(item.applies) && item.applies.length >= 1, `${tag}: applies 至少 1 条`);
    ok(Array.isArray(item.cautions) && item.cautions.length >= 1, `${tag}: cautions 至少 1 条`);
    if (fail > before) fileFail++;
  }
  ok(fileFail === 0, `${f.subject}: ${fileFail} 条公式未通过`);
}
ok(total >= MIN_FORMULAS, `公式总数 ${total} < 下限 ${MIN_FORMULAS}`);

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ total, pass, fail }));
} else {
  console.log(`  formulas 门禁: ${total} 条 / ${pass} 项通过 / ${fail} 项失败`);
}
process.exit(fail ? 1 : 0);
