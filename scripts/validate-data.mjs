#!/usr/bin/env node
/**
 * validate-data.mjs — HSPCB 数据层校验与题库质检
 *
 * 用法:
 * node scripts/validate-data.mjs
 * node scripts/validate-data.mjs --json # 机器可读输出
 * node scripts/validate-data.mjs --sample 50 # 题库抽样质检条数
 *
 * 退出码: 0=通过(可有 warning); 1=存在 error
 */
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadExamBank } from './lib/exam-bank.mjs';
import { verifyAnswer } from './lib/verify-expr.mjs';
import { APP_DIR } from './lib/app-dir.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const DATA = join(ROOT, APP_DIR, 'data');
const TAG_VOCAB_PATH = join(DATA, 'tag-vocabulary.json');
const TAG_VOCAB_SET = existsSync(TAG_VOCAB_PATH)
  ? new Set((JSON.parse(readFileSync(TAG_VOCAB_PATH, 'utf8')).tags || []).map((t) => String(t.name || '').trim()))
  : null;
const SUBJECTS = ['physics', 'chemistry', 'biology', 'math', 'chinese', 'english'];
const SUBJECT_LABEL = {
  physics: '物理', chemistry: '化学', biology: '生物',
  math: '数学', chinese: '语文', english: '英语',
};

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const sampleIdx = args.indexOf('--sample');
const SAMPLE_N = sampleIdx >= 0 ? Number(args[sampleIdx + 1]) || 50 : 50;

/** @type {{level:'error'|'warn', file:string, msg:string, id?:string}[]} */
const findings = [];

function error(file, msg, id) {
  findings.push({ level: 'error', file, msg, id });
}
function warn(file, msg, id) {
  findings.push({ level: 'warn', file, msg, id });
}

function readJson(rel) {
  const abs = join(DATA, rel);
  if (!existsSync(abs)) {
    error(rel, '文件不存在');
    return null;
  }
  try {
    return JSON.parse(readFileSync(abs, 'utf8'));
  } catch (e) {
    error(rel, `JSON 解析失败: ${e.message}`);
    return null;
  }
}

function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}

function isStringArray(v) {
  return Array.isArray(v) && v.every((x) => isNonEmptyString(x));
}

/* ───────────────────────── knowledge ───────────────────────── */

function validateKnowledge(subject) {
  const rel = `${subject}/knowledge.json`;
  const data = readJson(rel);
  if (!data) return null;

  if (!data.subject) error(rel, '缺少 subject 字段');
  if (!Array.isArray(data.chapters) || data.chapters.length === 0) {
    error(rel, 'chapters 必须为非空数组');
    return null;
  }

  const topicIds = new Set();
  const topicNames = new Set();
  let topicCount = 0;

  data.chapters.forEach((ch, ci) => {
    const ctag = `chapters[${ci}]`;
    if (!isNonEmptyString(ch.id)) error(rel, `${ctag}.id 缺失`);
    if (!isNonEmptyString(ch.name)) error(rel, `${ctag}.name 缺失`);
    if (!Array.isArray(ch.topics)) {
      error(rel, `${ctag}.topics 必须为数组`);
      return;
    }
    ch.topics.forEach((tp, ti) => {
      const ttag = `${ctag}.topics[${ti}]`;
      topicCount += 1;
      if (!isNonEmptyString(tp.id)) error(rel, `${ttag}.id 缺失`);
      else if (topicIds.has(tp.id)) error(rel, `${ttag}.id 重复: ${tp.id}`, tp.id);
      else topicIds.add(tp.id);

      if (!isNonEmptyString(tp.name)) error(rel, `${ttag}.name 缺失`);
      else topicNames.add(tp.name.trim());

      for (const field of ['keyPoints', 'commonMistakes']) {
        if (!isStringArray(tp[field]) || tp[field].length === 0) {
          warn(rel, `${ttag}.${field} 为空或非字符串数组`, tp.id);
        }
      }
      if (tp.formulas != null && !isStringArray(tp.formulas)) {
        warn(rel, `${ttag}.formulas 应为字符串数组`, tp.id);
      }
      if (tp.examTips != null && !isStringArray(tp.examTips)) {
        warn(rel, `${ttag}.examTips 应为字符串数组`, tp.id);
      }
    });
  });

  /* v1.13 S1：先修边校验（优化方案 §6.4）
       · prerequisites[].id 必须存在、不得指向自身；
       · strength 只取 hard / soft；reason 必填（诊断回溯的理由来源）；
       · 全图必须无环 —— 有环时拓扑序与路径会退化，必须在数据层拦住。 */
  const edges = [];
  const edgeProblems = [];
  data.chapters.forEach((ch, ci) => {
    (ch.topics || []).forEach((tp, ti) => {
      if (tp.prerequisites == null) return;
      if (!Array.isArray(tp.prerequisites)) {
        error(rel, `chapters[${ci}].topics[${ti}].prerequisites 应为数组`, tp.id);
        return;
      }
      tp.prerequisites.forEach((pre, pi) => {
        const ptag = `chapters[${ci}].topics[${ti}].prerequisites[${pi}]`;
        if (!pre || typeof pre !== 'object') { error(rel, `${ptag} 应为对象`, tp.id); return; }
        if (!isNonEmptyString(pre.id)) { error(rel, `${ptag}.id 缺失`, tp.id); return; }
        if (pre.id === tp.id) { error(rel, `${ptag} 指向自身（自环）`, tp.id); return; }
        if (!topicIds.has(pre.id)) { error(rel, `${ptag}.id "${pre.id}" 不是本科专题`, tp.id); return; }
        if (!['hard', 'soft'].includes(String(pre.strength))) {
          error(rel, `${ptag}.strength "${pre.strength}" 不合法（hard/soft）`, tp.id);
        }
        if (!isNonEmptyString(pre.reason)) error(rel, `${ptag}.reason 为空（先修边必须写清理由）`, tp.id);
        if (pre.source != null && !['teacher', 'textbook', 'inferred'].includes(String(pre.source))) {
          warn(rel, `${ptag}.source "${pre.source}" 不在 teacher/textbook/inferred 内`, tp.id);
        }
        edges.push([pre.id, tp.id]);
      });
    });
  });
  if (edges.length) {
    const adj = new Map();
    for (const id of topicIds) adj.set(id, []);
    for (const [parent, child] of edges) adj.get(parent).push(child);
    const color = new Map();
    const stack = [];
    const walk = (u) => {
      color.set(u, 1);
      stack.push(u);
      for (const v of adj.get(u) || []) {
        const c = color.get(v) || 0;
        if (c === 1) {
          const at = stack.indexOf(v);
          edgeProblems.push(stack.slice(at).concat(v).join(' → '));
        } else if (c === 0) walk(v);
      }
      stack.pop();
      color.set(u, 2);
    };
    for (const id of topicIds) if (!color.get(id)) walk(id);
    for (const cyc of edgeProblems) error(rel, `先修图存在环：${cyc}`);
  }

  if (!Array.isArray(data.experiments)) warn(rel, 'experiments 缺失或非数组');
  {
    const tp = data.testPapers;
    const okArray = Array.isArray(tp);
    const okObject = tp && typeof tp === 'object' && Object.values(tp).some((v) => Array.isArray(v));
    if (!okArray && !okObject) {
      warn(rel, 'testPapers 缺失或结构无法识别（应为数组或 {level: 题[]}）');
    }
  }

  const withPrereq = [...topicIds].filter((id) => {
    for (const ch of data.chapters) {
      for (const tp of ch.topics || []) {
        if (tp.id === id) return Array.isArray(tp.prerequisites) && tp.prerequisites.length > 0;
      }
    }
    return false;
  }).length;

  return { topicIds, topicNames, topicCount, chapters: data.chapters.length, edges: edges.length, withPrereq };
}

/* ───────────────────────── thesaurus ───────────────────────── */

function validateThesaurus(knowledgeIndex) {
  const rel = 'knowledgePoints-thesaurus.json';
  const data = readJson(rel);
  if (!data || !data.subjects) return;

  for (const subject of SUBJECTS) {
    const kn = knowledgeIndex[subject];
    const th = data.subjects[subject];
    if (!th) {
      warn(rel, `缺少学科 ${subject}`);
      continue;
    }
    // thesaurus 结构: subjects.<subj>.{canonical, aliases} 或 topics 映射
    const entries = th.topics || th.canonical || th;
    if (!entries || typeof entries !== 'object') {
      warn(rel, `${subject} 结构无法识别，跳过对齐`);
      continue;
    }
    if (!kn) continue;

    // 宽松校验: 若存在 name 数组/对象，检查是否覆盖 knowledge topic 名
    const names = Array.isArray(entries)
      ? entries.map((e) => (typeof e === 'string' ? e : e.name)).filter(Boolean)
      : Object.keys(entries);

    if (!names.length) continue;

    let matched = 0;
    for (const name of names) {
      if (kn.topicNames.has(String(name).trim())) matched += 1;
    }
    const ratio = matched / names.length;
    if (ratio < 0.5) {
      warn(rel, `${subject}: 词表与 knowledge topic 名重合率仅 ${(ratio * 100).toFixed(0)}% (${matched}/${names.length})`);
    }
  }
}

/* ───────────────────────── exam bank ───────────────────────── */

const INTERNAL_NOTE_PATTERNS = [
  /修正后/,
  /此处原题/,
  /\bTODO\b/i,
  /\bFIXME\b/i,
  /待改/,
  /待补/,
  /xxx/i,
  /占位/,
  /placeholder/i,
  /原题数据需调整/,
];

const CHOICE_TYPES = ['选择题', '选择', '单选', '多选', 'choice'];

function isChoiceType(t) {
  if (!t) return false;
  return CHOICE_TYPES.some((k) => String(t).includes(k));
}

/**
 * 解析正文中显式声明答案字母的写法（"故选A" / "正确答案为B" / "答案：C" / "应选D"）。
 * v1.3 回归点：T8 答案分布均衡化把正确选项「内容」在 A/B/C/D 间整体互换并同步改了
 * q.answer，却没有同步改写解析里以自然语言写死的字母 —— 导致 161 题学生端自相矛盾。
 * 本规则把这类「解析与答案键冲突」变成硬错误，防止再次回归。
 */
const ANALYSIS_ANSWER_LETTER =
  /(?:故?选(?:正确(?:选项|答案))?|答案(?:是|为)?|正确选项(?:是|为)?|应选)\s*[:：]?\s*([A-D])\b/gi;

/**
 * 内容去重指纹（）：题干 + 选项集合 + 正确选项内容。
 * 选项按内容排序，因此「同一道题仅选项顺序不同」也会被识别为重复；
 * 只对 ≥2 个选项的选择题启用，避免无选项的英语填空题（题干为通用指令、
 * 正文在 passage 字段）被误判。
 */
function contentFingerprint(q) {
  if (!isChoiceType(q.type) || !Array.isArray(q.options) || q.options.length < 2) return null;
  if (!isNonEmptyString(q.answer) || !/^[A-F]$/.test(q.answer.trim().toUpperCase())) return null;
  const ci = q.answer.trim().toUpperCase().charCodeAt(0) - 65;
  if (ci >= q.options.length) return null;
  const norm = (s) => String(s ?? '')
    .replace(/\s+/g, '')
    .replace(/[\u3000，。；：、？！""''（）()【】\[\]《》<>.,;:!?"'`~～·\-—_/\\|]/g, '')
    .toLowerCase();
  const opts = q.options.map(norm).sort().join('|');
  return `${norm(q.question)}||${opts}||${norm(q.options[ci])}`;
}

// 题目合法字段白名单。字段名拼错不会让 JSON 失效，却会让对应功能静默丢数据：
// 实证——BIO_2024_07 的 key 写成中文「知识要点」，knowledgePoints 缺失，
// 该题的考点关联/错题归因/搜索索引全部落空，而旧校验器一句都不报。
const QUESTION_FIELDS = new Set([
  'id', 'year', 'type', 'difficulty', 'points', 'category',
  'question', 'answer', 'analysis', 'knowledgePoints', 'options', 'passage',
  // v2 题型契约（优化方案 §5.1）：type 保持中文标签不动，新题型走 qType
  'qType', 'pairs', 'items', 'judgeMode', 'shuffle',
  // v1.13 方案 §10：数值/表达式/数轴/坐标图新题型的判分参数
  'tolerance', 'unit', 'unitRequired', 'accept', 'vars',
  // v1.13 S3 题库治理（方案 §14）：分级 / 来源 / 内容寻址 / 答案审计
  'grade', 'gradeSource', 'gradeBasis', 'source', 'contentHash', 'verify', 'audits', 'image', 'tags',
]);

/** 题库分级枚举（方案 §14.1：S 金标 / A 留 / B 待改 / C 重修 / D 删）。 */
const GRADES = new Set(['S', 'A', 'B', 'C', 'D']);

/** 来源类型（方案 §14.3）：unverified 表示「字段已就位、出处待人工登记」。 */
const SOURCE_KINDS = new Set(['original', 'adapted', 'verbatim', 'unverified']);

/**
 * v1.13 S3：题库治理字段校验。
 * 分级/来源只校验「字段在不在、取值合不合法」，不替人判断科学正确性——
 * 这正是方案 §14.2 的「答案审计前置」：自动校验只查结构。
 */
function validateGovernance(q, tag, id, rel) {
  if (q.grade != null && !GRADES.has(String(q.grade))) {
    error(rel, `${tag}: grade "${q.grade}" 不在 S/A/B/C/D 内`, id);
  }
  if (q.grade != null && !isNonEmptyString(q.gradeSource)) {
    warn(rel, `${tag}: 有 grade 却没有 gradeSource（无法追溯分级依据）`, id);
  }
  if (q.source != null) {
    if (typeof q.source !== 'object' || Array.isArray(q.source)) {
      error(rel, `${tag}: source 应为 { kind, paper?, year?, url?, license? }`, id);
    } else if (!SOURCE_KINDS.has(String(q.source.kind))) {
      error(rel, `${tag}: source.kind "${q.source.kind}" 不在 original/adapted/verbatim/unverified 内`, id);
    }
  }
  if (q.contentHash != null && !/^sha256:[0-9a-f]{16,64}$/.test(String(q.contentHash))) {
    error(rel, `${tag}: contentHash 应为 sha256:<hex>`, id);
  }
  if (q.verify != null && !isNonEmptyString(q.verify)) {
    warn(rel, `${tag}: verify 为空字符串，等于没有可验算表达式`, id);
  }
  if (q.audits != null) {
    if (!Array.isArray(q.audits)) {
      warn(rel, `${tag}: audits 应为数组`, id);
    } else {
      for (const a of q.audits) {
        if (!a || !isNonEmptyString(a.by) || !isNonEmptyString(a.at)) {
          warn(rel, `${tag}: audits 每条应有 by / at / verdict`, id);
        }
      }
    }
  }
  if (q.image != null) {
    if (typeof q.image !== 'object' || Array.isArray(q.image) || !isNonEmptyString(q.image.file)) {
      error(rel, `${tag}: image 应为 { file, caption?, source?, license?, credit? }`, id);
    } else if (q.image.source == null || q.image.license == null) {
      warn(rel, `${tag}: 配图缺 source/license（方案 §14.3 要求许可可查）`, id);
    }
  }
}

/** v2 可交互题型枚举（与 1.12/js/modules/judge.js 的 QUESTION_TYPES 一致）。 */
const V2_TYPES = new Set([
  'single_choice', 'multiple_choice', 'true_false', 'matching', 'ordering', 'fill',
  'numeric', 'expression', 'number_line', 'coordinate_graph', 'subjective',
]);

/**
 * v2 题型契约校验。
 * qType 决定这道题「能不能自动判分、怎么交互」，校验不通过会让
 * 判题拿到越界下标 / 不在选项域的字母 → 永远判错。
 */
function validateQuestionV2(q, tag, id, rel) {
  if (q.qType == null) return;
  const t = String(q.qType);
  if (!V2_TYPES.has(t)) {
    error(rel, `${tag}: qType "${t}" 不在 v2 枚举内（${[...V2_TYPES].join('/')}）`, id);
    return;
  }
  if (q.judgeMode != null && !['exact', 'corrections'].includes(String(q.judgeMode))) {
    error(rel, `${tag}: judgeMode "${q.judgeMode}" 不合法（exact/corrections）`, id);
  }
  if (t === 'multiple_choice') {
    if (!Array.isArray(q.answer) || q.answer.length < 2) {
      error(rel, `${tag}: 多选题 answer 必须是 ≥2 个字母的数组`, id);
    } else {
      const letters = (Array.isArray(q.options) ? q.options : []).map((_, i) => String.fromCharCode(65 + i));
      for (const a of q.answer) {
        const s = String(a).trim().toUpperCase();
        if (!/^[A-Z]$/.test(s)) {
          error(rel, `${tag}: 多选题答案 "${a}" 不是单个字母`, id);
        } else if (letters.length && !letters.includes(s)) {
          error(rel, `${tag}: 多选题答案 "${s}" 不在选项域 ${letters.join('/')}`, id);
        }
      }
    }
  }
  if (t === 'numeric') {
    const ans = typeof q.answer === 'number' ? q.answer : Number(String(q.answer).replace(/[,\s]/g, ''));
    if (!isFinite(ans)) error(rel, `${tag}: 数值题 answer 必须是数字`, id);
    if (q.tolerance == null) {
      error(rel, `${tag}: 数值题必须有 tolerance（方案 §10.3 lint:qtype）`, id);
    } else if (typeof q.tolerance === 'object') {
      const tt = String(q.tolerance.type || '');
      if (!['percent', 'absolute'].includes(tt)) error(rel, `${tag}: tolerance.type 必须是 percent/absolute`, id);
      if (!(Number(q.tolerance.value) > 0)) error(rel, `${tag}: tolerance.value 必须 > 0`, id);
    } else if (!(Number(q.tolerance) > 0)) {
      error(rel, `${tag}: tolerance（数字）必须 > 0`, id);
    }
    if (q.unit != null && !isNonEmptyString(q.unit)) warn(rel, `${tag}: unit 为空字符串`, id);
  }
  if (t === 'expression') {
    if (typeof q.answer !== 'string' || !q.answer.trim()) {
      error(rel, `${tag}: 表达式题 answer 必须是非空字符串`, id);
    }
    if (q.accept != null && !isStringArray(q.accept)) warn(rel, `${tag}: accept 应为字符串数组`, id);
    if (q.vars != null && (!Array.isArray(q.vars) || q.vars.length !== 1)) {
      warn(rel, `${tag}: vars 目前只支持 1 个变量`, id);
    }
  }
  if (t === 'number_line') {
    const okStr = typeof q.answer === 'string' && q.answer.trim();
    const okArr = Array.isArray(q.answer) && q.answer.length > 0;
    if (!okStr && !okArr) error(rel, `${tag}: 数轴题 answer 必须是不等式字符串或区间数组`, id);
  }
  if (t === 'coordinate_graph') {
    if (!Array.isArray(q.answer) || !q.answer.length) {
      error(rel, `${tag}: 坐标图题 answer 必须是元素数组`, id);
    } else {
      for (const item of q.answer) {
        const kind = item && item.kind;
        if (!['point', 'line', 'function'].includes(String(kind))) {
          error(rel, `${tag}: 坐标图元素 kind 必须是 point/line/function`, id);
        } else if (kind === 'point' && (!isFinite(Number(item.x)) || !isFinite(Number(item.y)))) {
          error(rel, `${tag}: point 需要数字 x / y`, id);
        } else if (kind === 'line' && [item.a, item.b, item.c].some((v) => !isFinite(Number(v)))) {
          error(rel, `${tag}: line 需要数字 a / b / c`, id);
        } else if (kind === 'function' && !isNonEmptyString(item.expr)) {
          error(rel, `${tag}: function 需要 expr`, id);
        }
      }
    }
    if (q.tolerance != null && !(Number(q.tolerance) > 0)) warn(rel, `${tag}: 坐标图 tolerance 应为正数`, id);
  }
  if (t === 'true_false') {
    const a = q.answer;
    const okBool = typeof a === 'boolean';
    const okStr = typeof a === 'string' && /^(true|false|t|f|正确|错误|对|错|是|否)$/i.test(a.trim());
    if (!okBool && !okStr) {
      error(rel, `${tag}: 判断题 answer 必须是布尔值或「正确/错误」`, id);
    }
  }
  if (t === 'matching') {
    if (!Array.isArray(q.pairs) || q.pairs.length < 2) {
      error(rel, `${tag}: 匹配题 pairs 至少 2 对`, id);
    } else {
      const L = new Set();
      const R = new Set();
      for (const p of q.pairs) {
        if (!Array.isArray(p) || p.length !== 2) {
          error(rel, `${tag}: 匹配题 pairs 每项必须是 [左,右] 二元组`, id);
          continue;
        }
        if (L.has(p[0])) error(rel, `${tag}: 匹配题左列重复 "${p[0]}"`, id);
        if (R.has(p[1])) error(rel, `${tag}: 匹配题右列重复 "${p[1]}"`, id);
        L.add(p[0]);
        R.add(p[1]);
      }
      if (L.size < 2 || R.size < 2) {
        error(rel, `${tag}: 匹配题左右列各需 ≥2 项`, id);
      }
    }
  }
  if (t === 'ordering') {
    if (!Array.isArray(q.items) || q.items.length < 2) {
      error(rel, `${tag}: 排序题 items 至少 2 项`, id);
    } else if (!Array.isArray(q.answer)) {
      error(rel, `${tag}: 排序题 answer 必须是排列数组`, id);
    } else {
      const n = q.items.length;
      const seen = new Set();
      for (const i of q.answer) {
        if (!Number.isInteger(i) || i < 0 || i >= n) {
          error(rel, `${tag}: 排序题 answer 含越界下标 ${i}`, id);
          continue;
        }
        if (seen.has(i)) error(rel, `${tag}: 排序题 answer 含重复下标 ${i}`, id);
        seen.add(i);
      }
      if (seen.size !== n) {
        error(rel, `${tag}: 排序题 answer 必须是 items 的完整排列`, id);
      }
    }
  }
  if (t === 'fill' && (q.answer == null || q.answer === '' || (Array.isArray(q.answer) && !q.answer.length))) {
    error(rel, `${tag}: 填空题 answer 不能为空`, id);
  }
}

function validateQuestion(q, subject, index, stats) {
  const id = q.id || `${subject}#${index}`;
  const tag = `exam.${subject}[${index}](${id})`;

  for (const key of Object.keys(q)) {
    if (!QUESTION_FIELDS.has(key)) {
      warn('exam/' + subject + '.json',
        `${tag}: 未知字段 "${key}"（拼写错误会让该字段静默失效）`, id);
    }
  }

  validateQuestionV2(q, tag, q.id, 'exam/' + subject + '.json');
  validateGovernance(q, tag, q.id, 'exam/' + subject + '.json');
  if (q.verify != null) {
    const r = verifyAnswer(q.verify, q.answer);
    if (!r.ok) error('exam/' + subject + '.json', `${tag}: verify 验算不通过（${r.reason}）`, q.id);
  }

  if (!isNonEmptyString(q.id)) error('exam/' + subject + '.json', `${tag}: 缺少 id`, id);
  if (!isNonEmptyString(q.question)) error('exam/' + subject + '.json', `${tag}: 题干为空`, id);
  // answer 形态：字符串 / 字符串数组 / 布尔（v2 判断题用 true|false）
  // 数值题/坐标图题的 answer 也可以是数字或结构化数组（v1.13 方案 §10）
  const answerOk = isNonEmptyString(q.answer)
    || (Array.isArray(q.answer) && q.answer.length > 0)
    || typeof q.answer === 'boolean'
    || (typeof q.answer === 'number' && isFinite(q.answer));
  if (!answerOk) {
    error('exam/' + subject + '.json', `${tag}: answer 缺失`, id);
  }

  const opts = q.options;
  if (opts != null) {
    if (!Array.isArray(opts)) {
      error('exam/' + subject + '.json', `${tag}: options 必须为数组`, id);
    } else if (isChoiceType(q.type)) {
      if (opts.length < 2 || opts.length > 6) {
        error('exam/' + subject + '.json', `${tag}: 选择题 options 数量异常 (${opts.length})`, id);
      }
      if (isNonEmptyString(q.answer)) {
        const a = q.answer.trim().toUpperCase();
        const letters = opts.map((_, i) => String.fromCharCode(65 + i));
        if (!letters.includes(a) && !/^[0-9]+$/.test(a)) {
          error('exam/' + subject + '.json', `${tag}: 选择题答案 "${q.answer}" 不在选项域 ${letters.join('/')}`, id);
        }
        if (/^[0-9]+$/.test(a)) {
          const idx = Number(a);
          if (idx < 0 || idx >= opts.length) {
            error('exam/' + subject + '.json', `${tag}: 答案下标 ${a} 越界`, id);
          }
        }
      }
      stats.choice += 1;
    }
  }

  if (q.analysis != null && isNonEmptyString(q.analysis)) {
    for (const re of INTERNAL_NOTE_PATTERNS) {
      if (re.test(q.analysis)) {
        error('exam/' + subject + '.json', `${tag}: 解析含内部备注模式 ${re}`, id);
        stats.internalNote += 1;
        break;
      }
    }

    // 解析声明的答案字母必须与 answer 一致（防 T8 换位回归）
    //
    // 关键：必须要求**每一个**被引用的字母都等于 answer。
    // 旧实现用 `cited.includes(ansLetter)`，只要解析里出现过正确字母就放过 ——
    // 于是一段解析里同时写着「故应选A」和「故选D」（answer=D）会被判为无冲突，
    // 否则这道检查就是摆设。比如往 PHY_2018_01（answer=D）里塞进「故应选A。」时
    // 旧规则 exit 0，新规则正确报错。
    const ansLetter = isNonEmptyString(q.answer) ? q.answer.trim().toUpperCase() : '';
    if (/^[A-D]$/.test(ansLetter)) {
      ANALYSIS_ANSWER_LETTER.lastIndex = 0;
      const cited = [...q.analysis.matchAll(ANALYSIS_ANSWER_LETTER)].map((m) => m[1].toUpperCase());
      const wrong = [...new Set(cited.filter((c) => c !== ansLetter))];
      if (wrong.length) {
        error(
          'exam/' + subject + '.json',
          `${tag}: 解析声明了与 answer=${ansLetter} 冲突的答案字母 ${wrong.join('/')}`,
          id,
        );
        stats.answerAnalysisConflict += 1;
      }
    }
  }

  if (q.year != null) {
    const y = Number(q.year);
    if (!Number.isFinite(y) || y < 2000 || y > 2100) {
      warn('exam/' + subject + '.json', `${tag}: year 异常 (${q.year})`, id);
    }
  }

  if (q.difficulty != null) {
    const d = String(q.difficulty).toLowerCase();
    const ok = ['easy', 'medium', 'hard', '基础', '中等', '较难', '困难', '1', '2', '3'];
    if (!ok.some((k) => d.includes(k) || d === k)) {
      warn('exam/' + subject + '.json', `${tag}: difficulty 非常规值 "${q.difficulty}"`, id);
    }
  }

  if (q.knowledgePoints != null && !Array.isArray(q.knowledgePoints)) {
    warn('exam/' + subject + '.json', `${tag}: knowledgePoints 应为数组`, id);
  }
  if (q.tags != null) {
    if (!Array.isArray(q.tags) || !q.tags.every((t) => isNonEmptyString(t))) {
      error('exam/' + subject + '.json', `${tag}: tags 应为非空字符串数组`, id);
    } else if (TAG_VOCAB_SET) {
      const unknownTags = q.tags.filter((t) => !TAG_VOCAB_SET.has(t.trim()));
      if (unknownTags.length) {
        error('exam/' + subject + '.json', `${tag}: tags 含不在词表闭集内的标签 ${unknownTags.join('/')}`, id);
      }
    }
  }

  stats.total += 1;
}

function validateExamBank() {
  const rel = 'data/exam';
  let data;
  try {
    data = loadExamBank(join(ROOT, APP_DIR));
  } catch (e) {
    error(rel, `题库读取失败（index.json / {subject}.json 拆分文件）: ${e.message}`);
    return null;
  }

  if (!data.meta) warn(rel, '缺少 meta');
  if (!Array.isArray(data.meta?.subjects)) warn(rel, 'meta.subjects 缺失');

  const stats = { total: 0, choice: 0, internalNote: 0, answerAnalysisConflict: 0, contentDup: 0, bySubject: {}, dupIds: 0 };
  let metaClaimed = null;
  const seenIds = new Set();
  const seenFingerprints = new Map();

  // 兼容: exams 数组实为题目列表（现状），或 questions 字段
  for (const subject of SUBJECTS) {
    const node = data[subject];
    if (!node) {
      error(rel, `缺少学科节点 ${subject}`);
      continue;
    }
    const list = node.questions || node.exams || [];
    if (!Array.isArray(list) || list.length === 0) {
      error(rel, `${subject}: 题目列表为空`);
      continue;
    }

    if (node.total != null && Number(node.total) !== list.length) {
      warn(rel, `${subject}: total=${node.total} 与实际条数 ${list.length} 不一致`);
    }

    // 全量结构校验（轻量字段），质检逻辑对全部题跑
    const before = stats.total;
    list.forEach((q, i) => {
      if (q && typeof q === 'object') {
        if (q.id) {
          if (seenIds.has(q.id)) {
            stats.dupIds += 1;
            error(rel, `${subject}[${i}]: 题目 id 重复 ${q.id}`, q.id);
          } else {
            seenIds.add(q.id);
          }
        }
        const fp = contentFingerprint(q);
        if (fp) {
          if (seenFingerprints.has(fp)) {
            stats.contentDup += 1;
            error(rel, `${subject}[${i}]: 内容重复（题干/选项集合/答案与 ${seenFingerprints.get(fp)} 一致）`, q.id);
          } else {
            seenFingerprints.set(fp, q.id);
          }
        }
        validateQuestion(q, subject, i, stats);
      } else error(rel, `${subject}[${i}]: 非对象`);
    });
    stats.bySubject[subject] = { count: list.length, sampleChecked: list.length };

    // 抽样再强调一遍完整性质检（与全量相同，SAMPLE_N 仅用于报告摘要）
    void before;
  }

  metaClaimed = data.meta?.totalQuestions;
  if (metaClaimed != null && Number(metaClaimed) !== stats.total) {
    warn(rel, `meta.totalQuestions=${metaClaimed} 与实际统计 ${stats.total} 不一致`);
  }

  // 命名诚实性提示（v1.3 起 schema v2 使用 questions；exams 仅作旧缓存兼容）
  const physics = data.physics;
  if (physics && Array.isArray(physics.exams) && !physics.questions) {
    warn(rel, '仍在使用 v1 字段名 exams，应迁移为 questions（本脚本已兼容）');
  }
  const badOpts = [];
  for (const [subj, node] of Object.entries(data)) {
    if (subj === 'meta' || !node || typeof node !== 'object') continue;
    const list = node.questions || node.exams || [];
    for (const q of list) {
      if (typeof q.answer === 'string' && /^[A-Z]$/.test(q.answer)) {
        if (!Array.isArray(q.options) || q.options.length < 2) badOpts.push(`${subj}/${q.id}`);
        else {
          const idx = q.answer.charCodeAt(0) - 65;
          if (idx >= q.options.length) badOpts.push(`${subj}/${q.id}`);
        }
      }
    }
  }
  if (badOpts.length) warn(rel, `${badOpts.length} 题答案为字母但缺少选项或越界: ${badOpts.slice(0, 5).join(', ')}${badOpts.length > 5 ? ' ...' : ''}`);

  return stats;
}

/* ───────────────────────── extended banks ───────────────────────── */

const EXTENDED = [
  // situational.json 与 tech-frontiers.json 已归档至 data/_archive/
  // （无运行时消费方），不再作为活跃数据校验；cross-subject.json 已接线（v1.4），保留校验。
  { file: 'framework-questions.json', listKeys: ['questions'] },
  { file: 'variation-bank.json', listKeys: ['questions', 'items'] },
  { file: 'cross-subject.json', listKeys: ['topics', 'questions', 'items'] },
  { file: 'answer-templates.json', listKeys: ['subjects'] },
];

function validateExtended() {
  for (const { file, listKeys } of EXTENDED) {
    const abs = join(DATA, file);
    if (!existsSync(abs)) {
      warn(file, '文件不存在，跳过');
      continue;
    }
    let data;
    try {
      data = JSON.parse(readFileSync(abs, 'utf8'));
    } catch (e) {
      error(file, `JSON 解析失败: ${e.message}`);
      continue;
    }
    if (!data || typeof data !== 'object') {
      error(file, '根节点必须为对象');
      continue;
    }
    const found = listKeys.filter((k) => data[k] != null);
    if (!found.length) {
      warn(file, `未找到预期列表字段 ${listKeys.join('/')}`);
    }
  }
}

/* ───────────────────────── SW 清单一致性 ───────────────────────── */

function validateServiceWorkerAssets() {
  const swPath = join(ROOT, APP_DIR, 'sw.js');
  if (!existsSync(swPath)) {
    warn('sw.js', '不存在');
    return;
  }
  const sw = readFileSync(swPath, 'utf8');
  const assetRe = /['"]([^'"]+\.(?:js|css|json|html))['"]/g;
  const assets = new Set();
  let m;
  while ((m = assetRe.exec(sw))) assets.add(m[1]);

  let missing = 0;
  for (const asset of assets) {
    // 跳过明显非相对路径
    if (asset.startsWith('http') || asset.startsWith('//')) continue;
    const abs = join(ROOT, APP_DIR, asset);
    if (!existsSync(abs)) {
      error('sw.js', `缓存清单引用不存在的资源: ${asset}`, asset);
      missing += 1;
    }
  }
  // 变式题库 / 词典是否进 DATA_ASSETS
  for (const optional of ['data/variation-bank.json', 'data/knowledgePoints-thesaurus.json']) {
    if (!sw.includes(optional)) {
      warn('sw.js', `离线清单未包含 ${optional}（文档 P2-4）`);
    }
  }
  return { assetCount: assets.size, missing };
}

/* ───────────────────────── HTML 结构冒烟 ───────────────────────── */

function validateSubjectCardsHtml() {
  const htmlPath = join(ROOT, APP_DIR, 'index.html');
  if (!existsSync(htmlPath)) {
    error('index.html', '不存在');
    return;
  }
  const html = readFileSync(htmlPath, 'utf8');
  const start = html.indexOf('<div class="subject-cards">');
  const end = html.indexOf('<div class="quick-access">');
  if (start < 0 || end < 0 || end <= start) {
    error('index.html', '未找到 subject-cards / quick-access 边界');
    return;
  }
  const block = html.slice(start, end);
  let depth = 0;
  let cardsAtDepth1 = 0;
  const voidTags = new Set();
  // 简化: 只数 div 开闭
  const re = /<\/?div\b/g;
  let mm;
  while ((mm = re.exec(block))) {
    if (mm[0].startsWith('</')) {
      depth -= 1;
      if (depth < 0) {
        error('index.html', 'subject-cards 区块出现多余 </div>');
        depth = 0;
      }
    } else {
      if (depth === 1) {
        const snippet = block.slice(mm.index, mm.index + 40);
        if (snippet.includes('subject-card') && !snippet.includes('subject-cards')) {
          cardsAtDepth1 += 1;
        }
      }
      depth += 1;
    }
  }
  if (depth !== 0) {
    error('index.html', `subject-cards 区块 div 未闭合 (残留 depth=${depth})`);
  }
  if (cardsAtDepth1 !== 6) {
    error('index.html', `期望 6 个平级 subject-card，实际 depth=1 处有 ${cardsAtDepth1} 个`);
  }
  void voidTags;
}

/* ───────────────────────── main ───────────────────────── */

function main() {
  const knowledgeIndex = {};
  for (const s of SUBJECTS) {
    knowledgeIndex[s] = validateKnowledge(s);
  }

  validateThesaurus(knowledgeIndex);
  const examStats = validateExamBank();
  validateExtended();
  const swStats = validateServiceWorkerAssets();
  validateSubjectCardsHtml();

  const errors = findings.filter((f) => f.level === 'error');
  const warns = findings.filter((f) => f.level === 'warn');

  // 抽样摘要（质检实际已全量跑，这里展示 sample 规模说明）
  const sampleNote = examStats
    ? `题库结构校验: 全量 ${examStats.total} 题 (选择题 ${examStats.choice}); 内部备注命中 ${examStats.internalNote}; 解析/答案冲突 ${examStats.answerAnalysisConflict}; 内容重复 ${examStats.contentDup}`
    : '题库未加载';

  if (asJson) {
    console.log(JSON.stringify({
      ok: errors.length === 0,
      errorCount: errors.length,
      warnCount: warns.length,
      examStats,
      swStats,
      knowledge: Object.fromEntries(
        Object.entries(knowledgeIndex).map(([k, v]) => [k, v && { topics: v.topicCount, chapters: v.chapters }])
      ),
      findings,
    }, null, 2));
  } else {
    console.log('=== HSPCB 数据校验 ===');
    console.log(`数据目录: ${DATA}`);
    console.log('');
    console.log('— 知识点 —');
    for (const s of SUBJECTS) {
      const kn = knowledgeIndex[s];
      if (kn) console.log(`  ${SUBJECT_LABEL[s]}: ${kn.chapters} 章 / ${kn.topicCount} topics`);
      else console.log(`  ${SUBJECT_LABEL[s]}: 加载失败`);
    }
    console.log('');
    console.log('— 题库 —');
    console.log(`  ${sampleNote}`);
    if (examStats?.bySubject) {
      for (const [s, v] of Object.entries(examStats.bySubject)) {
        console.log(`  ${SUBJECT_LABEL[s]}: ${v.count} 题`);
      }
    }
    console.log('');
    console.log('— SW —');
    if (swStats) console.log(`  清单资源 ${swStats.assetCount} 个, 缺失 ${swStats.missing}`);
    console.log('');
    if (errors.length) {
      console.log(`— ERRORS (${errors.length}) —`);
      for (const e of errors.slice(0, 80)) {
        console.log(`  [E] ${e.file}${e.id ? ` (${e.id})` : ''}: ${e.msg}`);
      }
      if (errors.length > 80) console.log(`  ... 另有 ${errors.length - 80} 条`);
      console.log('');
    }
    if (warns.length) {
      console.log(`— WARNINGS (${warns.length}) —`);
      for (const w of warns.slice(0, 40)) {
        console.log(`  [W] ${w.file}${w.id ? ` (${w.id})` : ''}: ${w.msg}`);
      }
      if (warns.length > 40) console.log(`  ... 另有 ${warns.length - 40} 条`);
      console.log('');
    }
    console.log(errors.length === 0
      ? `结果: PASS (${warns.length} warnings)`
      : `结果: FAIL (${errors.length} errors, ${warns.length} warnings)`);
    void SAMPLE_N;
  }

  process.exit(errors.length === 0 ? 0 : 1);
}

main();
