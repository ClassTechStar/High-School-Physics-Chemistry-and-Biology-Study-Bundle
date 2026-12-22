// similarity.js — 重复题判定（v1.13 S5，ESM 纯函数）
//
// 依据优化方案 §9.1（小马错题本做法）：题干规范化 → 相似度 ≥ 阈值即判为同一题，
// 不新建条目，而是在原题下 wrongCount++。阈值默认 0.9，可在设置里调低/调高。
//
// 算法两路并用，取较大值：
//   1. 词元 Jaccard（中文按 2-gram、英文/数字按词）；
//   2. 64 位 SimHash 的 1 − 汉明距离/64，抗「同题不同空格/选项顺序」。
// 都是确定性计算，不依赖随机数；同输入同输出。

import { normalizeAnswer } from './judge.js';

/** 题干规范化：去 LaTeX 空白、全半角、标点、选项字母前缀与选项正文。 */
export function normalizeStem(text) {
    var s = String(text == null ? '' : text);
    if (typeof s.normalize === 'function') s = s.normalize('NFKC');
    s = s.replace(/\[a-zA-Z]+/g, ' ');
    s = s.replace(/[（(]\s*[)）]/g, ' ');
    s = s.replace(/[_＿]{2,}/g, ' ');
    s = s.toLowerCase();
    s = s.replace(/^\s*[a-h][.、．)）]\s*/gm, ' ');
    s = s.replace(/[\s\u00a0\u200b\ufeff]+/g, '');
    s = s.replace(/[。．.，,；;、！!？?：:…·~～"'“”‘’《》()（）\[\]【】{}$\\]/g, '');
    return s;
}

/** 词元集合：CJK 2-gram + 拉丁/数字整词（≥2 字符）。 */
export function tokensOf(text) {
    var s = normalizeStem(text);
    var out = new Set();
    var cjk = s.match(/[\u4e00-\u9fa5]+/g) || [];
    for (var i = 0; i < cjk.length; i++) {
        var run = cjk[i];
        if (run.length === 1) out.add(run);
        for (var j = 0; j + 2 <= run.length; j++) out.add(run.slice(j, j + 2));
    }
    var words = s.match(/[a-z0-9]{2,}/g) || [];
    for (var k = 0; k < words.length; k++) out.add(words[k]);
    return out;
}

function hash32(str, seed) {
    var h = seed >>> 0;
    for (var i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
    }
    return h >>> 0;
}

/** 64 位 SimHash：返回 [hi32, lo32]（无符号）。 */
export function simhash(text) {
    var toks = Array.from(tokensOf(text));
    var bitsHi = 0, bitsLo = 0;
    if (!toks.length) return [0, 0];
    var acc = new Array(64).fill(0);
    for (var i = 0; i < toks.length; i++) {
        var hi = hash32(toks[i], 0x9e3779b1);
        var lo = hash32(toks[i], 0x85ebca6b);
        for (var b = 0; b < 32; b++) {
            acc[b] += ((hi >>> b) & 1) ? 1 : -1;
            acc[b + 32] += ((lo >>> b) & 1) ? 1 : -1;
        }
    }
    for (var k = 0; k < 32; k++) {
        if (acc[k] > 0) bitsHi = (bitsHi | (1 << k)) >>> 0;
        if (acc[k + 32] > 0) bitsLo = (bitsLo | (1 << k)) >>> 0;
    }
    return [bitsHi, bitsLo];
}

function popcount(x) {
    var v = x >>> 0, n = 0;
    while (v) { v &= (v - 1); n++; }
    return n;
}

/** SimHash 相似度 = 1 − 汉明距离/64。 */
export function hashSimilarity(a, b) {
    var ha = simhash(a), hb = simhash(b);
    var d = popcount(ha[0] ^ hb[0]) + popcount(ha[1] ^ hb[1]);
    return 1 - d / 64;
}

/** 词元 Jaccard。 */
export function jaccard(a, b) {
    var A = tokensOf(a), B = tokensOf(b);
    if (!A.size || !B.size) return 0;
    var inter = 0;
    A.forEach(function (t) { if (B.has(t)) inter += 1; });
    return inter / (A.size + B.size - inter);
}

/** 综合相似度 0–1（Jaccard 与 SimHash 取大者）。 */
export function similarity(a, b) {
    var na = normalizeStem(a), nb = normalizeStem(b);
    if (!na || !nb) return 0;
    if (na === nb) return 1;
    return Math.max(jaccard(na, nb), hashSimilarity(na, nb));
}

/** 题干里的数字集合（排序后拼接）。数字是命题里最会改变语义的部分。 */
export function numbersOf(text) {
    var s = String(text == null ? '' : text);
    if (typeof s.normalize === 'function') s = s.normalize('NFKC');
    s = s.replace(/\\[a-zA-Z]+/g, ' ');
    var raw = s.match(/\d+(?:\.\d+)?/g) || [];
    var nums = raw.map(Number).sort(function (a, b) { return a - b; });
    return nums.join(',');
}

/**
 * 是否重复题。
 * 先用「数字集合」做硬闸：题干里的数字变了（5 m/s → 6 m/s）就是另一道题，
 * 相似度再高也不合并；过了硬闸再按阈值判相似度。
 */
export function isDuplicate(a, b, threshold) {
    var t = Number(threshold) > 0 ? Number(threshold) : 0.9;
    if (numbersOf(a) !== numbersOf(b)) return false;
    return similarity(a, b) >= t;
}

/**
 * 在已有条目里找重复：返回 {index, item, score} 或 null。
 * items 需带题干字段（默认 question，可用 getText 指定）。
 */
export function findDuplicate(items, candidate, opts) {
    var threshold = Number(opts && opts.threshold) > 0 ? Number(opts.threshold) : 0.9;
    var getText = (opts && opts.getText) || function (it) { return it && (it.question || it.stem || it.text); };
    var target = getText(candidate);
    var best = null;
    var list = items || [];
    for (var i = 0; i < list.length; i++) {
        var s = similarity(target, getText(list[i]));
        if (s >= threshold && (!best || s > best.score)) best = { index: i, item: list[i], score: s };
    }
    return best;
}

/** 答案规范化后是否等值（重复题还要求答案一致，避免「同题干不同问」被合并）。 */
export function sameAnswer(a, b) {
    return normalizeAnswer(a) === normalizeAnswer(b);
}
