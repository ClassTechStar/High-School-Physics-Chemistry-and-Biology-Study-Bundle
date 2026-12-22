// judge-numberline.js — 数轴（点 / 开闭区间 / 解集）判分（v1.13，方案 §10.2 第 3 条）
//
// 契约（DATA-SCHEMA §2.5）：qType: 'number_line'
//   answer : string（如 'x>2'、'-1≤x<3'、'x≤-1或x≥2'）或区间模型数组
//
// 判分把「用户写法」与「标准答案」都折算成 ℝ 上的区间并集再比：
//   · 端点用 1e-9 容差；
//   · 开闭必须一致（x>2 与 x≥2 不是同一个集合）；
//   · 无穷端点的开闭不影响结果。
// 不猜「约等于」，也不做代数变形：只解析线性不等式。

var INF = Infinity;

/** 解析单个不等式（单变量 x）。返回 { lo, hi, loClosed, hiClosed } 或 null。 */
function parseOne(text) {
    var s = String(text == null ? '' : text).toLowerCase().replace(/\s+/g, '').replace(/[−–—]/g, '-');
    s = s.replace(/≤/g, '<=').replace(/≥/g, '>=').replace(/＜/g, '<').replace(/＞/g, '>');
    if (!s) return null;
    var eq = /^x=(-?\d+(?:\.\d+)?)$/.exec(s);
    if (eq) { var v = Number(eq[1]); return { lo: v, hi: v, loClosed: true, hiClosed: true }; }
    var m = /^x(<=|>=|<|>)(-?\d+(?:\.\d+)?)$/.exec(s);
    if (m) {
        var op = m[1];
        var num = Number(m[2]);
        if (op === '<') return { lo: -INF, hi: num, loClosed: false, hiClosed: false };
        if (op === '<=') return { lo: -INF, hi: num, loClosed: false, hiClosed: true };
        if (op === '>') return { lo: num, hi: INF, loClosed: false, hiClosed: false };
        return { lo: num, hi: INF, loClosed: true, hiClosed: false };
    }
    m = /^(-?\d+(?:\.\d+)?)(<=|>=|<|>)x$/.exec(s);
    if (m) {
        var num2 = Number(m[1]);
        var op2 = m[2];
        if (op2 === '<') return { lo: num2, hi: INF, loClosed: false, hiClosed: false };
        if (op2 === '<=') return { lo: num2, hi: INF, loClosed: true, hiClosed: false };
        if (op2 === '>') return { lo: -INF, hi: num2, loClosed: false, hiClosed: false };
        return { lo: -INF, hi: num2, loClosed: false, hiClosed: true };
    }
    m = /^(-?\d+(?:\.\d+)?)(<=|>=|<|>)x(<=|>=|<|>)(-?\d+(?:\.\d+)?)$/.exec(s);
    if (m) {
        var a = Number(m[1]);
        var l = m[2];
        var r = m[3];
        var b = Number(m[4]);
        if (a > b) return null;
        return { lo: a, hi: b, loClosed: l === '<=', hiClosed: r === '<=' };
    }
    return null;
}

/** 解析解集字符串（支持 '或'、'∪'、',' 分隔）。 */
export function parseSet(text) {
    var s = String(text == null ? '' : text);
    var parts = s.split(/或|∪|,|，/).map(function (x) { return x.trim(); }).filter(Boolean);
    var out = [];
    for (var i = 0; i < parts.length; i++) {
        var one = parseOne(parts[i]);
        if (!one) return { error: 'unparsed:' + parts[i] };
        out.push(one);
    }
    if (!out.length) return { error: 'empty' };
    return { intervals: normalizeSet(out) };
}

/** 排序 + 合并相邻/重叠区间。 */
export function normalizeSet(list) {
    var arr = (list || []).filter(function (x) {
        return x && (x.lo < x.hi || (x.lo === x.hi && x.loClosed && x.hiClosed));
    }).map(function (x) {
        return {
            lo: x.lo, hi: x.hi,
            loClosed: x.lo === -INF ? false : !!x.loClosed,
            hiClosed: x.hi === INF ? false : !!x.hiClosed
        };
    });
    arr.sort(function (a, b) { return a.lo - b.lo; });
    var out = [];
    for (var i = 0; i < arr.length; i++) {
        var cur = arr[i];
        var prev = out[out.length - 1];
        if (prev && (cur.lo < prev.hi || (cur.lo === prev.hi && (prev.hiClosed || cur.loClosed)))) {
            if (cur.hi > prev.hi) { prev.hi = cur.hi; prev.hiClosed = cur.hiClosed; }
            else if (cur.hi === prev.hi) prev.hiClosed = prev.hiClosed || cur.hiClosed;
            continue;
        }
        out.push(cur);
    }
    return out;
}

function sameInterval(a, b) {
    var eps = 1e-9;
    var loOk = (a.lo === b.lo) || Math.abs(a.lo - b.lo) <= eps;
    var hiOk = (a.hi === b.hi) || Math.abs(a.hi - b.hi) <= eps;
    if (!loOk || !hiOk) return false;
    if (!(a.lo === -INF && b.lo === -INF) && a.loClosed !== b.loClosed) return false;
    if (!(a.hi === INF && b.hi === INF) && a.hiClosed !== b.hiClosed) return false;
    return true;
}

/** 两个解集是否相等。 */
export function sameSet(modelA, modelB) {
    var A = Array.isArray(modelA) ? normalizeSet(modelA) : modelA;
    var B = Array.isArray(modelB) ? normalizeSet(modelB) : modelB;
    if (!A || !B || A.length !== B.length) return false;
    for (var i = 0; i < A.length; i++) if (!sameInterval(A[i], B[i])) return false;
    return true;
}

/** 解集 → 展示字符串。 */
export function formatSet(intervals) {
    var list = normalizeSet(intervals || []);
    if (!list.length) return '空集';
    return list.map(function (x) {
        if (x.lo === x.hi) return 'x=' + x.lo;
        if (x.lo === -INF && x.hi === INF) return '全体实数';
        if (x.lo === -INF) return 'x' + (x.hiClosed ? '≤' : '<') + x.hi;
        if (x.hi === INF) return 'x' + (x.loClosed ? '≥' : '>') + x.lo;
        return x.lo + (x.loClosed ? '≤' : '<') + 'x' + (x.hiClosed ? '≤' : '<') + x.hi;
    }).join(' 或 ');
}

/**
 * 数轴题判定。
 * @param {string|Array} userText
 * @param {{answer:string|Array}} spec
 */
export function judgeNumberLine(userText, spec) {
    var expected = Array.isArray(spec && spec.answer) ? { intervals: normalizeSet(spec.answer) } : parseSet(spec && spec.answer);
    if (!expected || expected.error) {
        return { correct: false, reason: 'no_answer', expected: String(spec && spec.answer), received: String(userText) };
    }
    var got = Array.isArray(userText) ? { intervals: normalizeSet(userText) } : parseSet(userText);
    if (!got || got.error) {
        return {
            correct: false,
            reason: got && got.error ? got.error : 'empty',
            expected: formatSet(expected.intervals),
            received: String(userText == null ? '' : userText)
        };
    }
    var ok = sameSet(expected.intervals, got.intervals);
    return {
        correct: ok,
        reason: ok ? 'same-set' : 'set-mismatch',
        expected: formatSet(expected.intervals),
        received: formatSet(got.intervals)
    };
}
