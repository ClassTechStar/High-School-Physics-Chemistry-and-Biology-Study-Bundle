#!/usr/bin/env node
/**
 * analyze-question-types.mjs — 题库题型分布与「可自动判分」占比统计
 *
 * 背景：优化方案 §5.3 要求「交互可判题占比 ≥85%」。
 * 本脚本按与运行期一致的判据（js/modules/judge.js 的 classifyQuestion）
 * 统计当前题库的可判分结构，作为改造前后的对比基线。
 *
 * 用法:
 *   node scripts/analyze-question-types.mjs            # 人类可读
 *   node scripts/analyze-question-types.mjs --json     # 机器可读
 *
 * 退出码: 0 = 始终成功（这是统计工具，不做断言）；--strict 时占比不达标退出 1。
 */
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadExamBank, EXAM_SUBJECTS } from './lib/exam-bank.mjs';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(ROOT, APP_DIR);

const asJson = process.argv.includes('--json');
const strict = process.argv.includes('--strict');
const showSamples = process.argv.includes('--samples');

const judge = await import(pathToFileURL(join(APP, 'js', 'modules', 'judge.js')).href);

const bank = loadExamBank(APP);

/** @type {Map<string, {count:number, gradable:number, subjects:Map<string,number>}>} */
const byType = new Map();
let total = 0;
let gradable = 0;

for (const subject of EXAM_SUBJECTS) {
  const questions = (bank[subject] && bank[subject].questions) || [];
  for (const q of questions) {
    total += 1;
    const label = q.type || '(无 type)';
    const info = byType.get(label) || { count: 0, gradable: 0, subjects: new Map() };
    info.count += 1;
    info.subjects.set(subject, (info.subjects.get(subject) || 0) + 1);
    const kind = judge.classifyQuestion(q);
    const auto = judge.isAutoGradable(q, kind);
    if (auto) {
      gradable += 1;
      info.gradable += 1;
    }
    byType.set(label, info);
  }
}

const rows = [...byType.entries()]
  .map(([type, v]) => ({
    type,
    count: v.count,
    gradable: v.gradable,
    selfGrade: v.count - v.gradable,
    subjects: Object.fromEntries(v.subjects),
  }))
  .sort((a, b) => b.count - a.count);

/** 每种题型取 2 个样本，便于人工判断该题型能否转成交互题。 */
const samples = {};
if (showSamples) {
  for (const subject of EXAM_SUBJECTS) {
    for (const q of (bank[subject].questions || [])) {
      const label = q.type || '(无 type)';
      if (!samples[label]) samples[label] = [];
      if (samples[label].length >= 2) continue;
      samples[label].push({
        subject,
        id: q.id,
        options: judge.choiceList(q).length,
        blanks: judge.countBlanks(q.question),
        answer: Array.isArray(q.answer) ? q.answer : String(q.answer).slice(0, 120),
        answerLen: String(q.answer).length,
        stem: String(q.question || '').slice(0, 140),
        kp: (q.knowledgePoints || []).slice(0, 2),
      });
    }
  }
}

const ratio = total ? gradable / total : 0;
const summary = {
  total,
  gradable,
  selfGrade: total - gradable,
  ratio: Number(ratio.toFixed(4)),
  target: 0.85,
  pass: ratio >= 0.85,
  rows,
};

if (asJson) {
  console.log(JSON.stringify(summary, null, 2));
} else {
  console.log('题型分布（type | 总数 | 可自动判分 | 需自评）');
  for (const r of rows) {
    console.log(
      '  ' + r.type.padEnd(12, ' ') + ' | ' +
      String(r.count).padStart(4) + ' | ' +
      String(r.gradable).padStart(4) + ' | ' +
      String(r.selfGrade).padStart(4)
    );
  }
  console.log('\n总计 ' + total + ' 题，自动可判 ' + gradable + ' 题，占比 ' +
    (ratio * 100).toFixed(1) + '%（目标 ≥85%）' + (summary.pass ? ' ✓' : ' ✗'));
  if (showSamples) {
    console.log('\n各题型样本：');
    for (const [type, list] of Object.entries(samples)) {
      console.log('\n── ' + type + ' ──');
      for (const s of list) console.log('  ' + JSON.stringify(s));
    }
  }
}

if (strict && !summary.pass) process.exit(1);
