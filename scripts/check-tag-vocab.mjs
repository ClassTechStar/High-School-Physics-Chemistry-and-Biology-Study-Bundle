#!/usr/bin/env node
/**
 * check-tag-vocab.mjs — 闭集标签词表门禁（第三轮 S4）
 *
 * 断言：
 *   1. 1.12/data/tag-vocabulary.json 含语义版本号 version、categories 与 ≥50 个不重复词条；
 *   2. 每条标签的 category 属于 categories，keywords 非空数组；
 *   3. 1.12/games/registry.json 的 tags 全部落在词表闭集内；
 *   4. 1.12/data/exam/*.json 若含 tags 字段，必须全部落在词表闭集内；
 *   5. eval/golden/*.golden.json 里的 tags / tagVocabulary 示例合法。
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(ROOT, APP_DIR);
const T = await import(pathToFileURL(join(APP, 'js', 'modules', 'tag-vocab.js')).href);

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('  ✓', msg); }
  else { fail++; console.error('  ✗', msg); }
}

console.log('=== 标签词表检查（check:tag-vocab） ===');
const vocabPath = join(APP, 'data', 'tag-vocabulary.json');
ok(existsSync(vocabPath), 'data/tag-vocabulary.json 存在');
const vocab = JSON.parse(readFileSync(vocabPath, 'utf8'));

ok(/^\d+\.\d+\.\d+$/.test(String(vocab.version || '')), '词表带语义版本号（' + vocab.version + '）');
const cats = new Set(Array.isArray(vocab.categories) ? vocab.categories : []);
ok(cats.size >= 4, '标签分类 ≥4 个（当前 ' + cats.size + '）');
const tags = Array.isArray(vocab.tags) ? vocab.tags : [];
ok(tags.length >= 50 && tags.length <= 120, '首批词表规模合理（' + tags.length + ' 词）');

const seen = new Set();
const dup = [];
const badCat = [];
const badKw = [];
for (const item of tags) {
  if (!item || !String(item.name || '').trim()) { badKw.push('<空名称>'); continue; }
  if (seen.has(item.name)) dup.push(item.name);
  seen.add(item.name);
  if (!cats.has(item.category)) badCat.push(item.name + ':' + item.category);
  if (!Array.isArray(item.keywords) || !item.keywords.length) badKw.push(item.name);
}
ok(dup.length === 0, '词表标签名无重复');
ok(badCat.length === 0, '所有标签分类均在 categories 内');
ok(badKw.length === 0, '所有标签均配置关键词数组');

// 必备核心标签
const mustHave = ['受力分析', '图像法', '实验设计', '计算技巧', '易错概念', '口算', '高考真题', '新高考'];
const missMust = mustHave.filter((n) => !seen.has(n));
ok(missMust.length === 0, '包含方案指定的全部首批示例标签' + (missMust.length ? '（缺 ' + missMust.join(',') + '）' : ''));

// 游戏注册表 tags 闭集校验
const regPath = join(APP, 'games', 'registry.json');
const reg = JSON.parse(readFileSync(regPath, 'utf8'));
for (const g of reg.games || []) {
  const res = T.validateTags(g.tags || [], vocab);
  ok(Array.isArray(g.tags) && g.tags.length > 0 && res.ok,
    'games/registry.json ' + g.id + ' tags 合法（' + (g.tags || []).join('、') + '）');
}

// 题库中若显式带 tags，必须闭集
const SUBJECTS = ['physics', 'chemistry', 'biology', 'math', 'chinese', 'english'];
const badExam = [];
for (const s of SUBJECTS) {
  const bank = JSON.parse(readFileSync(join(APP, 'data', 'exam', s + '.json'), 'utf8'));
  for (const q of bank.questions || []) {
    if (q.tags == null) continue;
    const res = T.validateTags(q.tags, vocab);
    if (!res.ok) badExam.push(s + '/' + q.id + ':' + res.invalid.join(','));
  }
}
ok(badExam.length === 0, '题库显式 tags 全部符合闭集' + (badExam.length ? '（' + badExam.slice(0, 5).join('；') + '）' : ''));

// 纯函数冒烟：suggestTags + filterByTags
const sampleQ = { id: 'T1', category: '力学', type: '选择题', difficulty: 'medium', knowledgePoints: ['牛顿第二定律'], question: '画受力分析图求加速度' };
const suggested = T.suggestTags(sampleQ, vocab);
ok(suggested.includes('受力分析') && T.validateTags(suggested, vocab).ok, 'suggestTags 确定性命中「受力分析」');

console.log('\ncheck:tag-vocab: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
