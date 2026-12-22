// judge.js — 题型判定与判题纯函数（v1.12 S0，ESM 纯函数）
//
// 单一来源：浏览器端 js/judge-runtime.js 动态 import 本模块并挂到 window.HSPCBJudge；
// Node 端 scripts/test-judge.mjs、scripts/validate-data.mjs、
// scripts/analyze-question-types.mjs 直接 import 同一份文件，避免两套实现漂移。
// 本文件不碰 DOM、不碰存储，可在 Node 下直接单测。
//
// ── 契约说明（DATA-SCHEMA.md §2 的 v2 增补）─────────────────────────────
// 旧字段 `type` 保持中文题型标签不动（不改旧契约），新增 v2 字段 `qType`
// 表示「可交互题型」，取值见 QUESTION_TYPES。qType 缺失时 classifyQuestion
// 按题目形状保守推断：只有「有 ≥2 个选项」才判为 single_choice，
// 其余一律 subjective（与改造前的自评行为一致，不产生回归）。
//
// 判题原则（优化方案 §4 原则 2「判题只信确定性」）：
//   · 确定性题型 → 自动判分，计入掌握度与错题本；
//   · 主观题 → 仍走自评，系统不猜对错；
//   · AI 判定永不写进掌握度/错题本（见 js/user-pack.js 的 AI 拆题通道）。

/** v2 可交互题型枚举（qType 取值白名单）。 */
import { judgeNumeric } from './judge-numeric.js';
import { judgeExpression } from './judge-expression.js';
import { judgeNumberLine } from './judge-numberline.js';
import { judgeGraph, parseGraphInput } from './judge-graph.js';

export { parseGraphInput };

export var QUESTION_TYPES = [
    'single_choice',
    'multiple_choice',
    'true_false',
    'matching',
    'ordering',
    'fill',
    // v1.13 方案 §10.2：数值 / 表达式 / 数轴 / 坐标图
    'numeric',
    'expression',
    'number_line',
    'coordinate_graph',
    'subjective'
];

/** 可由程序确定性判分的题型（其余一律走主观题自评）。 */
export var AUTO_GRADABLE_TYPES = [
    'single_choice',
    'multiple_choice',
    'true_false',
    'matching',
    'ordering',
    'fill',
    'numeric',
    'expression',
    'number_line',
    'coordinate_graph'
];

/** 题型中文标签（UI 展示用）。 */
var TYPE_LABELS = {
    single_choice: '单选题',
    multiple_choice: '多选题',
    true_false: '判断题',
    matching: '匹配题',
    ordering: '排序题',
    fill: '填空题',
    numeric: '数值输入题',
    expression: '表达式题',
    number_line: '数轴题',
    coordinate_graph: '坐标图题',
    subjective: '主观题'
};

/** 题型中文标签。 */
export function describeType(kind) {
    return TYPE_LABELS[kind] || '题目';
}

/* ───────────────────────── 答案规范化 ─────────────────────────
   填空判分的关键：同一答案在不同来源里写法可能不同
   （全半角、LaTeX \frac、上下标、Unicode 分数字符、空格）。
   normalizeAnswer 把它们折算到同一规范形再比字符串。 */

/** LaTeX 命令 → 纯字符（只覆盖高中题库实际出现的写法）。 */
var LATEX_SYMBOLS = [
    [/\\times/g, '*'],
    [/\\cdot/g, '*'],
    [/\\div/g, '/'],
    [/\\pm/g, '±'],
    [/\\mp/g, '∓'],
    [/\\leq/g, '≤'],
    [/\\le(?!q)/g, '≤'],
    [/\\geq/g, '≥'],
    [/\\ge(?!q)/g, '≥'],
    [/\\neq/g, '≠'],
    [/\\approx/g, '≈'],
    [/\\rightarrow/g, '→'],
    [/\\to/g, '→'],
    [/\\leftarrow/g, '←'],
    [/\\leftrightarrow/g, '↔'],
    [/\\in/g, '∈'],
    [/\\cup/g, '∪'],
    [/\\cap/g, '∩'],
    [/\\therefore/g, '∴'],
    [/\\alpha/g, 'α'],
    [/\\beta/g, 'β'],
    [/\\theta/g, 'θ'],
    [/\\pi/g, 'π'],
    [/\\Delta/g, 'Δ'],
    [/\\circ/g, '°'],
    [/\\quad|\\qquad|\\,|\\;|\\!|\\ /g, ''],
    [/\\left|\\right/g, '']
];

/** Unicode 分数字符 → 「分子/分母」。 */
var UNICODE_FRACTIONS = {
    '½': '1/2', '⅓': '1/3', '¼': '1/4', '⅔': '2/3', '¾': '3/4',
    '⅕': '1/5', '⅖': '2/5', '⅗': '3/5', '⅘': '4/5',
    '⅙': '1/6', '⅚': '5/6', '⅛': '1/8', '⅜': '3/8', '⅝': '5/8', '⅞': '7/8',
    '⅑': '1/9', '⅒': '1/10'
};

/** 包裹性引号/括号（成对才剥外层；不成对不剥，避免 "(1)/(2)" 被误切成 "1)/(2)"）。 */
var WRAPPER_PAIRS = {
    '“': '”', '”': '“',
    '‘': '’', '’': '‘',
    '"': '"', "'": "'",
    '「': '」', '」': '「',
    '『': '』', '』': '『',
    '《': '》', '》': '《',
    '(': ')', ')': '(',
    '（': '）', '）': '（',
    '[': ']', ']': '[',
    '【': '】', '】': '【'
};

/** 句末/句中标点（比较时剥掉尾部）。 */
var TRAILING_PUNCT = /[。．.，,；;、！!？?：:…·~～\s]+$/;

/**
 * 答案规范化：把等价的书写折算到同一规范形。
 * 处理：全角→半角、LaTeX 分数/根号/上下标、Unicode 分数与上标、
 *      大小写、空白、外层引号与尾部标点。
 */
export function normalizeAnswer(text) {
    if (text == null) return '';
    var s = String(text);
    if (!s.trim()) return '';
    // 1. 全角 → 半角（含 ²→2、½→1⁄2 等兼容分解）
    if (typeof s.normalize === 'function') s = s.normalize('NFKC');
    // 2. Unicode 分数与分数斜线
    s = s.replace(/[½⅓¼⅔¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞⅑⅒]/g, function (ch) { return UNICODE_FRACTIONS[ch] || ch; });
    s = s.replace(/⁄/g, '/');
    // 3. LaTeX 分数 \frac{A}{B} → (A)/(B)（逐层展开，处理嵌套）
    var guard = 0;
    while (/\\frac\s*\{/.test(s) && guard < 10) {
        s = s.replace(/\\frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, function (m, a, b) {
            // 简单分数不加括号（\\frac{1}{2} → 1/2，与手写 "1/2" 对齐）；
            // 分子/分母含运算符时保留括号，避免 "x+1/y-1" 这类歧义
            var complex = /[+\-*/^<>]/.test(a) || /[+\-*/^<>]/.test(b);
            return complex ? '(' + a + ')/(' + b + ')' : a + '/' + b;
        });
        guard += 1;
    }
    // 4. LaTeX 根号 \sqrt{A} → √A
    guard = 0;
    while (/\\sqrt\s*\{/.test(s) && guard < 10) {
        s = s.replace(/\\sqrt\s*\{([^{}]*)\}/g, '√$1');
        guard += 1;
    }
    s = s.replace(/\\sqrt\s*\(([^()]*)\)/g, '√$1');
    // 5. 其余 LaTeX 命令
    for (var i = 0; i < LATEX_SYMBOLS.length; i++) s = s.replace(LATEX_SYMBOLS[i][0], LATEX_SYMBOLS[i][1]);
    // 6. 去掉行间数学定界符
    s = s.replace(/\\\(|\\\)|\\\[|\\\]|\$/g, '');
    // 7. 上下标：把 ^{2-} / _{2} 的花括号去掉，与 Unicode 上下标折算结果对齐
    s = s.replace(/[\^_]\{([^{}]*)\}/g, '$1');
    // 8. 根号后多余括号：√(2) → √2
    s = s.replace(/√\(([^()]*)\)/g, '√$1');
    // 9. 大小写
    s = s.toLowerCase();
    // 10. 空白（含不换行空格、零宽空格）
    s = s.replace(/[\s\u00a0\u200b\ufeff]+/g, '');
    // 11. 外层包裹引号/括号（可多层；成对才剥，避免 "(1)/(2)" 被误切）
    var changed = true;
    while (changed) {
        changed = false;
        var stripped = stripOuterWrapper(s);
        if (stripped !== s) { s = stripped; changed = true; }
    }
    // 12. 尾部标点
    s = s.replace(TRAILING_PUNCT, '');
    return s;
}

/** 剥掉成对包裹着整串的外层引号/括号；首尾不成对时原样返回。 */
function stripOuterWrapper(s) {
    if (!s || s.length < 2) return s;
    var first = s.charAt(0);
    var close = WRAPPER_PAIRS[first];
    if (!close) return s;
    if (close === first) {
        // 对称引号（" ' 等）：首尾同字符即可剥
        return s.charAt(s.length - 1) === first ? s.slice(1, -1) : s;
    }
    var depth = 0;
    for (var i = 0; i < s.length; i++) {
        var ch = s.charAt(i);
        if (ch === first) depth += 1;
        else if (ch === close) {
            depth -= 1;
            if (depth === 0) return i === s.length - 1 ? s.slice(1, -1) : s;
        }
    }
    return s;
}

/** 题干中的空格标记（用于统计空数：连续下划线、＿、(1)、① 等）。 */
var BLANK_PATTERNS = [
    /_{2,}/g,
    /＿+/g,
    /\(([1-9]|1[0-9])\)/g,
    /（([1-9]|1[0-9])）/g,
    /[①②③④⑤⑥⑦⑧⑨⑩]/g,
    /\(\s*\)/g,
    /（\s*）/g
];

/** 统计题干里的空数：≤1 视为单空（可按「；」拆同义答案），>1 视为多空（不拆）。 */
export function countBlanks(stem) {
    var s = String(stem == null ? '' : stem);
    var n = 0;
    for (var i = 0; i < BLANK_PATTERNS.length; i++) {
        var m = s.match(BLANK_PATTERNS[i]);
        if (m) n += Math.max(n, m.length);
    }
    return n;
}

/** 把答案按「；」「;」「｜」拆成同义候选（多空题不拆）。 */
export function splitVariants(answer, stem) {
    if (Array.isArray(answer)) return answer.map(function (x) { return String(x); });
    var s = String(answer == null ? '' : answer);
    if (!s.trim()) return [];
    if (countBlanks(stem) > 1) return [s];
    var parts = s.split(/[；;｜]/).map(function (x) { return x.trim(); }).filter(Boolean);
    return parts.length ? parts : [s];
}

/** 归一化后的候选答案列表。 */
export function answerVariants(answer, stem) {
    var list = splitVariants(answer, stem);
    var out = [];
    for (var i = 0; i < list.length; i++) {
        var n = normalizeAnswer(list[i]);
        if (n && out.indexOf(n) === -1) out.push(n);
    }
    return out;
}

/* ───────────────────────── 题型判定 ───────────────────────── */

/** 取有效选项（过滤空串），与 app-exam.js 的 _choices 判据一致。 */
export function choiceList(q) {
    if (!q || !Array.isArray(q.options)) return [];
    return q.options.filter(function (o) { return o != null && String(o).trim() !== ''; });
}

/** 判断题答案的多种书写是否等价于布尔值。 */
export function toBoolean(value) {
    if (value === true || value === false) return value;
    var s = String(value == null ? '' : value).trim().toLowerCase();
    if (s === 'true' || s === 't' || s === '1' || s === '正确' || s === '对' || s === '是' || s === '√' || s === 'yes') return true;
    if (s === 'false' || s === 'f' || s === '0' || s === '错误' || s === '错' || s === '否' || s === '×' || s === 'no') return false;
    return null;
}

/** 多选答案是否形如字母数组。 */
function isLetterArray(v) {
    return Array.isArray(v) && v.length > 0 && v.every(function (x) { return typeof x === 'string' && /^[A-Za-z]$/.test(x.trim()); });
}

/**
 * 判定题目的可交互题型。
 * 优先级：显式 qType > 形状推断。
 */
export function classifyQuestion(q) {
    if (!q || typeof q !== 'object') return 'subjective';
    var explicit = String(q.qType || '').trim();
    if (explicit && QUESTION_TYPES.indexOf(explicit) !== -1) return explicit;

    var choices = choiceList(q);
    if (choices.length >= 2) {
        if (isLetterArray(q.answer)) return 'multiple_choice';
        return 'single_choice';
    }
    if (typeof q.answer === 'boolean') return 'true_false';
    if (Array.isArray(q.pairs) && q.pairs.length >= 2) return 'matching';
    if (Array.isArray(q.items) && q.items.length >= 2) return 'ordering';
    // 形状推断只做「答案自身已足以判分」的情形，避免把主观题误升为可自动判分。
    if (Array.isArray(q.answer) && q.answer.length && q.answer.every(function (x) {
        return x && typeof x === 'object' && (x.kind === 'point' || x.kind === 'line' || x.kind === 'function');
    })) return 'coordinate_graph';
    if (Array.isArray(q.accept) && q.accept.length >= 2) return 'expression';
    if (typeof q.answer === 'number' && q.tolerance != null) return 'numeric';
    if (typeof q.answer === 'string' && typeof q.answer === 'string' && /^[x\d().+\-*/^≤≥<>或,，\s]+$/.test(q.answer)
        && /x/.test(q.answer) && /[<>≤≥]/.test(q.answer)) return 'number_line';
    return 'subjective';
}

/** 该题是否可由程序确定性判分。 */
export function isAutoGradable(q, kind) {
    var k = kind || classifyQuestion(q);
    if (AUTO_GRADABLE_TYPES.indexOf(k) === -1) return false;
    if (k === 'fill') {
        // 填空题只有在答案本身足够短、且确有空格时才交给规范化精确判。
        // 空格标记既可能在题干（数学填空），也可能在材料里（英语语法填空）。
        var ans = q && q.answer;
        var text = Array.isArray(ans) ? ans.join('；') : String(ans == null ? '' : ans);
        if (text.length > 60) return false;
        if (String((q && q.judgeMode) || '') === 'corrections') return true;
        return countBlanks(q && q.question) > 0 || countBlanks(q && q.passage) > 0;
    }
    if (k === 'single_choice' || k === 'multiple_choice') return choiceList(q).length >= 2;
    if (k === 'true_false') return toBoolean(q && q.answer) !== null;
    if (k === 'matching') return Array.isArray(q && q.pairs) && q.pairs.length >= 2;
    if (k === 'ordering') return Array.isArray(q && q.items) && Array.isArray(q && q.answer);
    if (k === 'numeric') {
        var parsed = Number(String((q && q.answer) == null ? '' : q.answer).replace(/[,\s]/g, ''));
        return isFinite(parsed);
    }
    if (k === 'expression') return typeof (q && q.answer) === 'string' && !!(q && q.answer).trim();
    if (k === 'number_line') return (typeof (q && q.answer) === 'string' && !!(q && q.answer).trim()) || Array.isArray(q && q.answer);
    if (k === 'coordinate_graph') return Array.isArray(q && q.answer) && q.answer.length > 0;
    return true;
}

/* ───────────────────────── 各类判题 ───────────────────────── */

/** 单选：比较选项字母（大小写不敏感）。 */
export function judgeSingleChoice(userAnswer, correctAnswer) {
    var u = String(userAnswer == null ? '' : userAnswer).trim().toUpperCase();
    var c = String(correctAnswer == null ? '' : correctAnswer).trim().toUpperCase();
    if (!u) return { correct: false, reason: 'empty', expected: c, received: u };
    return { correct: u === c, reason: u === c ? 'exact' : 'mismatch', expected: c, received: u };
}

/** 多选：字母集合相等（与顺序无关，多选/漏选都算错）。 */
export function judgeMultipleChoice(userAnswer, correctAnswer) {
    var u = toLetterSet(userAnswer);
    var c = toLetterSet(correctAnswer);
    if (!u.length) return { correct: false, reason: 'empty', expected: c.join(''), received: '' };
    var correct = u.length === c.length && u.every(function (x) { return c.indexOf(x) !== -1; });
    return {
        correct: correct,
        reason: correct ? 'exact' : 'mismatch',
        expected: c.join(''),
        received: u.join(''),
        missed: c.filter(function (x) { return u.indexOf(x) === -1; }),
        extra: u.filter(function (x) { return c.indexOf(x) === -1; })
    };
}

/** 把字符串或数组转成去重排序后的字母数组。 */
export function toLetterSet(value) {
    var arr = Array.isArray(value) ? value : (value == null || value === '' ? [] : [value]);
    var out = [];
    for (var i = 0; i < arr.length; i++) {
        var s = String(arr[i]).trim().toUpperCase();
        if (!s) continue;
        // 支持 "AB" 紧凑写法
        for (var j = 0; j < s.length; j++) {
            var ch = s.charAt(j);
            if (out.indexOf(ch) === -1) out.push(ch);
        }
    }
    out.sort();
    return out;
}

/** 判断：布尔等价。 */
export function judgeTrueFalse(userAnswer, correctAnswer) {
    var u = toBoolean(userAnswer);
    var c = toBoolean(correctAnswer);
    if (u === null) return { correct: false, reason: 'empty', expected: c === true ? '正确' : '错误', received: '' };
    if (c === null) return { correct: false, reason: 'unknown_answer', expected: String(correctAnswer), received: String(userAnswer) };
    return {
        correct: u === c,
        reason: u === c ? 'exact' : 'mismatch',
        expected: c ? '正确' : '错误',
        received: u ? '正确' : '错误'
    };
}

/**
 * 匹配：userMap 为 { leftIndex: rightIndex } 或 [[leftIdx, rightIdx], ...]；
 * correctPairs 为 [[left, right], ...]（left/right 均为选项下标或文本）。
 */
export function judgeMatching(userMap, correctPairs) {
    var pairs = normalizePairs(correctPairs);
    if (!pairs.length) return { correct: false, reason: 'no_answer', expected: '', received: '' };
    var user = normalizePairs(userMap);
    if (!user.length) return { correct: false, reason: 'empty', expected: pairs.length + ' 对', received: '0 对' };
    var wrong = 0;
    for (var i = 0; i < pairs.length; i++) {
        var hit = null;
        for (var j = 0; j < user.length; j++) {
            if (String(user[j][0]) === String(pairs[i][0])) { hit = user[j]; break; }
        }
        if (!hit || String(hit[1]) !== String(pairs[i][1])) wrong += 1;
    }
    return {
        correct: wrong === 0,
        reason: wrong === 0 ? 'exact' : 'mismatch',
        expected: pairs.length + ' 对',
        received: (pairs.length - wrong) + ' 对',
        wrongCount: wrong
    };
}

/** 把 {a:b} / [[a,b]] 统一成 [[a,b]]。 */
export function normalizePairs(input) {
    var out = [];
    if (!input) return out;
    if (Array.isArray(input)) {
        for (var i = 0; i < input.length; i++) {
            var p = input[i];
            if (Array.isArray(p) && p.length >= 2) out.push([p[0], p[1]]);
        }
        return out;
    }
    if (typeof input === 'object') {
        for (var k in input) {
            if (Object.prototype.hasOwnProperty.call(input, k)) out.push([k, input[k]]);
        }
    }
    return out;
}

/**
 * 排序：userOrder 为「用户排列后的原始下标数组」，correctOrder 为标准排列。
 * 也接受用户直接给出顺序文本数组（按 items 下标解析）。
 */
export function judgeOrdering(userOrder, correctOrder, items) {
    var c = toIndexArray(correctOrder);
    var u = null;
    if (Array.isArray(userOrder) && userOrder.length && items && items.length) {
        // 用户可能给「原始下标」也可能给「条目文本」：文本按 items 反查下标
        var mapped = [];
        var resolvable = true;
        for (var i = 0; i < userOrder.length; i++) {
            var v = userOrder[i];
            if (typeof v === 'number' && Number.isInteger(v)) { mapped.push(v); continue; }
            var idx = items.indexOf(v);
            if (idx === -1) { resolvable = false; break; }
            mapped.push(idx);
        }
        if (resolvable) u = mapped;
    }
    if (!u) u = toIndexArray(userOrder);
    if (!u.length) return { correct: false, reason: 'empty', expected: c.join(','), received: '' };
    if (!c.length) return { correct: false, reason: 'no_answer', expected: '', received: u.join(',') };
    var correct = u.length === c.length && u.every(function (x, i) { return x === c[i]; });
    return {
        correct: correct,
        reason: correct ? 'exact' : 'mismatch',
        expected: c.join(','),
        received: u.join(',')
    };
}

/** 把排列输入统一成数字数组。 */
export function toIndexArray(value) {
    if (value == null) return [];
    var arr = Array.isArray(value) ? value : String(value).split(/[,\s]+/);
    var out = [];
    for (var i = 0; i < arr.length; i++) {
        var n = Number(arr[i]);
        if (Number.isFinite(n)) out.push(n);
    }
    return out;
}

/** 判断数组是否已经是合法的下标排列。 */
function isIndexArray(arr, len) {
    var seen = {};
    for (var i = 0; i < arr.length; i++) {
        var n = arr[i];
        if (!Number.isInteger(n) || n < 0 || n >= len) return false;
        if (seen[n]) return false;
        seen[n] = true;
    }
    return true;
}

/**
 * 填空：规范化后精确匹配（同义答案列表任一命中即算对）。
 * stem 用于判断是否多空（多空时不按「；」拆同义答案）。
 */
export function judgeFill(userText, correctAnswer, stem) {
    var u = normalizeAnswer(userText);
    if (!u) return { correct: false, reason: 'empty', expected: normalizeAnswer(correctAnswer), received: '' };
    var full = normalizeAnswer(correctAnswer);
    if (full && u === full) return { correct: true, reason: 'exact', expected: full, received: u };
    var variants = answerVariants(correctAnswer, stem);
    for (var i = 0; i < variants.length; i++) {
        if (variants[i] === u) return { correct: true, reason: 'variant', expected: variants[i], received: u };
    }
    // 数值容差：两边都能当作数字时按相对 1e-6 比较（规避 "0.5" vs ".5"）
    var un = Number(u);
    var fn = Number(full);
    if (isFinite(un) && isFinite(fn) && u !== '' && full !== '') {
        var tol = Math.max(Math.abs(fn) * 1e-6, 1e-9);
        if (Math.abs(un - fn) <= tol) return { correct: true, reason: 'numeric', expected: full, received: u };
    }
    return { correct: false, reason: 'mismatch', expected: full, received: u };
}

/* ───────────────────── 改错题（修正对）判分 ─────────────────────
   短文改错题的参考答案形如 "them -> it; that -> what"：
   箭头右侧才是「应改成的词」。学生输入被切成词元后，
   要求每个应改成的词元序列都在作答里连续出现。 */

/** 把答案解析成「应改成的词」列表。 */
export function parseCorrections(answer) {
    var s = String(answer == null ? '' : answer);
    if (!s.trim()) return [];
    var parts = s.split(/[；;]/).map(function (x) { return x.trim(); }).filter(Boolean);
    var out = [];
    for (var i = 0; i < parts.length; i++) {
        var m = parts[i].split(/->|→|=>/);
        var right = m.length >= 2 ? m[m.length - 1] : parts[i];
        right = right.replace(/^[（(]|[）)]$/g, '').trim();
        if (right) out.push(right);
    }
    return out;
}

/** 把文本切成词元（连续字母/数字/CJK 视作一个词元）。 */
export function tokenize(text) {
    var s = String(text == null ? '' : text).toLowerCase();
    var raw = s.match(/[a-z0-9]+(?:'[a-z]+)?|[\u4e00-\u9fa5]+/g);
    return raw || [];
}

/** 词元数组 a 中是否连续包含词元数组 b。 */
function containsSequence(a, b) {
    if (!b.length) return false;
    for (var i = 0; i + b.length <= a.length; i++) {
        var hit = true;
        for (var j = 0; j < b.length; j++) {
            if (a[i + j] !== b[j]) { hit = false; break; }
        }
        if (hit) return true;
    }
    return false;
}

/**
 * 改错题判定：要求每个应改成的词都出现在作答中。
 * 判分依据是「答案集合的包含关系」，不猜语义，仍然是确定性判题。
 */
export function judgeCorrections(userText, correctAnswer) {
    var expected = parseCorrections(correctAnswer);
    if (!expected.length) return { correct: false, reason: 'no_answer', expected: '', received: '' };
    var userTokens = tokenize(userText);
    if (!userTokens.length) {
        return { correct: false, reason: 'empty', expected: expected.join('；'), received: '' };
    }
    var missing = [];
    for (var i = 0; i < expected.length; i++) {
        if (!containsSequence(userTokens, tokenize(expected[i]))) missing.push(expected[i]);
    }
    return {
        correct: missing.length === 0,
        reason: missing.length === 0 ? 'exact' : 'mismatch',
        expected: expected.join('；'),
        received: userTokens.join(' '),
        missing: missing
    };
}

/* ───────────────────────── 统一入口 ───────────────────────── */

/**
 * 统一判题入口。
 * @param {object} q 题目对象（含 qType / options / answer / pairs / items）
 * @param {*} response 用户作答（按题型：字符串 / 字符串数组 / 配对数组 / 下标数组）
 * @returns {{correct:boolean, kind:string, reason:string, expected:*, received:*}}
 */
export function judgeQuestion(q, response) {
    var kind = classifyQuestion(q);
    var result;
    switch (kind) {
        case 'single_choice':
            result = judgeSingleChoice(response, q && q.answer);
            break;
        case 'multiple_choice':
            result = judgeMultipleChoice(response, q && q.answer);
            break;
        case 'true_false':
            result = judgeTrueFalse(response, q && q.answer);
            break;
        case 'matching':
            result = judgeMatching(response, q && (q.answer || q.pairs));
            break;
        case 'ordering':
            result = judgeOrdering(response, q && q.answer, q && q.items);
            break;
        case 'fill':
            result = String((q && q.judgeMode) || 'exact') === 'corrections'
                ? judgeCorrections(response, q && q.answer)
                : judgeFill(response, q && q.answer, q && q.question);
            break;
        case 'numeric':
            result = judgeNumeric(response, q || {});
            break;
        case 'expression':
            result = judgeExpression(response, q || {});
            break;
        case 'number_line':
            result = judgeNumberLine(response, q || {});
            break;
        case 'coordinate_graph':
            result = judgeGraph(response, q || {});
            break;
        default:
            result = { correct: false, reason: 'subjective', expected: q && q.answer, received: response };
    }
    result.kind = kind;
    result.kindLabel = describeType(kind);
    result.auto = isAutoGradable(q, kind);
    return result;
}
