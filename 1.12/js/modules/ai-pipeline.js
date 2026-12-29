// ai-pipeline.js — 拍照拆题六段管线纯函数内核（第三轮 S1，ESM 纯函数）
//
// 流程（借鉴 CogniBlock 六段 processing_steps，严守离线优先 + 人工闸门 + 不自动入库）：
//   1. capture  — 图片/文本输入（粘贴截图 / 拖拽 / 选图，超 2MB 压缩）
//   2. ocr      — OCR 文本化（本地优先，云端视觉需显式授权；流式逐页显字）
//   3. correct  — 纠错校对（本地规则或云端纠错变体；双栏 diff 逐处人工批准）
//   4. extract  — 结构化抽题（外置 prompts/question-gen*.txt + fail-closed + 相似度去重）
//   5. tag      — 知识点与标签建议（闭集词表，逐题可改）
//   6. review   — 预览收录（只广播 ai:questions 进「我的题包」预览页）
//
// 本文件不直接碰存储全局或 DOM 渲染，Node 端 scripts/test-pipeline-resume.mjs 与
// 浏览器端 js/ai-ingest.js / js/ai-stub.js 共用同一份实现。

import { isDuplicate, similarity } from './similarity.js';
import { suggestTags, validateTags } from './tag-vocab.js';

export var MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export var LOW_CONFIDENCE_THRESHOLD = 70;
export var PIPELINE_KEY_PREFIX = 'ai.pipeline.';
export var PIPELINE_INDEX_KEY = 'ai.pipeline.index';
export var CACHE_KEY_PREFIX = 'ai.cache.';
export var CACHE_INDEX_KEY = 'ai.cache.index';

export var STAGES = [
    { step: 1, id: 'capture', name: '输入', description: '拍照/贴图/拖拽/选图（限 2MB/张，超限自动压缩）或粘贴文本' },
    { step: 2, id: 'ocr', name: 'OCR 文本化', description: '本地优先识别，云端视觉可选；完成一页即显一页，低置信标红' },
    { step: 3, id: 'correct', name: '纠错校对', description: '双栏 diff 展示建议修正，逐处采纳/拒绝/手改，保留追溯链' },
    { step: 4, id: 'extract', name: '结构化抽题', description: '外置提示词模板 + 严格 JSON fail-closed + 90% 重复拦截' },
    { step: 5, id: 'tag', name: '标签建议', description: '闭集知识点与检索标签建议，人工逐题可改' },
    { step: 6, id: 'review', name: '预览收录', description: '推送至「我的题包」预览页，绝不写掌握度或错题本' }
];

/* ───────────────────────── WebCrypto 可注入（兼容 Node 18） ───────────────────────── */

var cryptoProvider = null;

export function setCryptoProvider(provider) {
    cryptoProvider = provider || null;
}

function getCrypto() {
    return cryptoProvider || (typeof globalThis !== 'undefined' ? globalThis.crypto : null);
}

/** 规范化输入文本：去首尾空白、统一换行与连续空格。 */
export function normalizeInputText(text) {
    return String(text == null ? '' : text)
        .replace(/\r\n/g, '\n')
        .replace(/\r/g, '\n')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

/** 轻量确定性回退哈希（仅在无 subtle.digest 时防崩溃，非密码学用途）。 */
function fallbackHashHex(str) {
    var h1 = 0x811c9dc5 >>> 0;
    var h2 = 0x01000193 >>> 0;
    for (var i = 0; i < str.length; i++) {
        var c = str.charCodeAt(i);
        h1 ^= c;
        h1 = Math.imul(h1, 0x01000193) >>> 0;
        h2 ^= (c + i);
        h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
    }
    return ('00000000' + h1.toString(16)).slice(-8)
        + ('00000000' + h2.toString(16)).slice(-8)
        + ('00000000' + (h1 ^ h2 >>> 0).toString(16)).slice(-8)
        + ('00000000' + (str.length >>> 0).toString(16)).slice(-8);
}

/**
 * 计算缓存键：sha256(规范化输入 + 模型 + PROMPT_VERSION)。
 * 键里不含任何题目明文，避免在存储键名中泄露学习资料。
 */
export async function buildCacheKey(params) {
    var p = params || {};
    var norm = normalizeInputText(p.normalizedInput || p.input || '');
    var model = String(p.model || 'unknown').trim();
    var promptVersion = String(p.promptVersion || 'qgen-v1').trim();
    var material = norm + '\u0000' + model + '\u0000' + promptVersion;
    var cryptoObj = getCrypto();
    if (cryptoObj && cryptoObj.subtle && typeof cryptoObj.subtle.digest === 'function'
        && typeof TextEncoder !== 'undefined') {
        var bytes = new TextEncoder().encode(material);
        var buf = await cryptoObj.subtle.digest('SHA-256', bytes);
        var arr = new Uint8Array(buf);
        var hex = '';
        for (var i = 0; i < arr.length; i++) {
            hex += arr[i].toString(16).padStart(2, '0');
        }
        return CACHE_KEY_PREFIX + 'sha256:' + hex;
    }
    return CACHE_KEY_PREFIX + 'fnv:' + fallbackHashHex(material);
}

function readJsonStore(store, key, fallback) {
    if (!store || typeof store.get !== 'function') return fallback;
    try {
        var raw = store.get(key);
        return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
        return fallback;
    }
}

function writeJsonStore(store, key, val) {
    if (!store || typeof store.set !== 'function') return false;
    try {
        return !!store.set(key, JSON.stringify(val));
    } catch (e) {
        return false;
    }
}

export function readCache(store, cacheKey) {
    if (!cacheKey) return null;
    return readJsonStore(store, cacheKey, null);
}

export function writeCache(store, cacheKey, value) {
    if (!cacheKey || !store) return false;
    var ok = writeJsonStore(store, cacheKey, {
        at: new Date().toISOString(),
        value: value
    });
    if (ok) {
        var index = readJsonStore(store, CACHE_INDEX_KEY, []);
        if (!Array.isArray(index)) index = [];
        if (index.indexOf(cacheKey) === -1) {
            index.push(cacheKey);
            writeJsonStore(store, CACHE_INDEX_KEY, index);
        }
    }
    return ok;
}

/** 清除 AI 缓存（只清 ai.cache.*，绝不清题包与密钥）。 */
export function clearAiCache(store) {
    if (!store) return 0;
    var index = readJsonStore(store, CACHE_INDEX_KEY, []);
    var removed = 0;
    if (Array.isArray(index)) {
        for (var i = 0; i < index.length; i++) {
            var key = index[i];
            if (typeof key === 'string' && key.indexOf(CACHE_KEY_PREFIX) === 0) {
                if (typeof store.remove === 'function') store.remove(key);
                else if (typeof store.set === 'function') store.set(key, '');
                removed += 1;
            }
        }
    }
    if (typeof store.remove === 'function') store.remove(CACHE_INDEX_KEY);
    else writeJsonStore(store, CACHE_INDEX_KEY, []);
    return removed;
}

/* ───────────────────────── 本地规则纠错 ───────────────────────── */

var LOCAL_CORRECTION_RULES = [
    { pattern: /H2S04/g, to: 'H₂SO₄', reason: '化学式下标与数字 0/字母 O 误识' },
    { pattern: /H2SO4/g, to: 'H₂SO₄', reason: '化学式下标规范化' },
    { pattern: /CaC03/g, to: 'CaCO₃', reason: '化学式下标与数字 0/字母 O 误识' },
    { pattern: /CaCO3/g, to: 'CaCO₃', reason: '化学式下标规范化' },
    { pattern: /CO2/g, to: 'CO₂', reason: '化学式下标规范化' },
    { pattern: /C02/g, to: 'CO₂', reason: '化学式数字 0/字母 O 误识' },
    { pattern: /H2O/g, to: 'H₂O', reason: '化学式下标规范化' },
    { pattern: /H20/g, to: 'H₂O', reason: '化学式数字 0/字母 O 误识' },
    { pattern: /S02/g, to: 'SO₂', reason: '化学式数字 0/字母 O 误识' },
    { pattern: /SO2/g, to: 'SO₂', reason: '化学式下标规范化' },
    { pattern: /N02/g, to: 'NO₂', reason: '化学式数字 0/字母 O 误识' },
    { pattern: /NH3/g, to: 'NH₃', reason: '化学式下标规范化' },
    { pattern: /CH4/g, to: 'CH₄', reason: '化学式下标规范化' },
    { pattern: /电玉/g, to: '电压', reason: '形近字误识（玉→压）' },
    { pattern: /功半/g, to: '功率', reason: '形近字误识（半→率）' },
    { pattern: /溶夜/g, to: '溶液', reason: '形近字误识（夜→液）' },
    { pattern: /质子致/g, to: '质子数', reason: '形近字误识（致→数）' },
    { pattern: /遗侍/g, to: '遗传', reason: '形近字误识（侍→传）' },
    { pattern: /目由/g, to: '自由', reason: '形近字误识（目→自）' },
    { pattern: /力口/g, to: '加', reason: '拆字误识（力口→加）' },
    { pattern: /摩擦カ/g, to: '摩擦力', reason: '日文片假名混入（カ→力）' }
];

var FULLWIDTH_MAP = {
    '０': '0', '１': '1', '２': '2', '３': '3', '４': '4',
    '５': '5', '６': '6', '７': '7', '８': '8', '９': '9',
    '＋': '+', '－': '-', '＝': '=', '（': '(', '）': ')'
};

/**
 * 本地确定性纠错建议生成：只生成「待批准」建议列表，不自动覆盖用户原文。
 * @returns {{ correctedText: string, corrections: Array<{id,from,to,reason,status,start,end}> }}
 */
export function localCorrectText(ocrText) {
    var src = String(ocrText == null ? '' : ocrText);
    var corrections = [];
    var counter = 0;

    // 1. 全角数字/运算符 → 半角
    src.replace(/[０-９＋－＝（）]+/g, function (match, offset) {
        var mapped = match.split('').map(function (ch) { return FULLWIDTH_MAP[ch] || ch; }).join('');
        if (mapped !== match) {
            corrections.push({
                id: 'corr-' + (counter++),
                from: match,
                to: mapped,
                reason: '全角字符转半角',
                start: offset,
                end: offset + match.length,
                status: 'pending'
            });
        }
        return match;
    });

    // 2. 化学式与形近字
    for (var i = 0; i < LOCAL_CORRECTION_RULES.length; i++) {
        var rule = LOCAL_CORRECTION_RULES[i];
        rule.pattern.lastIndex = 0;
        var m;
        while ((m = rule.pattern.exec(src)) !== null) {
            var overlap = corrections.some(function (c) {
                return m.index < c.end && (m.index + m[0].length) > c.start;
            });
            if (overlap) continue;
            corrections.push({
                id: 'corr-' + (counter++),
                from: m[0],
                to: rule.to,
                reason: rule.reason,
                start: m.index,
                end: m.index + m[0].length,
                status: 'pending'
            });
        }
    }

    corrections.sort(function (a, b) { return a.start - b.start; });
    var preview = applyCorrectionDecisions(
        src,
        corrections.map(function (c) { return Object.assign({}, c, { status: 'accepted' }); })
    );
    return { correctedText: preview, corrections: corrections };
}

/**
 * 依据用户逐处批准的决定重建最终文本（拒绝或未决的保持原文，绝不整段覆盖）。
 * 支持每条 correction 的 status: 'pending' | 'accepted' | 'rejected' | 'edited'，
 * 当 status === 'edited' 时取 editedText（缺省回落 to）。
 */
export function applyCorrectionDecisions(originalText, corrections) {
    var src = String(originalText == null ? '' : originalText);
    var list = Array.isArray(corrections) ? corrections : [];
    if (!list.length) return src;

    // 有精确起止位置时按位置倒序替换（最安全、无重叠错位）
    var hasOffsets = list.every(function (c) { return Number.isInteger(c.start) && Number.isInteger(c.end) && c.start >= 0 && c.end >= c.start; });
    if (hasOffsets) {
        var sorted = list.slice().sort(function (a, b) { return b.start - a.start; });
        var out = src;
        for (var i = 0; i < sorted.length; i++) {
            var c = sorted[i];
            if (c.status !== 'accepted' && c.status !== 'edited') continue;
            var rep = c.status === 'edited' ? String(c.editedText != null ? c.editedText : c.to) : String(c.to);
            if (out.slice(c.start, c.end) === c.from) {
                out = out.slice(0, c.start) + rep + out.slice(c.end);
            }
        }
        return out;
    }

    // 来自云端纠错响应无 start/end 时，逐条仅替换首次命中
    var text = src;
    for (var j = 0; j < list.length; j++) {
        var item = list[j];
        if (item.status !== 'accepted' && item.status !== 'edited') continue;
        var pos = text.indexOf(item.from);
        if (pos === -1) continue;
        var val = item.status === 'edited' ? String(item.editedText != null ? item.editedText : item.to) : String(item.to);
        text = text.slice(0, pos) + val + text.slice(pos + item.from.length);
    }
    return text;
}

/** 生成双栏行级 diff 视图数据，标记低置信度行。 */
export function buildDiffLines(originalText, lowConfidenceLines) {
    var lines = String(originalText == null ? '' : originalText).replace(/\r\n/g, '\n').split('\n');
    var lowSet = new Set();
    var arr = Array.isArray(lowConfidenceLines) ? lowConfidenceLines : [];
    for (var i = 0; i < arr.length; i++) {
        var item = arr[i];
        if (typeof item === 'number') lowSet.add(item);
        else if (item && Number.isInteger(item.lineIndex)) lowSet.add(item.lineIndex);
    }
    return lines.map(function (text, idx) {
        return { index: idx, text: text, lowConfidence: lowSet.has(idx) };
    });
}

/* ───────────────────────── 流式本地 OCR 适配器 ───────────────────────── */

/**
 * 流式逐页 OCR 引擎（本地优先，零 CDN）。
 * 适配器优先级：
 *   1. opts.adapter（ai-stub.html 或单测/e2e 注入）；
 *   2. globalThis.Tesseract（本地离线 Worker 包，若用户自行放入 vendor/tesseract/）；
 *   3. 浏览器原生 TextDetector（实验性本地能力）；
 *   4. 否则诚实返回 unavailable=true，不静默丢图、不自动切云端。
 */
export async function runLocalOcr(pages, opts) {
    var list = Array.isArray(pages) ? pages : [];
    var o = opts || {};
    var onPage = typeof o.onPage === 'function' ? o.onPage : function () {};
    var threshold = Number(o.lowConfidenceThreshold) > 0 ? Number(o.lowConfidenceThreshold) : LOW_CONFIDENCE_THRESHOLD;

    if (!list.length) {
        return {
            ok: false,
            unavailable: false,
            engine: 'none',
            text: '',
            pages: [],
            emptyPages: 0,
            lowConfidenceLines: [],
            error: '没有可识别的图片页'
        };
    }

    var adapter = typeof o.adapter === 'function' ? o.adapter : null;
    if (!adapter && typeof globalThis !== 'undefined' && globalThis.Tesseract && typeof globalThis.Tesseract.recognize === 'function') {
        adapter = async function (page) {
            var res = await globalThis.Tesseract.recognize(page.dataUrl || page.file || page.blob, 'chi_sim+eng');
            var data = (res && res.data) || {};
            var lines = Array.isArray(data.lines) ? data.lines.map(function (l) {
                return { text: String(l.text || '').trim(), confidence: Number(l.confidence) || 0 };
            }) : [];
            return {
                text: String(data.text || '').trim(),
                confidence: Number(data.confidence) || 0,
                lines: lines
            };
        };
    }

    if (!adapter) {
        return {
            ok: false,
            unavailable: true,
            engine: 'local-unavailable',
            text: '',
            pages: list.map(function (p, i) {
                return { index: i, name: (p && p.name) || ('第' + (i + 1) + '页'), text: '', empty: true, lines: [] };
            }),
            emptyPages: list.length,
            lowConfidenceLines: [],
            error: '本地 OCR 引擎（tesseract.js 离线包）未安装，未发送任何图片。请选择带视觉能力的云端模型并确认出网，或在纠错文本框直接粘贴识别文本。'
        };
    }

    var pageResults = [];
    var allLines = [];
    var lowConfidenceLines = [];
    var emptyPages = 0;

    for (var i = 0; i < list.length; i++) {
        var page = list[i] || {};
        var raw;
        try {
            raw = await adapter(page, i);
        } catch (e) {
            emptyPages += 1;
            var errPage = {
                index: i,
                name: page.name || ('第' + (i + 1) + '页'),
                text: '',
                confidence: 0,
                lines: [],
                empty: true,
                error: (e && e.message) ? e.message : String(e)
            };
            pageResults.push(errPage);
            onPage(errPage, pageResults.slice());
            continue;
        }

        var pageText = String(raw && raw.text || '').trim();
        var rawLines = Array.isArray(raw && raw.lines) && raw.lines.length
            ? raw.lines
            : (pageText ? pageText.split(/\r?\n/).map(function (t) { return { text: t, confidence: Number(raw && raw.confidence != null ? raw.confidence : 90) }; }) : []);

        var normalizedLines = rawLines.map(function (ln) {
            var txt = String(ln && ln.text || '');
            var conf = Number(ln && ln.confidence != null ? ln.confidence : 90);
            var low = conf < threshold;
            var lineIdx = allLines.length;
            allLines.push(txt);
            if (low) {
                lowConfidenceLines.push({ pageIndex: i, lineIndex: lineIdx, text: txt, confidence: conf });
            }
            return { text: txt, confidence: conf, lowConfidence: low };
        });

        var isEmpty = !pageText;
        if (isEmpty) emptyPages += 1;

        var pr = {
            index: i,
            name: page.name || ('第' + (i + 1) + '页'),
            text: pageText,
            confidence: Number(raw && raw.confidence != null ? raw.confidence : (isEmpty ? 0 : 90)),
            lines: normalizedLines,
            empty: isEmpty
        };
        pageResults.push(pr);
        // 流式回调：识别完一页就吐出一页文本
        onPage(pr, pageResults.slice());
    }

    var combined = pageResults.map(function (p) { return p.text; }).filter(Boolean).join('\n');
    return {
        ok: pageResults.length > 0 && emptyPages < pageResults.length,
        unavailable: false,
        engine: o.engineName || (o.adapter ? 'custom-local' : 'tesseract-local'),
        text: combined,
        pages: pageResults,
        emptyPages: emptyPages,
        lowConfidenceLines: lowConfidenceLines,
        error: emptyPages === pageResults.length ? ('共 ' + emptyPages + ' 页未识别出文字') : ''
    };
}

/* ───────────────────────── 相似度重复拦截 & 标签建议 ───────────────────────── */

/**
 * 使用 similarity.js（90% 阈值 + 数字硬闸）检查新拆题是否与已有题重复。
 * 不静默丢弃，返回标注结果供预览页提示人工。
 */
export function markDuplicates(candidates, existing, threshold) {
    var t = Number(threshold) > 0 ? Number(threshold) : 0.9;
    var list = Array.isArray(candidates) ? candidates : [];
    var pool = Array.isArray(existing) ? existing : [];
    var duplicates = [];
    var annotated = list.map(function (q, idx) {
        var matched = null;
        var bestScore = 0;
        for (var i = 0; i < pool.length; i++) {
            var ex = pool[i];
            if (!ex || !ex.question) continue;
            if (isDuplicate(q.question, ex.question, t)) {
                var sc = similarity(q.question, ex.question);
                if (sc >= bestScore) {
                    bestScore = sc;
                    matched = { id: ex.id || ('已有题#' + (i + 1)), question: ex.question, score: Number(sc.toFixed(2)) };
                }
            }
        }
        // 也查本批次内部重复
        if (!matched) {
            for (var j = 0; j < idx; j++) {
                var prev = list[j];
                if (prev && isDuplicate(q.question, prev.question, t)) {
                    var sc2 = similarity(q.question, prev.question);
                    matched = { id: '本批第' + (j + 1) + '题', question: prev.question, score: Number(sc2.toFixed(2)) };
                    break;
                }
            }
        }
        if (matched) duplicates.push({ index: idx, match: matched });
        return Object.assign({}, q, matched ? { duplicateOf: matched } : {});
    });
    return { questions: annotated, duplicates: duplicates };
}

/** 为拆题结果附加闭集标签建议（保留合法 AI 标签，空时用本地词表规则建议）。 */
export function attachSuggestedTags(questions, vocab) {
    var list = Array.isArray(questions) ? questions : [];
    return list.map(function (q) {
        var existing = Array.isArray(q.tags) && vocab ? validateTags(q.tags, vocab).valid : [];
        var tags = existing.length ? existing.slice(0, 3) : (vocab ? suggestTags(q, vocab, 3) : []);
        return Object.assign({}, q, { tags: tags });
    });
}

/* ───────────────────────── 任务断点与续跑 ───────────────────────── */

export function makeJobId(nowMs) {
    var ts = typeof nowMs === 'number' ? nowMs : Date.now();
    return 'job_' + ts.toString(36) + '_' + Math.random().toString(36).slice(2, 6);
}

/** 创建一条六段管线任务记录。 */
export function createJob(init) {
    var src = init || {};
    var now = new Date().toISOString();
    return {
        id: src.id || makeJobId(),
        subject: src.subject || 'physics',
        inputMode: src.inputMode || 'text',
        currentStage: src.currentStage || 'capture',
        completedStages: Array.isArray(src.completedStages) ? src.completedStages.slice() : [],
        status: src.status || 'in_progress', // in_progress | awaiting_review | completed | failed
        pages: Array.isArray(src.pages) ? src.pages : [],
        ocrText: String(src.ocrText || ''),
        emptyPages: Number(src.emptyPages) || 0,
        lowConfidenceLines: Array.isArray(src.lowConfidenceLines) ? src.lowConfidenceLines : [],
        corrections: Array.isArray(src.corrections) ? src.corrections : [],
        correctedText: String(src.correctedText || ''),
        questions: Array.isArray(src.questions) ? src.questions : [],
        duplicates: Array.isArray(src.duplicates) ? src.duplicates : [],
        promptVersion: String(src.promptVersion || ''),
        lastError: String(src.lastError || ''),
        createdAt: src.createdAt || now,
        updatedAt: now
    };
}

/** 推算断点恢复时应停在哪个阶段（中文状态文案 + 阶段 id）。 */
export function getResumeStage(job) {
    if (!job || job.status === 'completed') return null;
    var done = new Set(Array.isArray(job.completedStages) ? job.completedStages : []);
    if (!done.has('capture')) return { id: 'capture', label: '待输入资料' };
    if (!done.has('ocr') && job.inputMode === 'image') return { id: 'ocr', label: '待 OCR 识别' };
    if (!done.has('correct')) return { id: 'correct', label: '纠错待批准' };
    if (!done.has('extract')) return { id: 'extract', label: '待抽题' };
    if (!done.has('tag')) return { id: 'tag', label: '标签待确认' };
    return { id: 'review', label: '待推送预览' };
}

export function saveJob(store, job) {
    if (!store || !job || !job.id) return false;
    var record = Object.assign({}, job, { updatedAt: new Date().toISOString() });
    // 不把巨大的图片 dataUrl 落盘塞爆 localStorage，只留摘要元数据
    if (Array.isArray(record.pages)) {
        record.pages = record.pages.map(function (p) {
            return {
                index: p.index,
                name: p.name,
                text: p.text || '',
                empty: !!p.empty,
                confidence: p.confidence || 0,
                originalBytes: p.originalBytes || 0,
                finalBytes: p.finalBytes || 0,
                compressed: !!p.compressed
            };
        });
    }
    var ok = writeJsonStore(store, PIPELINE_KEY_PREFIX + record.id, record);
    if (ok) {
        var idx = readJsonStore(store, PIPELINE_INDEX_KEY, []);
        if (!Array.isArray(idx)) idx = [];
        if (idx.indexOf(record.id) === -1) {
            idx.push(record.id);
            writeJsonStore(store, PIPELINE_INDEX_KEY, idx);
        }
    }
    return ok;
}

export function loadJob(store, jobId) {
    if (!store || !jobId) return null;
    return readJsonStore(store, PIPELINE_KEY_PREFIX + jobId, null);
}

export function listJobs(store) {
    if (!store) return [];
    var idx = readJsonStore(store, PIPELINE_INDEX_KEY, []);
    if (!Array.isArray(idx)) return [];
    var out = [];
    for (var i = 0; i < idx.length; i++) {
        var job = loadJob(store, idx[i]);
        if (job) out.push(job);
    }
    out.sort(function (a, b) { return String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')); });
    return out;
}

export function deleteJob(store, jobId) {
    if (!store || !jobId) return false;
    if (typeof store.remove === 'function') store.remove(PIPELINE_KEY_PREFIX + jobId);
    else if (typeof store.set === 'function') store.set(PIPELINE_KEY_PREFIX + jobId, '');
    var idx = readJsonStore(store, PIPELINE_INDEX_KEY, []);
    if (Array.isArray(idx)) {
        var next = idx.filter(function (id) { return id !== jobId; });
        writeJsonStore(store, PIPELINE_INDEX_KEY, next);
    }
    return true;
}

/* ───────────────────────── 图片大小校验与压缩（浏览器端） ───────────────────────── */

/**
 * 读取图片文件，超过 maxBytes（默认 2MB）时用 canvas 自动等比缩放并压缩为 JPEG。
 * 返回 { name, mimeType, originalBytes, finalBytes, compressed, width, height, dataUrl }。
 */
export function compressImageFile(file, maxBytes) {
    var limit = Number(maxBytes) > 0 ? Number(maxBytes) : MAX_IMAGE_BYTES;
    return new Promise(function (resolve, reject) {
        if (!file) { reject(new Error('未选择图片')); return; }
        var reader = new FileReader();
        reader.onerror = function () { reject(new Error('读取图片失败：' + (file.name || ''))); };
        reader.onload = function () {
            var dataUrl = String(reader.result || '');
            var originalBytes = file.size || Math.round((dataUrl.length * 3) / 4);
            if (originalBytes <= limit || typeof Image === 'undefined' || typeof document === 'undefined') {
                resolve({
                    name: file.name || '粘贴图片.png',
                    mimeType: file.type || 'image/png',
                    originalBytes: originalBytes,
                    finalBytes: originalBytes,
                    compressed: false,
                    dataUrl: dataUrl
                });
                return;
            }
            var img = new Image();
            img.onerror = function () {
                reject(new Error('图片解码失败：' + (file.name || '')));
            };
            img.onload = function () {
                var maxDim = 1800;
                var w = img.naturalWidth || img.width || 1200;
                var h = img.naturalHeight || img.height || 1200;
                var scale = Math.min(1, maxDim / Math.max(w, h));
                var cw = Math.max(1, Math.round(w * scale));
                var ch = Math.max(1, Math.round(h * scale));
                var canvas = document.createElement('canvas');
                canvas.width = cw;
                canvas.height = ch;
                var ctx = canvas.getContext('2d');
                if (!ctx) {
                    resolve({
                        name: file.name || '图片.jpg',
                        mimeType: file.type || 'image/png',
                        originalBytes: originalBytes,
                        finalBytes: originalBytes,
                        compressed: false,
                        width: w,
                        height: h,
                        dataUrl: dataUrl
                    });
                    return;
                }
                ctx.drawImage(img, 0, 0, cw, ch);
                var quality = 0.82;
                var outUrl = canvas.toDataURL('image/jpeg', quality);
                var estBytes = Math.round((outUrl.length - outUrl.indexOf(',') - 1) * 3 / 4);
                while (estBytes > limit && quality > 0.35) {
                    quality -= 0.15;
                    outUrl = canvas.toDataURL('image/jpeg', quality);
                    estBytes = Math.round((outUrl.length - outUrl.indexOf(',') - 1) * 3 / 4);
                }
                resolve({
                    name: file.name || '压缩图片.jpg',
                    mimeType: 'image/jpeg',
                    originalBytes: originalBytes,
                    finalBytes: estBytes,
                    compressed: true,
                    width: cw,
                    height: ch,
                    dataUrl: outUrl
                });
            };
            img.src = dataUrl;
        };
        reader.readAsDataURL(file);
    });
}
