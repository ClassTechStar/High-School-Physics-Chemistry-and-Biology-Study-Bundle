#!/usr/bin/env node
/**
 * test-user-pack.mjs — 「我的题包」纯函数单测（v1.12 S3）
 *
 * 直接 import 1.12/js/modules/user-pack-core.js（仓库根 package.json 为 type: module），
 * 与浏览器端 js/user-pack.js 共用同一份实现：
 *   · 文本导入解析（管道分隔 / JSON 数组 / JSON 对象）
 *   · CSV 导入解析（表头映射 / 引号转义 / 无表头固定列序）
 *   · v2 题目校验（与 scripts/validate-data.mjs 的 validateQuestionV2 等价）
 *   · 贡献包导出格式（用仓库真实的 scripts/validate-contrib.mjs 复核）
 */
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, APP_DIR, 'js', 'modules', 'user-pack-core.js');
const C = await import(pathToFileURL(SRC).href);

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('  ✓', msg); }
  else { fail++; console.error('  ✗', msg); }
}
function section(title) {
  console.log('\n=== ' + title + ' ===');
}
function errFields(v) {
  return v.errors.map((e) => e.field);
}

/* ------------------------------------------------------------------ 文本导入 */
section('文本导入解析');

{
  const text = [
    '下列关于牛顿第二定律的说法正确的是？|加速度与合力成正比|加速度与合力成反比|加速度与质量无关|A',
    '水的沸点是多少？|100℃'
  ].join('\n');
  const r = C.parseTextImport(text, { subject: 'physics' });
  ok(r.errors.length === 0, '管道分隔文本：无解析错误');
  ok(r.questions.length === 2, '管道分隔文本：解析出 2 题');
  ok(r.questions[0].question === '下列关于牛顿第二定律的说法正确的是？', '第 1 题题干正确');
  ok(r.questions[0].options.length === 3, '第 1 题选项 3 个（最后一段是答案）');
  ok(r.questions[0].answer === 'A', '第 1 题答案是最后一段');
  ok(r.questions[0].qType === 'single_choice', '第 1 题自动判为 single_choice');
  ok(r.questions[0].subject === 'physics', '第 1 题继承默认学科');
  ok(r.questions[1].options.length === 0 && r.questions[1].answer === '100℃', '第 2 题无选项、答案是最后一段');
  ok(r.questions[1].qType === 'subjective', '第 2 题无选项且题干无空格 → subjective（与 judge.js 口径一致）');
}
{
  const r = C.parseTextImport('只有题干没有分隔符', { subject: 'physics' });
  ok(r.questions.length === 0, '单段文本不产生题目');
  ok(r.errors.length === 1 && r.errors[0].line === 1, '单段文本报错并指出行号');
  ok(/字段不足/.test(r.errors[0].reason), '单段文本错误原因为「字段不足」');
}
{
  const r = C.parseTextImport('题干A|选项A|\n题干B|选项B|答案B', { subject: 'math' });
  ok(r.questions.length === 2, '混合文本：好行保留、坏行报错不丢题');
  ok(r.errors.length === 1 && r.errors[0].line === 1, '混合文本：坏行行号 = 1');
}
{
  const json = JSON.stringify([
    { id: 'X1', subject: 'chemistry', question: '题干一', options: ['A', 'B'], answer: 'B' },
    { id: 'X2', subject: 'chemistry', question: '题干二', answer: '42' }
  ]);
  const r = C.parseTextImport(json, { subject: 'physics' });
  ok(r.questions.length === 2 && r.errors.length === 0, 'JSON 数组：解析出 2 题');
  ok(r.questions[0].id === 'X1' && r.questions[0].subject === 'chemistry', 'JSON 数组：字段原样保留');
}
{
  const r = C.parseTextImport(JSON.stringify({ questions: [{ question: '题干', answer: '1' }] }), {});
  ok(r.questions.length === 1, 'JSON 对象含 questions 数组：解析成功');
}
{
  const r = C.parseTextImport('{ 这不是合法 JSON', {});
  ok(r.questions.length === 0, '非法 JSON：不产生题目');
  ok(r.errors.length === 1 && /JSON 解析失败/.test(r.errors[0].reason), '非法 JSON：给出「JSON 解析失败」原因');
}
{
  const r = C.parseTextImport('   ', {});
  ok(r.errors.length === 1 && r.errors[0].reason === '导入内容为空', '空内容：给出「导入内容为空」');
}

/* ------------------------------------------------------------------ CSV 导入 */
section('CSV 导入解析');

{
  const csv = [
    '题干,选项A,选项B,答案,解析,学科,知识点',
    '水的沸点,100℃,90℃,A,标准大气压下纯水沸点为100℃,physics,物态变化',
    '含有逗号的题干,甲,乙,A,"解析里有个,逗号",physics,力学'
  ].join('\n');
  const r = C.parseCsvImport(csv, { subject: 'physics' });
  ok(r.errors.length === 0, '带表头 CSV：无解析错误');
  ok(r.questions.length === 2, '带表头 CSV：解析出 2 题');
  ok(r.questions[0].question === '水的沸点', 'CSV：题干列映射正确');
  ok(r.questions[0].options.length === 2 && r.questions[0].options[1] === '90℃', 'CSV：选项列映射正确');
  ok(r.questions[0].answer === 'A', 'CSV：答案列映射正确');
  ok(r.questions[0].analysis === '标准大气压下纯水沸点为100℃', 'CSV：解析列映射正确');
  ok(r.questions[0].knowledgePoints.length === 1 && r.questions[0].knowledgePoints[0] === '物态变化', 'CSV：知识点列映射正确');
  ok(r.questions[1].analysis === '解析里有个,逗号', 'CSV：双引号包裹的逗号不被切列');
}
{
  const csv = '题干甲,选项甲,答案甲\n题干乙,选项乙,答案乙';
  const r = C.parseCsvImport(csv, { subject: 'physics' });
  ok(r.questions.length === 2, '无表头 CSV：按「题干,选项…,答案」固定列序解析');
  ok(r.questions[0].question === '题干甲' && r.questions[0].answer === '答案甲', '无表头 CSV：首列题干、末列答案');
}
{
  const csv = '题干,答案\n只有题干,';
  const r = C.parseCsvImport(csv, { subject: 'physics' });
  ok(r.errors.length === 1 && /答案为空/.test(r.errors[0].reason), 'CSV 答案为空：报错但不丢题');
  ok(r.questions.length === 1, 'CSV 答案为空：题目仍保留待预览修正');
}
{
  const r = C.parseCsvImport('', {});
  ok(r.errors.length === 1 && r.errors[0].reason === 'CSV 内容为空', '空 CSV：给出「CSV 内容为空」');
}
{
  const r = C.parseImport('题干A|选项A|答案A', 'x.csv', { subject: 'physics' });
  ok(r.questions.length === 1, 'parseImport：按内容判定（.csv 但内容是管道格式也能解析）');
  const r2 = C.parseImport('题干,选项A,答案A', 'x.csv', { subject: 'physics' });
  ok(r2.questions.length === 1 && r2.questions[0].options.length === 1, 'parseImport：.csv 走 CSV 解析');
}

/* ------------------------------------------------------------------ v2 校验 */
section('v2 题目校验（等价 validateQuestionV2）');

{
  const base = { id: 'V1', subject: 'physics', question: '题干内容足够长', qType: 'single_choice', options: ['甲', '乙'], answer: 'A' };
  const r = C.validateQuestion(base);
  ok(r.ok, '合法单选题：通过');
}
{
  const r = C.validateQuestion({ id: 'V2', subject: 'physics', question: '题干', qType: 'not_a_type', options: ['甲', '乙'], answer: 'A' });
  ok(!r.ok && errFields(r).includes('qType'), '非法 qType：报 qType 字段错');
}
{
  const r = C.validateQuestion({ id: 'V3', subject: 'physics', question: '题干', qType: 'multiple_choice', options: ['甲', '乙', '丙'], answer: ['A'] });
  ok(!r.ok && errFields(r).includes('answer'), '多选只有 1 个字母：报 answer 错');
}
{
  const r = C.validateQuestion({ id: 'V4', subject: 'physics', question: '题干', qType: 'multiple_choice', options: ['甲', '乙'], answer: ['A', 'C'] });
  ok(!r.ok && errFields(r).includes('answer'), '多选答案含选项域外的 C：报 answer 错');
}
{
  const r = C.validateQuestion({ id: 'V5', subject: 'physics', question: '题干', qType: 'multiple_choice', options: ['甲', '乙'], answer: ['A', 'B'] });
  ok(r.ok, '多选 A+B 且都在选项域内：通过');
}
{
  const r = C.validateQuestion({ id: 'V6', subject: 'physics', question: '题干', qType: 'true_false', answer: '也许' });
  ok(!r.ok && errFields(r).includes('answer'), '判断题答案非法：报 answer 错');
}
{
  const r = C.validateQuestion({ id: 'V7', subject: 'physics', question: '题干', qType: 'true_false', answer: true });
  ok(r.ok, '判断题布尔答案：通过');
}
{
  const r = C.validateQuestion({ id: 'V8', subject: 'physics', question: '题干', qType: 'matching', pairs: [['a', 'x'], ['a', 'y']] });
  ok(!r.ok && errFields(r).includes('pairs'), '匹配题左列重复：报 pairs 错');
}
{
  const r = C.validateQuestion({ id: 'V9', subject: 'physics', question: '题干', qType: 'matching', pairs: [['a', 'x']] });
  ok(!r.ok && errFields(r).includes('pairs'), '匹配题只有 1 对：报 pairs 错');
}
{
  const r = C.validateQuestion({ id: 'V10', subject: 'physics', question: '题干', qType: 'matching', pairs: [['a', 'x'], ['b', 'y']] });
  ok(r.ok, '匹配题 2 对不重复：通过');
}
{
  const r = C.validateQuestion({ id: 'V11', subject: 'physics', question: '题干', qType: 'ordering', items: ['甲', '乙', '丙'], answer: [0, 0, 1] });
  ok(!r.ok && errFields(r).includes('answer'), '排序题重复下标：报 answer 错');
}
{
  const r = C.validateQuestion({ id: 'V12', subject: 'physics', question: '题干', qType: 'ordering', items: ['甲', '乙'], answer: [0, 5] });
  ok(!r.ok && errFields(r).includes('answer'), '排序题越界下标：报 answer 错');
}
{
  const r = C.validateQuestion({ id: 'V13', subject: 'physics', question: '题干', qType: 'ordering', items: ['甲', '乙', '丙'], answer: [0, 1] });
  ok(!r.ok && errFields(r).includes('answer'), '排序题不是完整排列：报 answer 错');
}
{
  const r = C.validateQuestion({ id: 'V14', subject: 'physics', question: '题干', qType: 'ordering', items: ['甲', '乙', '丙'], answer: [2, 0, 1] });
  ok(r.ok, '排序题完整排列：通过');
}
{
  const r = C.validateQuestion({ id: 'V15', subject: 'physics', question: '题干', qType: 'fill', answer: '' });
  ok(!r.ok && errFields(r).includes('answer'), '填空题答案为空：报 answer 错');
}
{
  const r = C.validateQuestion({ id: 'V16', subject: 'physics', question: '题干', qType: 'fill', judgeMode: 'weird', answer: 'x' });
  ok(!r.ok && errFields(r).includes('judgeMode'), '非法 judgeMode：报 judgeMode 错');
}
{
  const r = C.validateQuestion({ id: '', subject: 'nope', question: '', qType: 'subjective', answer: '' });
  ok(!r.ok && errFields(r).includes('id') && errFields(r).includes('subject') && errFields(r).includes('question'),
    '缺 id / 非法学科 / 空题干：逐字段报错');
}
{
  const r = C.validateQuestion({ id: 'V17', subject: 'physics', question: '题干', qType: 'single_choice', options: ['甲', '乙'], answer: 'C' });
  ok(!r.ok && /不在选项域/.test(r.errors.map((e) => e.message).join(' ')), '单选答案不在选项域：报 answer 错');
}

/* ------------------------------------------------------------------ 贡献包导出 */
section('贡献包导出格式');

const sampleQuestions = [
  {
    id: 'UP_physics_1', subject: 'physics', qType: 'single_choice',
    question: '下列关于匀速圆周运动的说法正确的是？',
    options: ['向心力指向圆心', '速度大小不变', '角速度为零', '加速度为零'],
    answer: 'A', analysis: '匀速圆周运动的向心力指向圆心，速度大小不变而方向不断改变。',
    knowledgePoints: ['圆周运动'], difficulty: '基础', source: 'manual'
  },
  {
    id: 'UP_physics_2', subject: 'physics', qType: 'fill',
    question: '物体做自由落体运动的加速度大小为 ____ m/s²。',
    answer: '9.8', analysis: '自由落体是初速度为零的匀加速直线运动，加速度为重力加速度 g。',
    knowledgePoints: ['自由落体'], difficulty: '中等', source: 'import'
  },
  {
    id: 'UP_physics_3', subject: 'physics', qType: 'multiple_choice',
    question: '下列属于机械能守恒条件的有？',
    options: ['只有重力做功', '只有弹力做功', '无摩擦', '有空气阻力'],
    answer: ['A', 'C'], analysis: '机械能守恒的条件是只有重力或系统内弹力做功。',
    knowledgePoints: ['机械能'], difficulty: '较难', source: 'manual'
  }
];

{
  const pkg = C.buildContribPackage(sampleQuestions, { year: 2026 });
  ok(pkg.files.length === 3, '导出 3 个投稿文件');
  ok(pkg.skipped.length === 0, '没有题目被跳过');
  const first = pkg.files[0].question;
  ok(/^[A-Za-z0-9_-]+$/.test(first.id), '投稿 id 符合 schema 字符集');
  ok(first.subject === 'physics', '投稿含 subject');
  ok(first.year === 2026 && Number.isInteger(first.year), '投稿 year 是整数');
  ok(first.type === '单选题', '投稿 type 是中文题型');
  ok(typeof first.answer === 'string' && first.answer === 'A', '投稿 answer 是单字母字符串');
  ok(Array.isArray(first.options) && first.options.length === 4, '单选题保留 options');
  ok(first.analysis.length >= 10, '投稿 analysis 至少 10 字');
  ok(first.difficulty === 'easy', '中文难度映射为 easy');
  ok(first.knowledgePoints.length === 1, '投稿 knowledgePoints 是数组');
  const third = pkg.files[2].question;
  ok(third.options === undefined, '多选题导出时丢弃 options（schema 要求有 options 时 answer 只能是单字母）');
  ok(third.answer === 'AC', '多选题导出为字母串');
  ok(third.qType === 'multiple_choice', '投稿保留 qType 供合并后判题');
}
{
  const pkg = C.buildContribPackage([
    { id: 'UP_x', subject: 'physics', qType: 'single_choice', question: '短', options: ['甲', '乙'], answer: 'A', analysis: '解析' }
  ], { year: 2026 });
  ok(pkg.files.length === 0 && pkg.skipped.length === 1, '题干过短（<4 字）的题被跳过并给出原因');
}
{
  const pkg = C.buildContribPackage([
    { id: 'UP_y', subject: 'physics', qType: 'single_choice', question: '题干足够长了吗', options: ['甲'], answer: 'A', analysis: '解析文字' }
  ], { year: 2026 });
  ok(pkg.files.length === 0 && pkg.skipped.length === 1, '选项不足 2 个的题被跳过（校验不通过）');
}
{
  const pkg = C.buildContribPackage(sampleQuestions, { year: 1999 });
  ok(pkg.files[0].question.year === 2018, 'year 越界被夹到 schema 允许的 2018');
  const pkg2 = C.buildContribPackage(sampleQuestions, { year: 2099 });
  ok(pkg2.files[0].question.year === 2026, 'year 越界被夹到 schema 允许的 2026');
}

/* 用仓库真实的投稿校验器复核导出产物 */
{
  const pkg = C.buildContribPackage(sampleQuestions, { year: 2026 });
  const tmp = mkdtempSync(join(tmpdir(), 'hspcb-contrib-'));
  let allOk = true;
  let output = '';
  try {
    for (const f of pkg.files) {
      const p = join(tmp, f.filename);
      writeFileSync(p, f.json, 'utf8');
      try {
        output += execFileSync(process.execPath, [join(ROOT, 'scripts', 'validate-contrib.mjs'), p], {
          encoding: 'utf8', cwd: ROOT
        });
      } catch (e) {
        allOk = false;
        output += (e.stdout || '') + (e.stderr || '');
      }
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  ok(allOk, '导出产物通过 scripts/validate-contrib.mjs（= npm run check:contrib 同一校验器）');
  if (!allOk) console.error(output.slice(0, 2000));
}

console.log('\nuser-pack 单测: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
