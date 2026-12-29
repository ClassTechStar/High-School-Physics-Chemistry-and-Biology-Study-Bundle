// user-pack-core.js — 「我的题包」纯函数内核（v1.12 S3 / 优化方案 §7）
//
// 职责：导入解析（文本 / CSV / JSON）、v2 题目校验、题目记录归一化、贡献包导出。
// 本文件不碰 DOM、不碰存储：Node 端 scripts/test-user-pack.mjs 与浏览器端
// js/user-pack.js 共用同一份实现，避免两套解析/校验规则漂移。
//
// 校验规则与 scripts/validate-data.mjs 的 validateQuestionV2 等价：
//   · qType 必须在 v2 枚举内；
//   · judgeMode 只能是 exact / corrections；
//   · 多选 answer 必须是 ≥2 个单字母且落在选项域内；
//   · 判断 answer 必须是布尔或「正确/错误」；
//   · 匹配 pairs ≥2 对、左右列各不重复且各 ≥2 项；
//   · 排序 answer 必须是 items 的完整排列（不越界、不重复、不缺项）；
//   · 填空 answer 不能为空。
import { countBlanks } from './judge.js';
import { validateTags } from './tag-vocab.js';

/** 公开题包门面字段长度上限（第三轮 S5）。 */
export var PUBLIC_TITLE_MAX = 20;
export var PUBLIC_DESC_MAX = 60;
export var PUBLIC_TAGS_MAX = 3;
export var SHARED_PACK_FORMAT = 'hspcb-pack-v1';

/** 六科学科（与 contrib/schema/question.schema.json 的 subject 枚举一致）。 */
export var SUBJECTS = ['physics', 'chemistry', 'biology', 'math', 'chinese', 'english'];

export var SUBJECT_LABELS = {
    physics: '物理',
    chemistry: '化学',
    biology: '生物',
    math: '数学',
    chinese: '语文',
    english: '英语'
};

/** v2 可交互题型枚举（与 js/modules/judge.js 的 QUESTION_TYPES 一致）。 */
export var QUESTION_TYPES = [
    'single_choice',
    'multiple_choice',
    'true_false',
    'matching',
    'ordering',
    'fill',
    'subjective'
];

export var TYPE_LABELS = {
    single_choice: '单选题',
    multiple_choice: '多选题',
    true_false: '判断题',
    matching: '匹配题',
    ordering: '排序题',
    fill: '填空题',
    subjective: '主观题'
};

/** 中文题型文案 → qType（导入时用来识别老师发来的题型标签）。 */
var QTYPE_ALIASES = {
    '单选题': 'single_choice',
    '单选': 'single_choice',
    '选择题': 'single_choice',
    'choice': 'single_choice',
    '多选题': 'multiple_choice',
    '多选': 'multiple_choice',
    'multiple_choice': 'multiple_choice',
    '判断题': 'true_false',
    '判断': 'true_false',
    'true_false': 'true_false',
    '匹配题': 'matching',
    '配对题': 'matching',
    'matching': 'matching',
    '排序题': 'ordering',
    'ordering': 'ordering',
    '填空题': 'fill',
    '填空': 'fill',
    'fill': 'fill',
    '主观题': 'subjective',
    '解答题': 'subjective',
    '简答题': 'subjective',
    '作文题': 'subjective',
    '计算题': 'subjective',
    'subjective': 'subjective'
};

/** 难度中文值 → 投稿 Schema 的 difficulty 枚举。 */
var DIFFICULTY_ALIASES = {
    '基础': 'easy',
    '简单': 'easy',
    'easy': 'easy',
    '中等': 'medium',
    '中': 'medium',
    'medium': 'medium',
    '较难': 'hard',
    '困难': 'hard',
    '难': 'hard',
    'hard': 'hard'
};

/** 题型中文标签（与 js/modules/judge.js 的 describeType 同义，供 UI 复用）。 */
export function describeType(qType) {
    return TYPE_LABELS[String(qType || '')] || '题目';
}

/** 投稿 Schema 的 id 允许的字符集。 */
var ID_SAFE = /^[A-Za-z0-9_-]+$/;

/* ───────────────────────── 小工具 ───────────────────────── */

/** 按分隔符切分知识点串（; ；, ，、 / | 换行）。 */
export function splitList(value) {
    if (Array.isArray(value)) {
        var out = [];
        for (var i = 0; i < value.length; i++) {
            var one = String(value[i] == null ? '' : value[i]).trim();
            if (one) out.push(one);
        }
        return out;
    }
    var s = String(value == null ? '' : value);
    if (!s.trim()) return [];
    return s.split(/[;；,，、\/|+\n]+/).map(function (x) { return x.trim(); }).filter(Boolean);
}

/** 题型归一：中文标签 → qType；无法识别时原样返回（留给校验报错）。 */
export function normalizeQType(value) {
    var s = String(value == null ? '' : value).trim();
    if (!s) return '';
    var key = s.toLowerCase();
    if (QTYPE_ALIASES[s]) return QTYPE_ALIASES[s];
    if (QTYPE_ALIASES[key]) return QTYPE_ALIASES[key];
    return s;
}

/** 匹配题配对归一：[[左,右]] / {左:右} → [[左,右]]。 */
export function normalizePairsInput(value) {
    var out = [];
    if (!value) return out;
    if (Array.isArray(value)) {
        for (var i = 0; i < value.length; i++) {
            var p = value[i];
            if (Array.isArray(p) && p.length >= 2) out.push([String(p[0]), String(p[1])]);
        }
        return out;
    }
    if (typeof value === 'object') {
        for (var k in value) {
            if (!Object.prototype.hasOwnProperty.call(value, k)) continue;
            out.push([String(k), String(value[k])]);
        }
    }
    return out;
}

/**
 * 按题型把「答案」输入框里的原始串转成规范值。
 * @returns {{value: *, error: string}} error 非空表示输入不可用（文案可直接展示）
 */
export function parseAnswerByType(qType, raw, options) {
    var t = String(qType || '');
    var opts = Array.isArray(options) ? options : [];
    if (t === 'multiple_choice') {
        var letters = String(raw == null ? '' : raw).toUpperCase().replace(/[^A-Z]/g, '').split('');
        var uniq = [];
        for (var i = 0; i < letters.length; i++) {
            if (uniq.indexOf(letters[i]) === -1) uniq.push(letters[i]);
        }
        uniq.sort();
        return { value: uniq, error: uniq.length ? '' : '多选题答案至少要有 2 个字母' };
    }
    if (t === 'true_false') {
        var s = String(raw == null ? '' : raw).trim();
        if (/^(true|正确|对|是|t)$/i.test(s)) return { value: true, error: '' };
        if (/^(false|错误|错|否|f)$/i.test(s)) return { value: false, error: '' };
        return { value: null, error: '判断题答案只能是「正确」或「错误」' };
    }
    if (t === 'ordering') {
        var parts = String(raw == null ? '' : raw).split(/[,\s，、]+/).map(function (x) { return x.trim(); }).filter(Boolean);
        var nums = [];
        for (var j = 0; j < parts.length; j++) {
            var n = Number(parts[j]);
            if (!Number.isInteger(n)) return { value: [], error: '排序题答案是下标排列，例如 0,2,1' };
            nums.push(n);
        }
        return { value: nums, error: nums.length ? '' : '排序题答案不能为空' };
    }
    return { value: String(raw == null ? '' : raw).trim(), error: '' };
}

/* ───────────────────────── 记录归一 ───────────────────────── */

/**
 * 把任意来源（表单 / 文本导入 / CSV / JSON）的题目输入归一成题包记录。
 * 记录字段与题包存储契约一致：
 * { id, subject, knowledgePoints[], qType, question, options[], answer,
 *   analysis, pairs[], items[], judgeMode, source, importedFrom, createdAt, masteryLevel }
 */
export function normalizeQuestion(input, defaults) {
    var d = defaults || {};
    var src = (input && typeof input === 'object') ? input : {};
    var subject = String(src.subject || d.subject || '').trim();
    if (SUBJECTS.indexOf(subject) === -1) {
        subject = SUBJECTS.indexOf(String(d.subject || '').trim()) !== -1 ? String(d.subject).trim() : 'physics';
    }
    var qType = normalizeQType(src.qType || d.qType || '');
    if (!qType) {
        var optsGuess = Array.isArray(src.options) ? src.options.filter(function (o) { return String(o).trim() !== ''; }) : [];
        if (optsGuess.length >= 2) qType = 'single_choice';
        else if (countBlanks(src.question) > 0) qType = 'fill';
        else qType = 'subjective';
    }
    var options = Array.isArray(src.options)
        ? src.options.map(function (o) { return String(o == null ? '' : o).trim(); }).filter(function (o) { return o !== ''; })
        : [];
    var answer = src.answer;
    if (typeof answer === 'string') {
        var parsed = parseAnswerByType(qType, answer, options);
        answer = parsed.error ? answer : parsed.value;
    }
    if (qType === 'matching') {
        var pairs = normalizePairsInput(src.pairs || src.answer);
        answer = pairs;
    }
    if (qType === 'ordering') {
        var items = Array.isArray(src.items) ? src.items.map(function (x) { return String(x); }) : [];
        var order = Array.isArray(answer) ? answer : parseAnswerByType('ordering', answer, items).value;
        answer = order;
    }
    return {
        id: String(src.id || d.id || '').trim(),
        subject: subject,
        knowledgePoints: splitList(src.knowledgePoints),
        tags: splitList(src.tags).slice(0, 8),
        qType: qType,
        question: String(src.question == null ? '' : src.question).trim(),
        options: options,
        answer: answer,
        analysis: String(src.analysis == null ? '' : src.analysis).trim(),
        pairs: normalizePairsInput(src.pairs),
        items: Array.isArray(src.items) ? src.items.map(function (x) { return String(x); }) : [],
        judgeMode: src.judgeMode ? String(src.judgeMode) : '',
        difficulty: String(src.difficulty || d.difficulty || 'medium'),
        category: String(src.category || d.category || ''),
        source: String(src.source || d.source || 'manual'),
        importedFrom: String(src.importedFrom || d.importedFrom || ''),
        createdAt: src.createdAt || d.createdAt || '',
        masteryLevel: typeof src.masteryLevel === 'number' ? src.masteryLevel : 0
    };
}

/* ───────────────────────── 校验 ───────────────────────── */

/**
 * v2 题目校验（与 scripts/validate-data.mjs 的 validateQuestionV2 等价，
 * 并额外补上 validate-data 里对 id / 学科 / 题干 / 答案的基础约束）。
 * @returns {{ok: boolean, errors: {field: string, message: string}[]}}
 */
export function validateQuestion(input) {
    var errors = [];
    var rec = (input && typeof input === 'object') ? input : {};
    function add(field, message) {
        errors.push({ field: field, message: message });
    }

    if (!String(rec.id || '').trim()) add('id', '题目 id 不能为空');
    if (SUBJECTS.indexOf(String(rec.subject || '')) === -1) {
        add('subject', '学科必须是 physics / chemistry / biology / math / chinese / english 之一');
    }
    if (!String(rec.question || '').trim()) add('question', '题干不能为空');

    var t = String(rec.qType || '');
    if (QUESTION_TYPES.indexOf(t) === -1) {
        add('qType', '题型「' + (t || '空') + '」不在可交互题型白名单内');
        return { ok: false, errors: errors };
    }
    if (rec.judgeMode && ['exact', 'corrections'].indexOf(String(rec.judgeMode)) === -1) {
        add('judgeMode', '判题模式只能是 exact 或 corrections');
    }

    var options = Array.isArray(rec.options) ? rec.options : [];
    var letters = options.map(function (_, i) { return String.fromCharCode(65 + i); });

    if (t === 'single_choice' || t === 'multiple_choice') {
        if (options.length < 2) add('options', '至少需要 2 个选项');
    }

    if (t === 'single_choice') {
        var a = String(rec.answer == null ? '' : rec.answer).trim().toUpperCase();
        if (!a) add('answer', '答案不能为空');
        else if (!/^[A-Z]$/.test(a)) add('answer', '单选题答案必须是单个选项字母');
        else if (letters.length && letters.indexOf(a) === -1) {
            add('answer', '答案 ' + a + ' 不在选项域 ' + letters.join('/') + ' 内');
        }
    } else if (t === 'multiple_choice') {
        var arr = Array.isArray(rec.answer) ? rec.answer : [];
        if (arr.length < 2) {
            add('answer', '多选题答案必须是 ≥2 个字母的数组');
        }
        for (var i = 0; i < arr.length; i++) {
            var s = String(arr[i]).trim().toUpperCase();
            if (!/^[A-Z]$/.test(s)) add('answer', '多选题答案「' + arr[i] + '」不是单个字母');
            else if (letters.length && letters.indexOf(s) === -1) {
                add('answer', '多选题答案 ' + s + ' 不在选项域 ' + letters.join('/') + ' 内');
            }
        }
    } else if (t === 'true_false') {
        var b = rec.answer;
        var okBool = typeof b === 'boolean';
        var okStr = typeof b === 'string' && /^(true|false|t|f|正确|错误|对|错|是|否)$/i.test(b.trim());
        if (!okBool && !okStr) add('answer', '判断题答案必须是布尔值或「正确/错误」');
    } else if (t === 'matching') {
        var pairs = Array.isArray(rec.pairs) ? rec.pairs : [];
        if (pairs.length < 2) {
            add('pairs', '匹配题至少需要 2 对');
        } else {
            var left = {};
            var right = {};
            for (var j = 0; j < pairs.length; j++) {
                var p = pairs[j];
                if (!Array.isArray(p) || p.length !== 2) {
                    add('pairs', '匹配题每项必须是 [左,右] 二元组');
                    continue;
                }
                if (left[p[0]]) add('pairs', '匹配题左列重复「' + p[0] + '」');
                if (right[p[1]]) add('pairs', '匹配题右列重复「' + p[1] + '」');
                left[p[0]] = true;
                right[p[1]] = true;
            }
            if (Object.keys(left).length < 2 || Object.keys(right).length < 2) {
                add('pairs', '匹配题左右列各需 ≥2 项');
            }
        }
    } else if (t === 'ordering') {
        var items = Array.isArray(rec.items) ? rec.items : [];
        if (items.length < 2) add('items', '排序题至少需要 2 个条目');
        var order = Array.isArray(rec.answer) ? rec.answer : [];
        if (!order.length) {
            add('answer', '排序题答案必须是非空排列数组');
        } else {
            var seen = {};
            for (var k = 0; k < order.length; k++) {
                var n = order[k];
                if (!Number.isInteger(n) || n < 0 || n >= items.length) {
                    add('answer', '排序题答案含越界下标 ' + n);
                    continue;
                }
                if (seen[n]) {
                    add('answer', '排序题答案含重复下标 ' + n);
                    continue;
                }
                seen[n] = true;
            }
            if (items.length && Object.keys(seen).length !== items.length) {
                add('answer', '排序题答案必须是条目的完整排列');
            }
        }
    } else if (t === 'fill') {
        var ans = rec.answer;
        if (ans == null || ans === '' || (Array.isArray(ans) && !ans.length)) {
            add('answer', '填空题答案不能为空');
        }
    } else {
        if (rec.answer == null || rec.answer === '') {
            add('answer', '主观题也要填写参考答案（错题本要用它对照）');
        }
    }

    return { ok: errors.length === 0, errors: errors };
}

/* ───────────────────────── 文本导入 ───────────────────────── */

/**
 * 文本导入：支持两种形态
 *   1) 整段 JSON（数组，或含 questions 数组的对象）
 *   2) 每行一题的「题干|选项A|选项B|…|答案」（最后一段是答案）
 * @returns {{questions: object[], errors: {line: number, reason: string}[]}}
 */
export function parseTextImport(text, defaults) {
    var raw = String(text == null ? '' : text);
    var trimmed = raw.trim();
    var errors = [];
    var questions = [];
    if (!trimmed) {
        return { questions: [], errors: [{ line: 0, reason: '导入内容为空' }] };
    }

    if (trimmed.charAt(0) === '[' || trimmed.charAt(0) === '{') {
        var parsed = null;
        try {
            parsed = JSON.parse(trimmed);
        } catch (e) {
            return { questions: [], errors: [{ line: 1, reason: 'JSON 解析失败：' + e.message }] };
        }
        var list = Array.isArray(parsed) ? parsed
            : (parsed && Array.isArray(parsed.questions) ? parsed.questions : null);
        if (!list) {
            return { questions: [], errors: [{ line: 1, reason: 'JSON 顶层必须是数组，或含 questions 数组的对象' }] };
        }
        for (var i = 0; i < list.length; i++) {
            var item = list[i];
            if (!item || typeof item !== 'object') {
                errors.push({ line: i + 1, reason: '第 ' + (i + 1) + ' 项不是对象，已跳过' });
                continue;
            }
            questions.push(normalizeQuestion(item, defaults));
        }
        return { questions: questions, errors: errors };
    }

    var lines = trimmed.split(/\r?\n/);
    for (var j = 0; j < lines.length; j++) {
        var lineNo = j + 1;
        var line = lines[j].trim();
        if (!line) continue;
        var parts = line.split('|').map(function (x) { return x.trim(); });
        if (parts.length < 2) {
            errors.push({ line: lineNo, reason: '字段不足：需要「题干|选项…|答案」，至少两段（该行已跳过）' });
            continue;
        }
        var answerRaw = parts[parts.length - 1];
        var optParts = parts.slice(1, parts.length - 1).filter(function (x) { return x !== ''; });
        var rec = normalizeQuestion({
            question: parts[0],
            options: optParts,
            answer: answerRaw,
            subject: (defaults && defaults.subject) || '',
            qType: ''
        }, defaults);
        if (!rec.question) {
            errors.push({ line: lineNo, reason: '题干为空（该行已跳过）' });
            continue;
        }
        if (!rec.answer || (Array.isArray(rec.answer) && !rec.answer.length)) {
            errors.push({ line: lineNo, reason: '答案为空（该行已保留，请在预览页补全）' });
        }
        questions.push(rec);
    }
    return { questions: questions, errors: errors };
}

/* ───────────────────────── CSV 导入 ───────────────────────── */

/** CSV 表头 → 字段名。 */
var CSV_HEADER_MAP = {
    '题干': 'question',
    '题目': 'question',
    '问题': 'question',
    'question': 'question',
    'stem': 'question',
    '答案': 'answer',
    '正确答案': 'answer',
    'answer': 'answer',
    '解析': 'analysis',
    '解析说明': 'analysis',
    '详解': 'analysis',
    'analysis': 'analysis',
    'explanation': 'analysis',
    '学科': 'subject',
    'subject': 'subject',
    '知识点': 'knowledgePoints',
    '考点': 'knowledgePoints',
    'knowledgepoints': 'knowledgePoints',
    'kp': 'knowledgePoints',
    '标签': 'tags',
    'tags': 'tags',
    'tag': 'tags',
    '题型': 'qType',
    'qtype': 'qType',
    'type': 'qType',
    '难度': 'difficulty',
    'difficulty': 'difficulty',
    '章节': 'category',
    'category': 'category',
    'id': 'id'
};

/**
 * 把一行表头解析成「字段 → 列下标」的映射。
 * unknown 记录无法识别的列：首行同时出现「题干」与无法识别的列时，
 * 它多半是数据行（例：题干,选项A,答案A），不能当表头吃掉。
 */
function mapCsvHeader(cells) {
    var map = {};
    var unknown = [];
    for (var i = 0; i < cells.length; i++) {
        var key = String(cells[i] == null ? '' : cells[i]).trim().toLowerCase().replace(/\s+/g, '');
        if (!key) continue;
        if (CSV_HEADER_MAP[key]) {
            if (CSV_HEADER_MAP[key] !== 'id' || map.id === undefined) map[CSV_HEADER_MAP[key]] = i;
            continue;
        }
        var om = /^(?:选项|option)?([a-h1-8])$/.exec(key);
        if (om) {
            var g = om[1];
            var idx = /[a-h]/.test(g) ? g.charCodeAt(0) - 97 : Number(g) - 1;
            map['option' + (idx + 1)] = i;
            continue;
        }
        unknown.push(key);
    }
    return { map: map, unknown: unknown };
}

/** 极简 CSV 行解析（支持双引号包裹与 "" 转义）。 */
export function parseCsvRows(text) {
    var rows = [];
    var row = [];
    var cur = '';
    var inQuotes = false;
    var s = String(text == null ? '' : text);
    for (var i = 0; i < s.length; i++) {
        var ch = s.charAt(i);
        if (inQuotes) {
            if (ch === '"') {
                if (s.charAt(i + 1) === '"') {
                    cur += '"';
                    i += 1;
                } else {
                    inQuotes = false;
                }
            } else {
                cur += ch;
            }
            continue;
        }
        if (ch === '"') {
            inQuotes = true;
            continue;
        }
        if (ch === ',') {
            row.push(cur);
            cur = '';
            continue;
        }
        if (ch === '\n') {
            row.push(cur);
            rows.push(row);
            row = [];
            cur = '';
            continue;
        }
        if (ch === '\r') continue;
        cur += ch;
    }
    if (cur !== '' || row.length) {
        row.push(cur);
        rows.push(row);
    }
    return rows;
}

/**
 * CSV 导入：首行若含「题干/答案/选项A…」等表头则按表头映射，
 * 否则按「题干,选项…,答案」固定列序（最后一列是答案）。
 * @returns {{questions: object[], errors: {line: number, reason: string}[]}}
 */
export function parseCsvImport(text, defaults) {
    var rows = parseCsvRows(text);
    var errors = [];
    var questions = [];
    var nonEmpty = [];
    for (var r = 0; r < rows.length; r++) {
        var any = false;
        for (var c = 0; c < rows[r].length; c++) {
            if (String(rows[r][c] == null ? '' : rows[r][c]).trim() !== '') {
                any = true;
                break;
            }
        }
        if (any) nonEmpty.push({ cells: rows[r], line: r + 1 });
    }
    if (!nonEmpty.length) {
        return { questions: [], errors: [{ line: 0, reason: 'CSV 内容为空' }] };
    }

    var header = mapCsvHeader(nonEmpty[0].cells);
    var map = header.map;
    var hasHeader = map.question !== undefined && (map.answer !== undefined || header.unknown.length === 0);
    var start = hasHeader ? 1 : 0;

    for (var i = start; i < nonEmpty.length; i++) {
        var cells = nonEmpty[i].cells;
        var lineNo = nonEmpty[i].line;
        var rec;
        if (hasHeader) {
            var raw = {};
            var opts = [];
            for (var key in map) {
                if (!Object.prototype.hasOwnProperty.call(map, key)) continue;
                var cell = cells[map[key]] == null ? '' : String(cells[map[key]]).trim();
                if (key.indexOf('option') === 0 && key.length === 7) {
                    if (cell !== '') opts.push(cell);
                } else if (key === 'knowledgePoints' || key === 'tags') {
                    raw[key] = splitList(cell);
                } else {
                    raw[key] = cell;
                }
            }
            raw.options = opts;
            rec = normalizeQuestion(raw, defaults);
        } else {
            rec = normalizeQuestion({
                question: cells[0] == null ? '' : String(cells[0]).trim(),
                options: cells.slice(1, cells.length - 1).map(function (x) { return String(x == null ? '' : x).trim(); })
                    .filter(function (x) { return x !== ''; }),
                answer: cells.length > 1 ? String(cells[cells.length - 1] == null ? '' : cells[cells.length - 1]).trim() : ''
            }, defaults);
        }
        if (!rec.question) {
            errors.push({ line: lineNo, reason: '题干为空（该行已跳过）' });
            continue;
        }
        if (rec.answer == null || rec.answer === '' || (Array.isArray(rec.answer) && !rec.answer.length)) {
            errors.push({ line: lineNo, reason: '答案为空（该行已保留，请在预览页补全）' });
        }
        questions.push(rec);
    }
    return { questions: questions, errors: errors };
}

/**
 * 导入入口：按内容/文件名自动选择解析器。
 * @param {string} text 文件或粘贴的原始文本
 * @param {string} filename 文件名（可空）
 */
export function parseImport(text, filename, defaults) {
    var trimmed = String(text == null ? '' : text).trim();
    if (!trimmed) return { questions: [], errors: [{ line: 0, reason: '导入内容为空' }] };
    if (trimmed.charAt(0) === '[' || trimmed.charAt(0) === '{') return parseTextImport(text, defaults);
    if (/\.csv$/i.test(String(filename || ''))) return parseCsvImport(text, defaults);
    if (trimmed.indexOf('|') === -1 && trimmed.indexOf(',') !== -1) return parseCsvImport(text, defaults);
    return parseTextImport(text, defaults);
}

/* ───────────────────────── 贡献包导出 ───────────────────────── */

/** 稳定短哈希（djb2），用于生成不与正式题库冲突的投稿 id。 */
function shortHash(text) {
    var h = 5381;
    var s = String(text == null ? '' : text);
    for (var i = 0; i < s.length; i++) {
        h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
    }
    return h.toString(36);
}

/** 投稿 id：USR_<学科>_<哈希>，满足 schema 的 ^[A-Za-z0-9_-]+$ 且不与题库冲突。 */
export function makeContribId(rec, index) {
    var subject = SUBJECTS.indexOf(String(rec && rec.subject)) !== -1 ? String(rec.subject) : 'general';
    var stem = String((rec && rec.question) || '');
    var id = 'USR_' + subject + '_' + shortHash(stem + '|' + (rec && rec.answer || ''));
    if (index !== undefined && index !== null) id = id + '_' + index;
    if (!ID_SAFE.test(id)) id = 'USR_' + subject + '_' + shortHash(stem);
    return id.slice(0, 64);
}

/** 投稿年份：限制在 schema 允许的 2018–2026。 */
export function contribYear(year) {
    var n = Number(year);
    if (!isFinite(n)) n = 2026;
    n = Math.floor(n);
    if (n < 2018) n = 2018;
    if (n > 2026) n = 2026;
    return n;
}

/** 投稿难度：中文 → easy/medium/hard。 */
export function contribDifficulty(value) {
    var s = String(value == null ? '' : value).trim().toLowerCase();
    return DIFFICULTY_ALIASES[s] || DIFFICULTY_ALIASES[String(value || '').trim()] || 'medium';
}

/** 投稿答案：统一成字符串（schema 要求 answer 是字符串）。 */
export function contribAnswerText(rec) {
    var t = String(rec.qType || '');
    if (t === 'multiple_choice') {
        var arr = Array.isArray(rec.answer) ? rec.answer : [];
        return arr.map(function (x) { return String(x).trim().toUpperCase(); }).join('');
    }
    if (t === 'true_false') {
        return rec.answer === true ? '正确' : '错误';
    }
    if (t === 'matching') {
        var pairs = Array.isArray(rec.pairs) ? rec.pairs : [];
        return pairs.map(function (p) { return String(p[0]) + '→' + String(p[1]); }).join('；');
    }
    if (t === 'ordering') {
        var order = Array.isArray(rec.answer) ? rec.answer : [];
        return order.join(',');
    }
    return String(rec.answer == null ? '' : rec.answer);
}

/** 投稿解析：不足 10 字时补一句中性说明（schema 要求 analysis ≥10 字）。 */
export function ensureAnalysis(text) {
    var s = String(text == null ? '' : text).trim();
    var note = '本题由「我的题包」导出，作者未附详细解析，请补充后再并入正式题库。';
    if (s.length >= 10) return s;
    if (!s) return note;
    return s + '（' + note + '）';
}

/**
 * 生成贡献包：每个文件一道题，格式与 contrib/schema/question.schema.json 一致，
 * 可直接放进 contrib/submissions/ 并通过 npm run check:contrib。
 * @returns {{files: {filename: string, json: string, question: object}[], skipped: {id: string, reason: string}[]}}
 */
export function buildContribPackage(questions, opts) {
    var o = opts || {};
    var files = [];
    var skipped = [];
    var list = Array.isArray(questions) ? questions : [];
    for (var i = 0; i < list.length; i++) {
        var rec = normalizeQuestion(list[i], o.defaults);
        var id = makeContribId(rec, i);
        var v = validateQuestion(rec);
        if (!v.ok) {
            var msgs = [];
            for (var e = 0; e < v.errors.length; e++) msgs.push(v.errors[e].message);
            skipped.push({ id: id, reason: msgs.join('；') });
            continue;
        }
        if (String(rec.question).length < 4) {
            skipped.push({ id: id, reason: '题干少于 4 字，不符合投稿 Schema' });
            continue;
        }
        var payload = {
            id: id,
            subject: rec.subject,
            year: contribYear(o.year),
            type: TYPE_LABELS[rec.qType] || '题目',
            question: rec.question,
            answer: contribAnswerText(rec),
            analysis: ensureAnalysis(rec.analysis),
            knowledgePoints: splitList(rec.knowledgePoints).slice(0, 8),
            difficulty: contribDifficulty(rec.difficulty)
        };
        if (rec.category) payload.category = String(rec.category).slice(0, 32);
        // schema：有 options 时 answer 必须是单个字母 —— 只有单选题能同时保留两者
        if (rec.qType === 'single_choice' && Array.isArray(rec.options) && rec.options.length >= 2) {
            payload.options = rec.options.slice();
        }
        if (rec.qType === 'matching' && Array.isArray(rec.pairs) && rec.pairs.length) {
            payload.pairs = rec.pairs.slice();
        }
        if (rec.qType === 'ordering' && Array.isArray(rec.items) && rec.items.length) {
            payload.items = rec.items.slice();
        }
        if (rec.qType) payload.qType = rec.qType;
        if (Array.isArray(rec.tags) && rec.tags.length) {
            payload.tags = splitList(rec.tags).slice(0, 8);
        }
        if (Array.isArray(rec.corrections) && rec.corrections.length) {
            payload.corrections = rec.corrections;
        }
        files.push({
            filename: id + '.json',
            json: JSON.stringify(payload, null, 2) + '\n',
            question: payload
        });
    }
    return { files: files, skipped: skipped };
}

/* ───────────────────────── 公开题包门面元数据（第三轮 S5） ───────────────────────── */

/** 按字数截断（不劈开空串）。 */
function clipChars(text, max) {
    var s = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    if (!s) return '';
    return s.length > max ? s.slice(0, max) : s;
}

/**
 * 组装公开题包门面元数据：
 *   · public_title ≤20 字（缺失时自动回退首题题干前 20 字）；
 *   · public_description ≤60 字；
 *   · public_tags ≤3 个（若提供词表则按闭集过滤）。
 */
export function buildPublicMeta(questions, meta, tagVocab) {
    var list = Array.isArray(questions) ? questions : [];
    var m = meta && typeof meta === 'object' ? meta : {};
    var fallbackTitle = list.length ? clipChars(list[0].question, PUBLIC_TITLE_MAX) : '分享题包';
    var title = clipChars(m.public_title || m.title, PUBLIC_TITLE_MAX) || fallbackTitle || '分享题包';
    var desc = clipChars(m.public_description || m.description, PUBLIC_DESC_MAX);
    var rawTags = splitList(m.public_tags || m.tags);
    var tags = tagVocab ? validateTags(rawTags, tagVocab).valid : rawTags;
    tags = tags.slice(0, PUBLIC_TAGS_MAX);

    var subjects = [];
    for (var i = 0; i < list.length; i++) {
        var s = String((list[i] && list[i].subject) || '').trim();
        if (s && SUBJECTS.indexOf(s) !== -1 && subjects.indexOf(s) === -1) subjects.push(s);
    }
    return {
        public_title: title,
        public_description: desc,
        public_tags: tags,
        questionCount: list.length,
        subjects: subjects
    };
}

/** 打包为带公共门面字段的可分享题包 JSON。 */
export function buildSharedPack(questions, meta, tagVocab) {
    var list = Array.isArray(questions) ? questions : [];
    var normList = list.map(function (q) { return normalizeQuestion(q); });
    var pub = buildPublicMeta(normList, meta, tagVocab);
    return {
        format: SHARED_PACK_FORMAT,
        public_title: pub.public_title,
        public_description: pub.public_description,
        public_tags: pub.public_tags,
        questionCount: pub.questionCount,
        subjects: pub.subjects,
        questions: normList
    };
}

/**
 * 解析分享接收侧的题包载荷（支持 hspcb-pack-v1 对象/JSON 或纯文本题包回退）。
 * 只解析并返回门面卡预览数据，绝不自动入库。
 */
export function parseSharedPack(rawTextOrObj, tagVocab) {
    var parsed = null;
    if (typeof rawTextOrObj === 'string') {
        var trimmed = rawTextOrObj.trim();
        if (!trimmed) {
            return { ok: false, meta: null, questions: [], errors: [{ line: 0, reason: '分享内容为空' }] };
        }
        if (trimmed.charAt(0) === '{' || trimmed.charAt(0) === '[') {
            try {
                parsed = JSON.parse(trimmed);
            } catch (e) {
                return { ok: false, meta: null, questions: [], errors: [{ line: 1, reason: 'JSON 解析失败：' + e.message }] };
            }
        } else {
            var txtRes = parseTextImport(trimmed);
            var txtMeta = buildPublicMeta(txtRes.questions, {}, tagVocab);
            return { ok: txtRes.questions.length > 0, meta: txtMeta, questions: txtRes.questions, errors: txtRes.errors };
        }
    } else if (rawTextOrObj && typeof rawTextOrObj === 'object') {
        parsed = rawTextOrObj;
    } else {
        return { ok: false, meta: null, questions: [], errors: [{ line: 0, reason: '无法识别分享数据' }] };
    }

    var rawList = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.questions) ? parsed.questions : []);
    if (!rawList.length) {
        return { ok: false, meta: null, questions: [], errors: [{ line: 0, reason: '分享包里没有可导入的题目' }] };
    }
    var questions = rawList.map(function (q) { return normalizeQuestion(q); });
    var meta = buildPublicMeta(questions, parsed, tagVocab);
    return { ok: true, meta: meta, questions: questions, errors: [] };
}
