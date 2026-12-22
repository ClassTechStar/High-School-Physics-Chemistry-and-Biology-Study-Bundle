// judge-expression.js — 表达式等价判分（v1.13.3，方案 §10.2 第 2 条）
//
// 契约（DATA-SCHEMA §2.5）：qType: 'expression'
//   answer  : string（标准形式，单一变量 x）
//   accept  : string[]（至少 2 个等价形式，lint:qtype 检查）
//   vars    : string[]（可选，默认 ['x']；只支持 1 个变量）
//
// 比较策略：规范化字符串相等 → accept 列表命中 → 随机代入 5 点（固定种子点，非随机）
// 比较数值。不用 CAS、不做符号化简，因此对「因式分解/展开」够用，
// 对需要化简才等价的复杂式可能判错 —— 这条边界写在 DATA-SCHEMA 与文档里。

import { parseNumber } from './judge-numeric.js';

/** 支持的函数与常量。 */
var FUNCS = {
    sin: Math.sin, cos: Math.cos, tan: Math.tan, sqrt: Math.sqrt, abs: Math.abs,
    ln: Math.log, log: function (v) { return Math.log(v) / Math.LN10; }, exp: Math.exp
};
var CONSTS = { pi: Math.PI, e: Math.E };

/** 规范化表达式：全半角、乘除号、隐式乘法、空白。 */
export function normalizeExpr(text) {
    var s = String(text == null ? '' : text);
    if (typeof s.normalize === 'function') s = s.normalize('NFKC');
    s = s.toLowerCase();
    s = s.replace(/[×·⋅]/g, '*').replace(/÷/g, '/').replace(/[−–—]/g, '-');
    s = s.replace(/π/g, 'pi').replace(/√/g, 'sqrt');
    s = s.replace(/\s+/g, '');
    s = s.replace(/\*\*/g, '^');
    // 隐式乘法：2x → 2*x，2(x+1) → 2*(x+1)，)( → )*(
    s = s.replace(/(\d)(?=[a-z(])/g, '$1*');
    s = s.replace(/\)(?=[a-z0-9(])/g, ')*');
    s = s.replace(/([a-z]+)(?=\()/g, function (m, word) {
        // 函数名保留（sin(），其余变量后接括号按乘法（x(2) → x*(2)）
        return /^(sin|cos|tan|sqrt|abs|ln|log|exp)$/.test(word) ? word : word + '*';
    });
    return s;
}

/** 递归下降求值：token 化后计算。返回 { value } 或 { error }。 */
function tokenize(s) {
    var out = [];
    var i = 0;
    while (i < s.length) {
        var ch = s.charAt(i);
        if (/[0-9.]/.test(ch)) {
            var num = '';
            while (i < s.length && /[0-9.]/.test(s.charAt(i))) { num += s.charAt(i); i += 1; }
            out.push({ t: 'num', v: Number(num) });
            continue;
        }
        if (/[a-z]/.test(ch)) {
            var name = '';
            while (i < s.length && /[a-z]/.test(s.charAt(i))) { name += s.charAt(i); i += 1; }
            out.push({ t: 'name', v: name });
            continue;
        }
        if ('+-*/^()'.indexOf(ch) !== -1) { out.push({ t: ch }); i += 1; continue; }
        return { error: 'bad-char:' + ch };
    }
    return { tokens: out };
}

function evaluate(s, varName, varValue) {
    var tk = tokenize(s);
    if (tk.error) return { error: tk.error };
    var toks = tk.tokens;
    var pos = 0;
    function peek() { return toks[pos]; }
    function eat(t) { if (toks[pos] && toks[pos].t === t) { pos += 1; return true; } return false; }
    function parseExpr() {
        var v = parseTerm();
        if (v.error) return v;
        while (peek() && (peek().t === '+' || peek().t === '-')) {
            var op = toks[pos].t; pos += 1;
            var r = parseTerm();
            if (r.error) return r;
            v = { value: op === '+' ? v.value + r.value : v.value - r.value };
        }
        return v;
    }
    function parseTerm() {
        var v = parsePow();
        if (v.error) return v;
        while (peek() && (peek().t === '*' || peek().t === '/')) {
            var op = toks[pos].t; pos += 1;
            var r = parsePow();
            if (r.error) return r;
            if (op === '/' && r.value === 0) return { error: 'div-zero' };
            v = { value: op === '*' ? v.value * r.value : v.value / r.value };
        }
        return v;
    }
    function parsePow() {
        var base = parseUnary();
        if (base.error) return base;
        if (peek() && peek().t === '^') { pos += 1; var ex = parsePow(); if (ex.error) return ex; return { value: Math.pow(base.value, ex.value) }; }
        return base;
    }
    function parseUnary() {
        if (peek() && peek().t === '-') { pos += 1; var v = parseUnary(); if (v.error) return v; return { value: -v.value }; }
        if (peek() && peek().t === '+') { pos += 1; return parseUnary(); }
        return parseAtom();
    }
    function parseAtom() {
        var t = peek();
        if (!t) return { error: 'unexpected-end' };
        if (t.t === 'num') { pos += 1; return { value: t.v }; }
        if (t.t === '(') { pos += 1; var inner = parseExpr(); if (inner.error) return inner; if (!eat(')')) return { error: 'missing-paren' }; return inner; }
        if (t.t === 'name') {
            pos += 1;
            var name = t.v;
            if (name === varName) return { value: varValue };
            if (CONSTS[name] != null) return { value: CONSTS[name] };
            if (FUNCS[name]) {
                if (!eat('(')) return { error: 'fn-needs-paren:' + name };
                var arg = parseExpr();
                if (arg.error) return arg;
                if (!eat(')')) return { error: 'missing-paren' };
                return { value: FUNCS[name](arg.value) };
            }
            return { error: 'unknown-name:' + name };
        }
        return { error: 'unexpected:' + t.t };
    }
    var res = parseExpr();
    if (res.error) return res;
    if (pos !== toks.length) return { error: 'trailing-tokens' };
    if (!isFinite(res.value)) return { error: 'not-finite' };
    return { value: res.value };
}

/** 固定代入点（确定性，不用随机数）。避开 tan 的极点。 */
var SAMPLES = [0.37, 1.13, 2.11, -0.73, -1.61, 3.05];

/** 两个表达式在 6 个固定点上是否等值。 */
export function equivalent(a, b, varName) {
    var v = varName || 'x';
    var na = normalizeExpr(a);
    var nb = normalizeExpr(b);
    if (!na || !nb) return { ok: false, reason: 'empty' };
    if (na === nb) return { ok: true, reason: 'normalized-equal' };
    for (var i = 0; i < SAMPLES.length; i++) {
        var x = SAMPLES[i];
        var va = evaluate(na, v, x);
        var vb = evaluate(nb, v, x);
        if (va.error || vb.error) return { ok: false, reason: va.error || vb.error };
        var scale = Math.max(1, Math.abs(va.value), Math.abs(vb.value));
        if (Math.abs(va.value - vb.value) > 1e-9 * scale) return { ok: false, reason: 'sample-mismatch@' + x };
    }
    return { ok: true, reason: 'sample-equal' };
}

/**
 * 表达式题判定。
 * @param {string} userText
 * @param {{answer:string, accept?:string[], vars?:string[]}} spec
 */
export function judgeExpression(userText, spec) {
    var s = spec || {};
    var answer = String(s.answer == null ? '' : s.answer);
    var varName = Array.isArray(s.vars) && s.vars.length ? String(s.vars[0]) : 'x';
    var user = String(userText == null ? '' : userText);
    if (!normalizeExpr(user)) return { correct: false, reason: 'empty', expected: answer, received: '' };
    if (!normalizeExpr(answer)) return { correct: false, reason: 'no_answer', expected: '', received: user };

    var first = equivalent(user, answer, varName);
    if (first.ok) return { correct: true, reason: first.reason, expected: answer, received: user };

    var accept = Array.isArray(s.accept) ? s.accept : [];
    for (var i = 0; i < accept.length; i++) {
        var r = equivalent(user, accept[i], varName);
        if (r.ok) return { correct: true, reason: 'accept#' + i, expected: accept[i], received: user };
    }
    return { correct: false, reason: first.reason, expected: answer, received: user };
}

/** 数值等价（把纯数字字符串也当表达式处理，如 '1/2' 与 '0.5'）。 */
export function judgeExpressionOrNumber(userText, spec) {
    var direct = judgeExpression(userText, spec);
    if (direct.correct) return direct;
    var u = parseNumber(userText);
    var a = parseNumber(spec && spec.answer);
    if (u && a && Math.abs(u.value - a.value) <= 1e-6 * Math.max(1, Math.abs(a.value))) {
        return { correct: true, reason: 'numeric-equal', expected: a.value, received: u.value };
    }
    return direct;
}
