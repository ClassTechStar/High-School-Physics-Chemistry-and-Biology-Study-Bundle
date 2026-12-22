// judge-graph.js — 坐标图判分（v1.13，方案 §10.2 第 4 条）
//
// 契约（DATA-SCHEMA §2.5）：qType: 'coordinate_graph'
//   answer : [{ kind:'point', x, y } | { kind:'line', a, b, c } | { kind:'function', expr }]
//   tolerance : number（可选；点/线距离阈值默认 0.08）
//
// 要求：条数与类型必须一致（标 2 个交点就画 2 个点，不能多也不能少）。
// 直线统一成 ax+by+c=0 后比较「法向夹角 + 到对方直线上一点的距离」；
// 函数按固定点采样比较（复用 judge-expression，不引入 CAS）。

import { judgeExpression } from './judge-expression.js';

var DEFAULT_TOL = 0.08;
var ANGLE_TOL_DEG = 2;

function toLine(p) {
    if (p && p.kind === 'line') {
        var a = Number(p.a), b = Number(p.b), c = Number(p.c);
        if (!isFinite(a) || !isFinite(b) || !isFinite(c) || (a === 0 && b === 0)) return null;
        var norm = Math.hypot(a, b);
        return { a: a / norm, b: b / norm, c: c / norm };
    }
    return null;
}

function lineAgreement(u, t, tol) {
    if (!u || !t) return false;
    var cos = Math.abs(u.a * t.a + u.b * t.b);
    var angleOk = cos >= Math.cos((ANGLE_TOL_DEG * Math.PI) / 180);
    var px = -t.c * t.a;
    var py = -t.c * t.b;
    var dist = Math.abs(u.a * px + u.b * py + u.c);
    return angleOk && dist <= tol;
}

/** 点判分：欧氏距离 ≤ tol。 */
export function judgePoints(user, target, tol) {
    var t = Number(tol) > 0 ? Number(tol) : DEFAULT_TOL;
    var d = Math.hypot(Number(user.x) - Number(target.x), Number(user.y) - Number(target.y));
    return { correct: d <= t, reason: d <= t ? 'within' : 'far', distance: d, tolerance: t };
}

/** 元素的人类可读写法。 */
export function describe(item) {
    if (!item) return '空';
    if (item.kind === 'point') return '(' + item.x + ', ' + item.y + ')';
    if (item.kind === 'line') return item.a + 'x+' + item.b + 'y+' + item.c + '=0';
    if (item.kind === 'function') return 'y=' + item.expr;
    return String(item.kind || '?');
}

/**
 * 解析界面输入为坐标图元素数组（约定，写入作答提示）：
 *   点：   (2,-1) 或 2,-1
 *   直线： a=1,b=-1,c=2 或 1,-1,2
 *   函数： y=x^2 或 expr=x^2
 * 多行/分号分隔，按 template 的元素顺序取 kind（界面不知道类型时按全为 point 处理）。
 */
export function parseGraphInput(text, template) {
    var lines = String(text == null ? '' : text).split(/[;\n]/).map(function (x) { return x.trim(); }).filter(Boolean);
    var kinds = (template || []).map(function (t) { return t && t.kind; });
    var out = [];
    for (var i = 0; i < lines.length; i++) {
        var line = lines[i];
        var kind = kinds[i] || 'point';
        var nums = (line.match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
        if (kind === 'point') {
            if (nums.length < 2) return { error: 'point-needs-xy:' + line };
            out.push({ kind: 'point', x: nums[0], y: nums[1] });
        } else if (kind === 'line') {
            if (nums.length < 3) return { error: 'line-needs-abc:' + line };
            out.push({ kind: 'line', a: nums[0], b: nums[1], c: nums[2] });
        } else if (kind === 'function') {
            var expr = line.replace(/^\s*(y|expr)\s*=\s*/i, '').trim();
            if (!expr) return { error: 'function-needs-expr:' + line };
            out.push({ kind: 'function', expr: expr });
        } else {
            return { error: 'unknown-kind:' + kind };
        }
    }
    return { items: out };
}

/** 坐标图题判定。 */
export function judgeGraph(userResponse, spec) {
    var s = spec || {};
    var target = Array.isArray(s.answer) ? s.answer : [];
    if (!target.length) return { correct: false, reason: 'no_answer', expected: '', received: '' };
    var user = Array.isArray(userResponse) ? userResponse : [];
    if (user.length !== target.length) {
        return {
            correct: false,
            reason: 'count-mismatch',
            expected: target.length + ' 个元素',
            received: user.length + ' 个元素'
        };
    }
    var pointTol = Number(s.tolerance) > 0 ? Number(s.tolerance) : DEFAULT_TOL;
    var failures = [];
    for (var i = 0; i < target.length; i++) {
        var t = target[i];
        var u = user[i];
        if (!u || u.kind !== t.kind) { failures.push({ index: i, reason: 'kind-mismatch' }); continue; }
        if (t.kind === 'point') {
            var r = judgePoints({ x: u.x, y: u.y }, { x: t.x, y: t.y }, pointTol);
            if (!r.correct) failures.push({ index: i, reason: 'point-far', distance: r.distance });
        } else if (t.kind === 'line') {
            var tl = toLine(t);
            var ul = toLine(u);
            if (!tl || !ul || !lineAgreement(ul, tl, pointTol)) failures.push({ index: i, reason: 'line-mismatch' });
        } else if (t.kind === 'function') {
            var fr = judgeExpression(u.expr, { answer: t.expr });
            if (!fr.correct) failures.push({ index: i, reason: 'function-mismatch' });
        } else {
            failures.push({ index: i, reason: 'unknown-kind' });
        }
    }
    return {
        correct: failures.length === 0,
        reason: failures.length ? failures[0].reason : 'matched',
        expected: target.map(describe).join('；'),
        received: user.map(describe).join('；'),
        failures: failures
    };
}
