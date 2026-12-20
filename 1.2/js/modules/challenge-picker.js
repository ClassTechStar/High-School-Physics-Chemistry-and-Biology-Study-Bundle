// challenge-picker.js — 随机挑战抽题纯函数（v1.12 S2，ESM）
//
// 优化方案 §6.1：一局 10 题，跨科或限科目；只抽可自动判分的题型；
// 按 mastery-tracker 的薄弱知识点加权；每题曝光 ≤ 阈值（避免重复曝光污染掌握度）。
//
// 纯函数，无 DOM 无存储；浏览器端由 js/random-challenge.js 调用，
// Node 端由 scripts/test-challenge-picker.mjs 单测同一份实现。

import { computeMastery } from './mastery.js';

/** 随机挑战只抽这五类（可自动判分）；主观题不适合「快节奏挑战」。 */
export var CHALLENGE_TYPES = [
    'single_choice',
    'multiple_choice',
    'true_false',
    'matching',
    'ordering'
];

/** 同一题在一局内最多曝光几次。 */
export var DEFAULT_EXPOSURE_CAP = 3;

/**
 * 薄弱权重：把掌握度记录换算成「该多练」的权重因子。
 * 未练过（掌握度 0）权重最高；已掌握（≥0.8）降到 0.35，避免反复推已会的题。
 * @param {object} records 形如 { 'physics::牛顿定律': {attempts, correct, ...} }
 * @param {number} [now]
 * @returns {object} { 'subject::知识点': 权重因子 }
 */
export function weaknessWeights(records, now) {
    var out = {};
    if (!records || typeof records !== 'object') return out;
    var ts = Number(now) || Date.now();
    for (var key in records) {
        if (!Object.prototype.hasOwnProperty.call(records, key)) continue;
        var score = computeMastery(records[key], ts);
        out[key] = score >= 0.8 ? 0.35 : (1 + 2 * (1 - score));
    }
    return out;
}

/** 单题的抽取权重：基准 1 + 各知识点薄弱因子之和。 */
export function questionWeight(q, weights) {
    var w = 1;
    var kps = (q && q.knowledgePoints) || [];
    for (var i = 0; i < kps.length; i++) {
        var key = (q.subject || '') + '::' + kps[i];
        var f = weights ? weights[key] : 0;
        if (f) w += f;
    }
    return Math.max(0.05, w);
}

/**
 * 加权随机抽题（不放回）。
 * @param {Array} candidates 候选题，每项需带 id / kind / knowledgePoints / subject
 * @param {object} [opts]
 * @param {number} [opts.count=10] 本局题量
 * @param {object} [opts.weights] 薄弱权重表
 * @param {object} [opts.exposures] { id: 已曝光次数 }
 * @param {number} [opts.maxExposure] 单题曝光上限
 * @param {string[]} [opts.types] 允许的题型
 * @param {function} [opts.rnd] 随机源（传固定实现即可复现）
 * @returns {Array} 抽中的题
 */
export function pickChallenge(candidates, opts) {
    opts = opts || {};
    var count = Math.max(0, Number(opts.count) || 10);
    var maxExposure = Number(opts.maxExposure) > 0 ? Number(opts.maxExposure) : DEFAULT_EXPOSURE_CAP;
    var exposures = opts.exposures || {};
    var weights = opts.weights || {};
    var rnd = typeof opts.rnd === 'function' ? opts.rnd : Math.random;
    var types = opts.types || CHALLENGE_TYPES;

    var pool = (candidates || []).filter(function (q) {
        return q && types.indexOf(q.kind) !== -1;
    });

    // 曝光上限：优先剔除超限题；不够开局时再放宽（宁可重复也不让一局开不出来）
    var fresh = pool.filter(function (q) { return (exposures[q.id] || 0) < maxExposure; });
    var usePool = fresh.length >= count ? fresh : pool;
    if (!usePool.length) return [];

    var remaining = usePool.slice();
    var picked = [];
    while (picked.length < count && remaining.length) {
        var ws = remaining.map(function (q) { return questionWeight(q, weights); });
        var total = 0;
        for (var i = 0; i < ws.length; i++) total += ws[i];
        var r = rnd() * total;
        var idx = remaining.length - 1;
        for (var j = 0; j < remaining.length; j++) {
            r -= ws[j];
            if (r <= 0) { idx = j; break; }
        }
        picked.push(remaining[idx]);
        remaining.splice(idx, 1);
    }
    return picked;
}
