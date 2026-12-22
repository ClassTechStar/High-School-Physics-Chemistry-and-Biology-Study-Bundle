// prereq-graph.js — 先修图（v1.13 S1，ESM 纯函数）
//
// 依据优化方案 §6：knowledge.json 的 chapters[].topics[] 新增 prerequisites[]，
// 每条 {{ id, strength: 'hard'|'soft', reason, source }}。本模块只做图计算：
//   索引 / 环检测 / 稳定拓扑序 / 祖先与后代 / 分层 / 覆盖率统计。
// 不碰 DOM、不碰存储，Node 可直接 import 单测（scripts/test-prereq-graph.mjs）。
//
// 稳定性的定义（方案 §6.4「黄金路径」）：同样的数据 → 同样的拓扑序。
// Kahn 算法在同样入度的候选里按「文档顺序」（knowledge.json 中 chapters → topics
// 的原始次序）取最小者，不用随机、不用 Object.keys 的插入序。

/** 边的强度白名单。 */
export var STRENGTHS = ['hard', 'soft'];

function idxName(t) {
    return t && t.name ? String(t.name) : '';
}

/**
 * 建索引。
 * @param {{chapters: Array}} knowledge knowledge.json 解析结果
 * @returns {{subject:string, order:string[], names:Map, chapters:Map, parents:Map, children:Map, rank:Map}}
 */
export function buildIndex(knowledge) {
    var order = [];
    var names = new Map();
    var chapters = new Map();
    var parents = new Map();
    var children = new Map();
    var rank = new Map();
    var chs = (knowledge && knowledge.chapters) || [];
    for (var i = 0; i < chs.length; i++) {
        var ch = chs[i] || {};
        var topics = ch.topics || [];
        for (var j = 0; j < topics.length; j++) {
            var t = topics[j] || {};
            var id = String(t.id || '');
            if (!id) continue;
            if (!names.has(id)) {
                order.push(id);
                rank.set(id, order.length - 1);
            }
            // 边可能先于节点自身被登记（父节点在文档里排在子节点之后）：
            // 这里只补空槽位，不用 [] 覆盖已登记的边。
            if (!parents.has(id)) parents.set(id, []);
            if (!children.has(id)) children.set(id, []);
            names.set(id, idxName(t));
            chapters.set(id, { id: ch.id, name: ch.name });
            var pre = Array.isArray(t.prerequisites) ? t.prerequisites : [];
            for (var k = 0; k < pre.length; k++) {
                var e = pre[k] || {};
                var pid = String(e.id || '');
                if (!pid || pid === id || !STRENGTHS.includes(e.strength)) continue;
                parents.get(id).push({ id: pid, strength: e.strength, reason: String(e.reason || ''), source: String(e.source || '') });
                if (!children.has(pid)) children.set(pid, []);
                children.get(pid).push({ id: id, strength: e.strength, reason: String(e.reason || ''), source: String(e.source || '') });
            }
        }
    }
    return { subject: (knowledge && knowledge.subject) || '', order: order, names: names, chapters: chapters, parents: parents, children: children, rank: rank };
}

/** 找出全部环（DFS，返回 id 数组路径）。自环由 buildIndex 丢弃，不会出现在这里。 */
export function detectCycles(idx) {
    var color = new Map();
    var cycles = [];
    function dfs(u, stack) {
        color.set(u, 1);
        stack.push(u);
        var list = idx.parents.get(u) || [];
        for (var i = 0; i < list.length; i++) {
            var v = list[i].id;
            var c = color.get(v) || 0;
            if (c === 1) {
                var at = stack.indexOf(v);
                cycles.push(stack.slice(at).concat(v));
            } else if (c === 0) {
                dfs(v, stack);
            }
        }
        color.set(u, 2);
        stack.pop();
    }
    for (var i = 0; i < idx.order.length; i++) {
        var id = idx.order[i];
        if (!color.get(id)) dfs(id, []);
    }
    return cycles;
}

/**
 * 稳定拓扑序（先修在前）。
 * 入度为 0 的集合每次取「文档顺序最小」的一个，因此结果只依赖数据本身。
 * 存在环时把剩余节点按文档顺序追加在末尾（不抛错，环由 detectCycles 报给门禁）。
 */
export function topoOrder(idx) {
    var indeg = new Map();
    var i;
    for (i = 0; i < idx.order.length; i++) indeg.set(idx.order[i], 0);
    for (i = 0; i < idx.order.length; i++) {
        var u = idx.order[i];
        var list = idx.children.get(u) || [];
        for (var j = 0; j < list.length; j++) {
            var v = list[j].id;
            if (indeg.has(v)) indeg.set(v, (indeg.get(v) || 0) + 1);
        }
    }
    var ready = [];
    for (i = 0; i < idx.order.length; i++) {
        if ((indeg.get(idx.order[i]) || 0) === 0) ready.push(idx.order[i]);
    }
    function popSmallest() {
        var best = 0;
        for (var k = 1; k < ready.length; k++) {
            if ((idx.rank.get(ready[k]) || 0) < (idx.rank.get(ready[best]) || 0)) best = k;
        }
        return ready.splice(best, 1)[0];
    }
    var out = [];
    var seen = new Set();
    while (ready.length) {
        var cur = popSmallest();
        if (seen.has(cur)) continue;
        seen.add(cur);
        out.push(cur);
        var kids = idx.children.get(cur) || [];
        for (var m = 0; m < kids.length; m++) {
            var kid = kids[m].id;
            if (!indeg.has(kid)) continue;
            indeg.set(kid, (indeg.get(kid) || 0) - 1);
            if ((indeg.get(kid) || 0) === 0 && !seen.has(kid)) ready.push(kid);
        }
    }
    for (i = 0; i < idx.order.length; i++) {
        if (!seen.has(idx.order[i])) out.push(idx.order[i]);
    }
    return out;
}

/** 分层：根节点（无先修）= 0，其余 = max(先修层) + 1。环上节点回落到已计算值。 */
export function layers(idx) {
    var topo = topoOrder(idx);
    var layer = new Map();
    for (var i = 0; i < topo.length; i++) {
        var id = topo[i];
        var pre = idx.parents.get(id) || [];
        var max = -1;
        for (var j = 0; j < pre.length; j++) {
            var v = layer.has(pre[j].id) ? layer.get(pre[j].id) : 0;
            if (v > max) max = v;
        }
        layer.set(id, max + 1);
    }
    return layer;
}

/**
 * 祖先（先修的传递闭包），按拓扑序返回。
 * opts.hardOnly=true 时只沿 hard 边回溯（诊断二错回溯用）。
 */
export function ancestorsOf(idx, id, opts) {
    var hardOnly = !!(opts && opts.hardOnly);
    var topo = topoOrder(idx);
    var pos = new Map();
    for (var i = 0; i < topo.length; i++) pos.set(topo[i], i);
    var seen = new Set();
    var stack = [id];
    while (stack.length) {
        var cur = stack.pop();
        var pre = idx.parents.get(cur) || [];
        for (var j = 0; j < pre.length; j++) {
            if (hardOnly && pre[j].strength !== 'hard') continue;
            var p = pre[j].id;
            if (p === id || seen.has(p)) continue;
            seen.add(p);
            stack.push(p);
        }
    }
    return Array.from(seen).sort(function (a, b) { return (pos.get(a) || 0) - (pos.get(b) || 0); });
}

/** 后代（被本节点约束的下游），按拓扑序返回；strengthOf 可只看 hard。 */
export function descendantsOf(idx, id, opts) {
    var hardOnly = !!(opts && opts.hardOnly);
    var topo = topoOrder(idx);
    var pos = new Map();
    for (var i = 0; i < topo.length; i++) pos.set(topo[i], i);
    var seen = new Set();
    var stack = [id];
    while (stack.length) {
        var cur = stack.pop();
        var kids = idx.children.get(cur) || [];
        for (var j = 0; j < kids.length; j++) {
            if (hardOnly && kids[j].strength !== 'hard') continue;
            var c = kids[j].id;
            if (c === id || seen.has(c)) continue;
            seen.add(c);
            stack.push(c);
        }
    }
    return Array.from(seen).sort(function (a, b) { return (pos.get(a) || 0) - (pos.get(b) || 0); });
}

/** 覆盖率与强度统计（check:graph 门禁用）。 */
export function coverageStats(idx) {
    var total = idx.order.length;
    var withPrereq = 0;
    var hard = 0;
    var soft = 0;
    var maxLayer = 0;
    var lay = layers(idx);
    for (var i = 0; i < idx.order.length; i++) {
        var id = idx.order[i];
        var list = idx.parents.get(id) || [];
        if (list.length) withPrereq += 1;
        for (var j = 0; j < list.length; j++) {
            if (list[j].strength === 'hard') hard += 1; else soft += 1;
        }
        var l = lay.get(id) || 0;
        if (l > maxLayer) maxLayer = l;
    }
    return {
        total: total,
        withPrereq: withPrereq,
        coverage: total ? withPrereq / total : 0,
        hard: hard,
        soft: soft,
        maxLayer: maxLayer
    };
}

/** 节点详情（图谱点开时展示：课标条目 / 先修 / 被依赖 / 章）。 */
export function describeNode(idx, id) {
    var pre = (idx.parents.get(id) || []).slice();
    var post = (idx.children.get(id) || []).slice();
    pre.sort(function (a, b) { return a.strength === b.strength ? 0 : (a.strength === 'hard' ? -1 : 1); });
    return {
        id: id,
        name: idx.names.get(id) || '',
        chapter: idx.chapters.get(id) || null,
        prerequisites: pre,
        dependents: post
    };
}
