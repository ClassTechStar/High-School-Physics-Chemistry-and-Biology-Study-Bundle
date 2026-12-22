// variation.js — 举一反三判分闭环 + 规则式掌握概率（v1.13 S5，ESM 纯函数）
//
// 依据优化方案 §9.2（小马错题本）：变式题不只是「给题」，要「判题 → 掌握概率」。
// 规则（写死不黑箱）：
//   · 变式全对：概率 +0.2；
//   · 有错：概率 −0.3（下限 0）；
//   · 「一键标熟」把概率置 0.9 并留痕（由调用方写日志）。
// 概率只用于排序与提示，不写回题库，也不冒充掌握度（掌握度仍是 mastery.js 的口径）。

export var PROB_MIN = 0;
export var PROB_MAX = 1;
export var STEP_UP = 0.2;
export var STEP_DOWN = 0.3;
export var MANUAL_MARK = 0.9;

function clampProb(p) {
    var n = Number(p);
    if (!isFinite(n)) return 0;
    return Math.max(PROB_MIN, Math.min(PROB_MAX, n));
}

/** 初始概率：新错题按 0.2 起（有「刚做错」的负证据）。 */
export function initialProbability() {
    return 0.2;
}

/**
 * 一组变式后的概率。
 * @param {number} prob 当前概率
 * @param {Array<boolean>} results 每道变式是否答对
 * @returns {{probability:number, delta:number, allCorrect:boolean}}
 */
export function applySet(prob, results) {
    var list = Array.isArray(results) ? results : [];
    if (!list.length) return { probability: clampProb(prob), delta: 0, allCorrect: false };
    var allCorrect = list.every(function (x) { return x === true; });
    var delta = allCorrect ? STEP_UP : -STEP_DOWN;
    var next = clampProb(clampProb(prob) + delta);
    return { probability: next, delta: next - clampProb(prob), allCorrect: allCorrect };
}

/** 单题版本（逐题更新）。 */
export function applyOne(prob, correct) {
    return applySet(prob, [correct === true]);
}

/** 一键标熟：置 0.9（低于「已掌握」阈值但要能被界面识别为人工确认）。 */
export function markMastered() {
    return MANUAL_MARK;
}

/** 概率 → 提示等级（只用于界面措辞）。 */
export function levelOf(prob) {
    var p = clampProb(prob);
    if (p <= 0.2) return '刚做错';
    if (p < 0.5) return '还不稳';
    if (p < MANUAL_MARK) return '渐熟';
    return '已标熟';
}

/**
 * 变式题是否可进判分闭环：需要父题、知识点与判分方式。
 * 返回 {ready, missing[]}，缺失项用于界面提示，不静默吞掉。
 */
export function readiness(variation) {
    var v = variation || {};
    var missing = [];
    if (!v.parentId) missing.push('parentId');
    if (!Array.isArray(v.kpIds) || !v.kpIds.length) missing.push('kpIds');
    if (!v.answer && v.answer !== 0) missing.push('answer');
    return { ready: missing.length === 0, missing: missing };
}
