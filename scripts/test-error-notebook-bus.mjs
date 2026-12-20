#!/usr/bin/env node
/**
 * test-error-notebook-bus.mjs — 错题本写入链路单测（v1.11.1 P0-1）
 *
 * 背景：修复前 addError 全仓零调用，练习/模考答错都不进错题本，
 * 错题本、仪表盘「错题概览」、SM-2 复习队列三个下游永远是空的。
 * 本测试在 Node 假环境里跑真实 error-notebook.js：
 *   1. 订阅 exam:answered：答错建卡、答对/待自评不入本；
 *   2. 同一 questionId 重复答错只累加 wrongCount，不重复建卡；
 *   3. 新卡同步镜像到 HSPCBProgress.wrongQuestions（仪表盘计数来源）；
 *   4. 英语学科进入 SUBJECTS（原缺失导致英语错题统计不到）。
 */
import { readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const code = readFileSync(join(ROOT, APP_DIR, 'js', 'error-notebook.js'), 'utf8');

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; console.error('  ✗ ' + msg); }
}

// ---------- 假环境 ----------
const store = new Map();
const HSPCBStore = {
  get: (k) => (store.has(k) ? store.get(k) : null),
  set: (k, v) => { store.set(k, v); },
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, v); },
  removeItem: (k) => { store.delete(k); }
};
const progress = { wrongQuestions: [] };
const HSPCBProgress = {
  get: (path, fallback) => (path === 'wrongQuestions' ? progress.wrongQuestions : fallback),
  append: (path, item) => { if (path === 'wrongQuestions') progress.wrongQuestions.push(item); }
};
const handlers = {};
const HSPCBBus = {
  on: (evt, fn) => { (handlers[evt] = handlers[evt] || []).push(fn); return () => {}; },
  emit: (evt, payload) => { (handlers[evt] || []).slice().forEach((fn) => fn(payload)); }
};
const windowObj = { HSPCBStore, HSPCBProgress, HSPCBBus };

const factory = new Function(
  'window', 'HSPCBStore', 'HSPCBProgress', 'HSPCBBus', 'document',
  code + '\nreturn window.errorNotebook;'
);
const errorNotebook = factory(windowObj, HSPCBStore, HSPCBProgress, HSPCBBus, { getElementById: () => null });

ok(!!errorNotebook, 'error-notebook.js 可装载并暴露 window.errorNotebook');
ok(handlers['exam:answered'] && handlers['exam:answered'].length === 1, '装载时订阅了 exam:answered');

// ---------- 答错建卡 ----------
HSPCBBus.emit('exam:answered', {
  examId: 'PHY_2018_01', questionId: 'PHY_2018_01', subject: 'physics',
  isCorrect: false, pending: false, difficulty: 'medium', category: '力学',
  knowledgePoints: ['牛顿第二定律'], questionText: '一质量为2kg的物体……',
  myAnswer: 'A', correctAnswer: 'D', options: ['A', 'B', 'C', 'D'],
  explanation: '由牛顿第二定律……', source: 'practice'
});
let all = errorNotebook.getAllErrors();
ok(all.length === 1, `答错 1 题 → 错题本 1 张卡（实际 ${all.length}）`);
ok(all[0] && all[0].questionId === 'PHY_2018_01', '卡片记录 questionId');
ok(all[0] && all[0].userAnswer === 'A' && all[0].correctAnswer === 'D', '卡片记录作答与正确答案');
ok(all[0] && all[0].wrongCount === 1, '首次答错 wrongCount=1');
ok(all[0] && all[0].source === 'practice', '卡片来源标记 practice');
ok(progress.wrongQuestions.length === 1, `镜像到 HSPCBProgress.wrongQuestions（实际 ${progress.wrongQuestions.length}）`);

// ---------- 重复答错不重复建卡 ----------
HSPCBBus.emit('exam:answered', {
  examId: 'PHY_2018_01', questionId: 'PHY_2018_01', subject: 'physics',
  isCorrect: false, pending: false, myAnswer: 'B', correctAnswer: 'D', source: 'practice'
});
all = errorNotebook.getAllErrors();
ok(all.length === 1, `同题再次答错仍 1 张卡（实际 ${all.length}）`);
ok(all[0].wrongCount === 2, `wrongCount 累加到 2（实际 ${all[0].wrongCount}）`);
ok(all[0].userAnswer === 'B', '重复答错更新最近一次作答');
ok(progress.wrongQuestions.length === 1, '镜像层按 questionId 去重');

// ---------- 答对 / 待自评不入本 ----------
HSPCBBus.emit('exam:answered', { examId: 'PHY_2018_02', questionId: 'PHY_2018_02', subject: 'physics', isCorrect: true });
HSPCBBus.emit('exam:answered', { examId: 'PHY_2018_03', questionId: 'PHY_2018_03', subject: 'physics', isCorrect: false, pending: true });
ok(errorNotebook.getAllErrors().length === 1, '答对与待自评的题目不入错题本');

// ---------- 新增第二张卡 + 英语学科 ----------
HSPCBBus.emit('exam:answered', {
  examId: 'ENG_2024_11', questionId: 'ENG_2024_11', subject: 'english',
  isCorrect: false, pending: false, questionText: 'Choose the correct tense.',
  myAnswer: 'A', correctAnswer: 'C', source: 'practice'
});
all = errorNotebook.getAllErrors();
ok(all.length === 2, `第二道错题入本（实际 ${all.length}）`);
ok(progress.wrongQuestions.length === 2, '仪表盘计数同步为 2');
ok(errorNotebook.SUBJECTS.indexOf('english') >= 0, 'SUBJECTS 包含 english（英语错题可统计）');
const stats = errorNotebook.getStats();
ok(stats.subjectStats && stats.subjectStats.english && stats.subjectStats.english.total === 1,
  `英语分科统计计数 1（实际 ${stats.subjectStats && stats.subjectStats.english ? stats.subjectStats.english.total : 'n/a'}）`);

// ---------- 模考来源 ----------
HSPCBBus.emit('exam:answered', {
  examId: 'CHEM_2021_04', questionId: 'CHEM_2021_04', subject: 'chemistry',
  isCorrect: false, pending: false, source: 'mock'
});
const mockCard = errorNotebook.getAllErrors().find((e) => e.questionId === 'CHEM_2021_04');
ok(!!mockCard && mockCard.source === 'mock', '模考答错卡片带 source=mock');

// ---------- 复习队列可见 ----------
const due = errorNotebook.dueErrors();
ok(due.length === 3, `新错题立即进入到期复习队列（实际 ${due.length}）`);

console.log(`\n错题本写入链路单测: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
