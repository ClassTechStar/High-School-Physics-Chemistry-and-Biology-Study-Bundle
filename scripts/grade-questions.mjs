#!/usr/bin/env node
/**
 * grade-questions.mjs — 题库分级与来源字段（v1.13 S3，方案 §14.1/§14.3/§14.4）
 *
 * 用法：
 *   node scripts/grade-questions.mjs           # 写入 grade / gradeSource / gradeBasis / source / contentHash
 *   node scripts/grade-questions.mjs --check   # 只校验（门禁：每题都有分级与来源、contentHash 与内容一致）
 *
 * ── 诚实边界 ───────────────────────────────────────────────────────────────
 * 方案 §14.1 的六维分级里，「科学正确」与「引用真实」两维**机器判不了**。
 * 本脚本只按四条可机检维度打分（格式合规 / 解析完备 / 干扰项 / 难度标定），
 * 因此：
 *   · 只会输出 B（待人工复核）与 C（应重修），不会输出 S/A —— S/A 需要双人复核；
 *   · source.kind 统一写 unverified，表示「字段已就位、出处与许可待逐题登记」，
 *     不假装已核过版权；逐条登记流程见 docs/内容来源与授权清单.md。
 * 这些口径同时写进 README 的宣称值，避免「已分级」被读成「已审校」。
 */
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(ROOT, APP_DIR);
const DATA = join(APP, 'data');
const SUBJECTS = ['physics', 'chemistry', 'biology', 'math', 'chinese', 'english'];
const CHECK_ONLY = process.argv.includes('--check');

const PLACEHOLDER = [/修正后/, /此处原题/, /\bTODO\b/i, /\bFIXME\b/i, /待改/, /待补/, /xxx/i, /占位/, /placeholder/i];

/** 内容指纹：题干 + 选项集合 + 答案（规范化后），用于内容寻址与重复核算。 */
function contentHash(q) {
  const norm = (s) => String(s ?? '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();
  const opts = Array.isArray(q.options) ? q.options.map(norm).sort().join('|') : '';
  const ans = Array.isArray(q.answer) ? q.answer.map(String).sort().join(',') : String(q.answer ?? '');
  const payload = [norm(q.question), opts, norm(ans), norm(q.passage)].join('||');
  return 'sha256:' + createHash('sha256').update(payload, 'utf8').digest('hex');
}

/** 机器可检的四维 + 两维「未核」。 */
function screen(q) {
  const basis = [];
  let score = 0;
  let dims = 0;
  let redFlag = false;

  const analysis = String(q.analysis || '').trim();
  const hasPlaceholder = PLACEHOLDER.some((re) => re.test(analysis) || re.test(String(q.question || '')));
  if (hasPlaceholder) { redFlag = true; basis.push('redflag:占位/内部备注'); }

  // 1 格式合规：题干/答案在、qType 合法（结构错误由 validate-data 报）
  dims += 1;
  if (String(q.question || '').trim() && q.answer != null && q.answer !== '') score += 1;
  else { basis.push('format:缺题干或答案'); redFlag = true; }

  // 2 解析完备：≥80 字给满分（题库中位数 103 字），40–79 字半分，<40 字不给分
  dims += 1;
  if (analysis.length >= 80) score += 1;
  else if (analysis.length >= 40) { score += 0.5; basis.push('analysis:偏短(' + analysis.length + '字)'); }
  else basis.push('analysis:过短(' + analysis.length + '字)');

  // 3 干扰项质量：≥3 个非空选项满分；2 个给半分；无选项不参与
  if (Array.isArray(q.options) && q.options.filter((o) => String(o || '').trim()).length >= 2) {
    dims += 1;
    if (q.options.filter((o) => String(o || '').trim()).length >= 3) score += 1;
    else { score += 0.5; basis.push('distractor:仅2项'); }
  }

  // 4 难度标定
  dims += 1;
  if (['easy', 'medium', 'hard'].includes(String(q.difficulty))) score += 1;
  else basis.push('difficulty:未标定');

  basis.push('science:未核(需人工)');
  basis.push('citation:未核(需登记)');

  const ratio = dims ? score / dims : 0;
  // B = 待人工复核（机检通过，但科学正确/引用真实两维未核）；
  // C = 应重修（机检就有硬伤：红牌或解析过短）。
  const g = (redFlag || ratio < 0.85) ? 'C' : 'B';
  return { grade: g, ratio, basis, redFlag };
}

let total = 0;
const dist = { S: 0, A: 0, B: 0, C: 0, D: 0 };
let missing = 0;
let hashMismatch = 0;
const hashes = new Map();
const hashDup = [];

for (const subject of SUBJECTS) {
  const file = join(DATA, 'exam', subject + '.json');
  const bank = JSON.parse(readFileSync(file, 'utf8'));
  const questions = Array.isArray(bank.questions) ? bank.questions : [];
  for (const q of questions) {
    total += 1;
    const hash = contentHash(q);
    const res = screen(q);
    if (CHECK_ONLY) {
      if (!q.grade || !q.source || !q.contentHash) missing += 1;
      else {
        if (q.grade in dist) dist[q.grade] += 1;
        if (q.contentHash !== hash) hashMismatch += 1;
      }
    } else {
      q.grade = res.grade;
      q.gradeSource = 'rule-v1';
      q.gradeBasis = res.basis.concat(['rule:rule-v1(四维机检,未含科学正确/引用真实)']);
      q.source = { kind: 'unverified', note: '出处与许可待逐题登记（docs/内容来源与授权清单.md）' };
      q.contentHash = hash;
      dist[res.grade] += 1;
    }
    if (hashes.has(hash)) hashDup.push(hash + ' ← ' + hashes.get(hash) + ' / ' + q.id);
    else hashes.set(hash, q.id);
  }
  if (!CHECK_ONLY) writeFileSync(file, JSON.stringify(bank, null, 2) + '\n', 'utf8');
}

if (CHECK_ONLY) {
  console.log('=== 题库治理门禁 ===');
  console.log('  题目总数: ' + total);
  console.log('  已分级/已登记来源/有 contentHash: ' + (total - missing) + '/' + total);
  console.log('  分级分布: ' + Object.entries(dist).map(([k, v]) => k + '=' + v).join(' '));
  console.log('  contentHash 与内容不一致: ' + hashMismatch);
  console.log('  内容重复（同 hash 多题）: ' + hashDup.length);
  for (const d of hashDup.slice(0, 10)) console.log('    ' + d);
  const ok = missing === 0 && hashMismatch === 0;
  console.log('结果: ' + (ok ? 'PASS' : 'FAIL'));
  process.exit(ok ? 0 : 1);
} else {
  console.log('题库分级写入完成：' + total + ' 题');
  console.log('  分级分布: ' + Object.entries(dist).map(([k, v]) => k + '=' + v).join(' '));
  console.log('  内容重复（同 hash 多题）: ' + hashDup.length);
  for (const d of hashDup.slice(0, 10)) console.log('    ' + d);
}
