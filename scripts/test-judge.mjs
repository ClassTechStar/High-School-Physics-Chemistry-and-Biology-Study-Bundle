#!/usr/bin/env node
/**
 * test-judge.mjs — 判题内核纯函数单测（v1.12 S0 / T0.4）
 * 直接 import 1.12/js/modules/judge.js（仓库根 package.json 为 type: module）。
 * 覆盖优化方案 §5.1 的六类可判题型，每类 ≥5 例。
 */
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, APP_DIR, 'js', 'modules', 'judge.js');
const J = await import(pathToFileURL(SRC).href);

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('  ✓', msg); }
  else { fail++; console.error('  ✗', msg); }
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* ─────────── 题型枚举 ─────────── */
console.log('=== 题型枚举 ===');
ok(J.QUESTION_TYPES.length === 11, 'qType 枚举共 11 类（v1.13 增 numeric/expression/number_line/coordinate_graph）');
ok(J.QUESTION_TYPES.indexOf('multiple_choice') !== -1
  && J.QUESTION_TYPES.indexOf('true_false') !== -1
  && J.QUESTION_TYPES.indexOf('matching') !== -1
  && J.QUESTION_TYPES.indexOf('ordering') !== -1
  && J.QUESTION_TYPES.indexOf('fill') !== -1
  && J.QUESTION_TYPES.indexOf('subjective') !== -1
  && J.QUESTION_TYPES.indexOf('numeric') !== -1
  && J.QUESTION_TYPES.indexOf('expression') !== -1
  && J.QUESTION_TYPES.indexOf('number_line') !== -1
  && J.QUESTION_TYPES.indexOf('coordinate_graph') !== -1, 'v2 四类新题型 + fill/subjective + v1.13 四类结构化题型均在枚举内');
ok(J.AUTO_GRADABLE_TYPES.length === 10 && J.AUTO_GRADABLE_TYPES.indexOf('subjective') === -1,
  '可自动判分题型 10 类，主观题不入列');

/* ─────────── classifyQuestion ─────────── */
console.log('\n=== classifyQuestion ===');
ok(J.classifyQuestion({ qType: 'ordering', items: ['a', 'b'], answer: [1, 0] }) === 'ordering', '显式 qType 优先');
ok(J.classifyQuestion({ options: ['A', 'B'], answer: 'A' }) === 'single_choice', '有选项 → 单选');
ok(J.classifyQuestion({ options: ['A', 'B', 'C'], answer: ['A', 'C'] }) === 'multiple_choice', '答案形如字母数组 → 多选');
ok(J.classifyQuestion({ answer: true, question: 'x' }) === 'true_false', '布尔答案 → 判断题');
ok(J.classifyQuestion({ pairs: [['a', 'b'], ['c', 'd']] }) === 'matching', 'pairs → 匹配题');
ok(J.classifyQuestion({ items: ['a', 'b'], answer: [1, 0] }) === 'ordering', 'items → 排序题');
ok(J.classifyQuestion({ question: 'x', answer: '答案' }) === 'subjective', '无形状信息 → 主观题');
ok(J.classifyQuestion(null) === 'subjective', '空题 → 主观题');

/* ─────────── isAutoGradable ─────────── */
console.log('\n=== isAutoGradable ===');
ok(J.isAutoGradable({ options: ['A', 'B'], answer: 'A' }), '选择题可自动判分');
ok(J.isAutoGradable({ qType: 'fill', question: '答案是____', answer: '2' }), '单空填空可自动判分');
ok(!J.isAutoGradable({ qType: 'fill', question: '答案是____', answer: 'x'.repeat(80) }), '超长答案不自动判分');
ok(!J.isAutoGradable({ qType: 'fill', question: '没有空格标记', answer: '2' }), '题干无空格标记不自动判分');
ok(!J.isAutoGradable({ question: '写一篇作文', answer: '略' }), '主观题不自动判分');

/* ─────────── 单选 ─────────── */
console.log('\n=== judgeSingleChoice ===');
ok(J.judgeSingleChoice('A', 'A').correct, 'A 对 A');
ok(!J.judgeSingleChoice('B', 'A').correct, 'B 对 A 判错');
ok(J.judgeSingleChoice('a', 'A').correct, '小写字母等价');
ok(!J.judgeSingleChoice('', 'A').correct, '未作答判错');
ok(J.judgeSingleChoice(' C ', 'C').correct, '含空格仍可判对');
ok(same(J.judgeSingleChoice('B', 'A').expected, 'A'), '返回标准答案');

/* ─────────── 多选 ─────────── */
console.log('\n=== judgeMultipleChoice ===');
ok(J.judgeMultipleChoice(['A', 'C'], ['A', 'C']).correct, 'AC 对 AC');
ok(J.judgeMultipleChoice(['C', 'A'], ['A', 'C']).correct, '顺序无关');
ok(J.judgeMultipleChoice('AC', ['A', 'C']).correct, '紧凑写法 "AC" 可判');
ok(!J.judgeMultipleChoice(['A'], ['A', 'C']).correct, '漏选判错');
ok(!J.judgeMultipleChoice(['A', 'B', 'C'], ['A', 'C']).correct, '多选判错');
ok(same(J.judgeMultipleChoice(['A'], ['A', 'C']).missed, ['C']), '返回漏选项');
ok(same(J.judgeMultipleChoice(['A', 'D'], ['A', 'C']).extra, ['D']), '返回多选项');
ok(!J.judgeMultipleChoice([], ['A']).correct, '未作答判错');

/* ─────────── 判断 ─────────── */
console.log('\n=== judgeTrueFalse ===');
ok(J.judgeTrueFalse(true, true).correct, 'true 对 true');
ok(J.judgeTrueFalse(false, true).correct === false, 'false 对 true 判错');
ok(J.judgeTrueFalse('正确', true).correct, '"正确" 视为 true');
ok(J.judgeTrueFalse('错', false).correct, '"错" 视为 false');
ok(!J.judgeTrueFalse('maybe', true).correct, '无法解析的作答判错');
ok(J.judgeTrueFalse('T', true).correct, '"T" 视为 true');
ok(J.toBoolean('是') === true && J.toBoolean('否') === false && J.toBoolean('x') === null, 'toBoolean 映射正确');

/* ─────────── 匹配 ─────────── */
console.log('\n=== judgeMatching ===');
const pairs = [['反应物', '产物'], ['催化剂', '中间体']];
ok(J.judgeMatching([['反应物', '产物'], ['催化剂', '中间体']], pairs).correct, '全对');
ok(!J.judgeMatching([['反应物', '中间体'], ['催化剂', '产物']], pairs).correct, '互换判错');
ok(!J.judgeMatching([['反应物', '产物']], pairs).correct, '漏配判错');
ok(J.judgeMatching({ '反应物': '产物', '催化剂': '中间体' }, pairs).correct, '对象写法可判');
ok(!J.judgeMatching([], pairs).correct, '未作答判错');
ok(J.judgeMatching([['反应物', '产物'], ['催化剂', '中间体']], pairs).wrongCount === 0, 'wrongCount 统计正确');

/* ─────────── 排序 ─────────── */
console.log('\n=== judgeOrdering ===');
const items = ['加热', '溶解', '过滤', '蒸发'];
ok(J.judgeOrdering([0, 1, 2, 3], [0, 1, 2, 3], items).correct, '顺序正确');
ok(!J.judgeOrdering([1, 0, 2, 3], [0, 1, 2, 3], items).correct, '顺序错误判错');
ok(J.judgeOrdering(['加热', '溶解', '过滤', '蒸发'], [0, 1, 2, 3], items).correct, '文本序列可判');
ok(!J.judgeOrdering([], [0, 1, 2, 3], items).correct, '未作答判错');
ok(!J.judgeOrdering([0, 1, 2], [0, 1, 2, 3], items).correct, '长度不足判错');
ok(J.judgeOrdering([0, 1, 2, 3], [0, 1, 2, 3], items).reason === 'exact', 'reason 为 exact');

/* ─────────── 填空规范化 ─────────── */
console.log('\n=== judgeFill / normalizeAnswer ===');
ok(J.judgeFill('2', '2').correct, '完全一致');
ok(J.judgeFill(' 2 ', '2').correct, '去空格后一致');
ok(J.judgeFill('２', '2').correct, '全角数字等价');
ok(J.judgeFill('1/2', '\\frac{1}{2}').correct, 'LaTeX 分数等价');
ok(J.judgeFill('½', '1/2').correct, 'Unicode 分数等价');
ok(J.judgeFill('√2', '\\sqrt{2}').correct, 'LaTeX 根号等价');
ok(J.judgeFill('H2O', 'H₂O').correct, '下标等价');
ok(J.judgeFill('2', '2。').correct, '尾部标点被忽略');
ok(!J.judgeFill('3', '2').correct, '答案不同判错');
ok(!J.judgeFill('', '2').correct, '未作答判错');
ok(J.judgeFill('x=1', 'x = 1').correct, '等号两侧空格被忽略');
ok(J.judgeFill('0.5', '.5').correct, '小数前导零等价');
ok(J.judgeFill('甲', '甲；乙').correct, '单空题的同义答案列表命中');
ok(!J.judgeFill('甲', '甲；乙', '第一个空____第二个空____').correct, '多空题不按同义拆');
ok(same(J.judgeFill('3', '2').expected, '2'), '填空返回标准答案');
ok(J.countBlanks('第一个空____第二个空____') === 2, 'countBlanks 统计多空');
ok(J.countBlanks('答案是____') === 1, 'countBlanks 统计单空');
ok(J.normalizeAnswer('Ａ') === 'a', 'normalizeAnswer 全角+小写');
ok(J.normalizeAnswer('H₂O') === 'h2o', 'normalizeAnswer 下标折算');

/* ─────────── 改错题（修正对）判分 ─────────── */
console.log('\n=== judgeCorrections / parseCorrections ===');
ok(J.judgeCorrections('them -> it; that -> what', 'them -> it; that -> what').correct, '照抄参考答案判对');
ok(J.judgeCorrections('it, what', 'them -> it; that -> what').correct, '只写改正词也算对');
ok(!J.judgeCorrections('it', 'them -> it; that -> what').correct, '漏改一处判错');
ok(!J.judgeCorrections('with, what', 'them -> it; that -> what').correct, '词边界敏感（with 不算 it）');
ok(!J.judgeCorrections('', 'them -> it').correct, '未作答判错');
ok(same(J.parseCorrections('them -> it; that -> what'), ['it', 'what']), 'parseCorrections 取箭头右侧');
ok(same(J.parseCorrections('interested -> interesting'), ['interesting']), 'parseCorrections 单对');
ok(J.tokenize('Fill in the blank.').length === 4, 'tokenize 切出 4 个词元');
ok(J.tokenize('').length === 0, 'tokenize 空串返回空数组');
ok(J.judgeQuestion({ qType: 'fill', judgeMode: 'corrections', question: '改正', answer: 'them -> it' }, 'it').correct,
  '统一入口：judgeMode=corrections 走改错判分');

/* ─────────── 统一入口 ─────────── */
console.log('\n=== judgeQuestion 统一入口 ===');
ok(J.judgeQuestion({ options: ['A', 'B'], answer: 'A' }, 'A').correct, '统一入口：单选');
ok(J.judgeQuestion({ options: ['A', 'B', 'C'], answer: ['A', 'C'] }, ['A', 'C']).correct, '统一入口：多选');
ok(J.judgeQuestion({ qType: 'true_false', answer: true }, true).correct, '统一入口：判断');
ok(J.judgeQuestion({ qType: 'matching', pairs: pairs }, [['反应物', '产物'], ['催化剂', '中间体']]).correct, '统一入口：匹配');
ok(J.judgeQuestion({ qType: 'ordering', items: items, answer: [0, 1, 2, 3] }, [0, 1, 2, 3]).correct, '统一入口：排序');
ok(J.judgeQuestion({ qType: 'fill', question: '答案是____', answer: '2' }, '2').correct, '统一入口：填空');
var subjective = J.judgeQuestion({ question: '写一篇作文', answer: '略' }, '我的作文');
ok(!subjective.correct && subjective.kind === 'subjective' && !subjective.auto, '统一入口：主观题不自判');
ok(J.judgeQuestion({ options: ['A', 'B'], answer: 'A' }, 'A').kindLabel === '单选题', '题型中文标签可取');

console.log(`\njudge 单测: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
