// diagnosis.js — 两题规则诊断引擎（v1.13 S2，ESM 纯函数）
//
// 依据优化方案 §7.1（借 jctp 的两题规则），规则写死在这里，界面只做呈现：
//   · 每个知识点最多问 2 题；
//   · 首题答对 → mastered（可跳过其全部先修）；
//   · 首题答错 → 再加问一道（同级或更简单），二错 → weak，沿 hard 先修回溯；
//   · 二答对 → shaky，不回溯，但进路径；
//   · 未测到 → unknown（「未测」不等于「不会」，方案 §7.1 第 4 条）。
//
// 结果只依赖作答序列：同样作答 → 同样状态与同样路径（黄金用例见
// scripts/test-diagnosis.mjs）。本文件不碰 DOM / 存储。

import { ancestorsOf, topoOrder } from './prereq-graph.js';

export var STATUSES = ['unknown', 'mastered', 'shaky', 'weak'];
export var STATUS_ZH = { unknown: '未测', mastered: '已掌握', shaky: '不稳', weak: '薄弱' };
export var MAX_QUESTIONS_PER_TOPIC = 2;

/** 筛查预算（方案 §7.1：单点 8–30、整章 20–60）。 */
export function budgetFor(mode, count) {
    var n = Number(count) || 1;
    if (mode === 'topic') return 8;
    if (mode === 'chapter') return Math.max(20, Math.min(60, n * 2));
    if (mode === 'book') return Math.max(20, Math.min(60, n * 2));
    return 20;
}

export function initState() {
    return { topics: {}, budget: { total: 0, used: 0 }, updatedAt: 0 };
}

function ensure(state, topicId) {
    var st = state || (state = initState());
    if (!st.topics) st.topics = {};
    var t = st.topics[topicId];
    if (!t) {
        t = { asked: 0, correct: 0, wrong: 0, status: 'unknown', round: 0 };
        st.topics[topicId] = t;
    }
    return t;
}

/** 该点的当前状态（未记录时返回 unknown 的副本）。 */
export function statusOf(state, topicId) {
    var t = state && state.topics && state.topics[topicId];
    return t ? t.status : 'unknown';
}

/**
 * 下一题：返回 null 表示该点已判完（不再问）。
 * @returns {{topicId:string, phase:number, round:number}|null}
 */
export function nextQuestion(state, topicId) {
    var t = ensure(state, topicId);
    if (t.status === 'weak' || t.status === 'shaky' || t.status === 'mastered') return null;
    if (t.asked >= MAX_QUESTIONS_PER_TOPIC) return null;
    return { topicId: topicId, phase: t.asked + 1, round: t.round };
}

/**
 * 记一次作答（第一题或第二题），返回状态机结果。
 * @returns {{status:string, asked:number, decided:boolean, needSecond:boolean, changed:boolean}}
 */
export function applyAnswer(state, topicId, correct) {
    var t = ensure(state, topicId);
    var before = t.status;
    t.asked += 1;
    if (correct) t.correct += 1; else t.wrong += 1;
    if (t.asked === 1) {
        t.status = correct ? 'mastered' : 'unknown';
    } else if (t.asked >= 2) {
        // 二答：此时以「是否曾答错」为准 —— 首错 + 二对 = 不稳，首错 + 二错 = 薄弱。
        t.status = correct ? 'shaky' : 'weak';
    }
    if (state && state.budget) state.budget.used = (Number(state.budget.used) || 0) + 1;
    return {
        status: t.status,
        asked: t.asked,
        decided: t.status === 'mastered' || t.status === 'shaky' || t.status === 'weak',
        needSecond: t.status === 'unknown' && t.asked < MAX_QUESTIONS_PER_TOPIC,
        changed: before !== t.status
    };
}

/**
 * 二错回溯：沿先修往上找「该补的点」。
 * hard 边优先于 soft；已掌握的点跳过；按拓扑序（先修在前）返回，最多 limit 个。
 */
export function backtrack(state, topicId, idx, limit) {
    var cap = Number(limit) > 0 ? Number(limit) : 5;
    if (statusOf(state, topicId) !== 'weak') return [];
    var hardFirst = ancestorsOf(idx, topicId, { hardOnly: true });
    var all = ancestorsOf(idx, topicId, {});
    var out = [];
    var seen = new Set([topicId]);
    function take(list) {
        for (var i = 0; i < list.length && out.length < cap; i++) {
            var id = list[i];
            if (seen.has(id)) continue;
            if (statusOf(state, id) === 'mastered') continue;
            seen.add(id);
            out.push(id);
        }
    }
    take(hardFirst);
    take(all);
    return out;
}

/**
 * 学习路径：目标点（薄弱/不稳）+ 其祖先子图，按稳定拓扑序返回。
 * 已掌握的点不进入路径（首题答对即视为可跳过先修，方案 §7.1）。
 */
export function planPath(state, idx, targets) {
    var goal = (targets && targets.length ? targets : Object.keys((state && state.topics) || {}).filter(function (id) {
        var s = statusOf(state, id);
        return s === 'weak' || s === 'shaky';
    }));
    var set = new Set();
    for (var i = 0; i < goal.length; i++) {
        var id = String(goal[i]);
        if (!idx.parents.has(id)) continue;
        set.add(id);
        var pre = ancestorsOf(idx, id, {});
        for (var j = 0; j < pre.length; j++) set.add(pre[j]);
    }
    var topo = topoOrder(idx);
    var out = [];
    for (var k = 0; k < topo.length; k++) {
        var tid = topo[k];
        if (!set.has(tid)) continue;
        if (statusOf(state, tid) === 'mastered') continue;
        out.push(tid);
    }
    return out;
}

/** 预算检查：到上限后未测到的点保持 unknown（诚实标注）。 */
export function canAsk(state) {
    var b = (state && state.budget) || {};
    var total = Number(b.total) || 0;
    if (!total) return true;
    return (Number(b.used) || 0) < total;
}

export function setBudget(state, total) {
    if (!state.budget) state.budget = { total: 0, used: 0 };
    state.budget.total = Math.max(0, Number(total) || 0);
    return state.budget;
}

/** 结果页三列（薄弱 / 不稳 / 未测）＋ 已掌握。 */
export function summarize(state, topicIds) {
    var ids = topicIds && topicIds.length ? topicIds : Object.keys((state && state.topics) || {});
    var out = { weak: [], shaky: [], unknown: [], mastered: [] };
    for (var i = 0; i < ids.length; i++) {
        var id = ids[i];
        var s = statusOf(state, id);
        out[s === 'weak' ? 'weak' : s === 'shaky' ? 'shaky' : s === 'mastered' ? 'mastered' : 'unknown'].push(id);
    }
    return out;
}
