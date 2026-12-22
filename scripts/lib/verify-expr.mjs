// verify-expr.mjs — 答案验算表达式（v1.13 S3，方案 §14.2 答案审计前置）
//
// 题库可选字段 verify 形如 "3+1" 或 "F=ma;10-0.2*2*10=2*3"，本模块把它算一遍：
//   · 只允许数字、+ - * / ^、括号、比较号 =（等价于 ==），以及分号分隔的多条等式；
//   · 不 eval、不访问全局、不认变量名 —— 带字母的式子直接判「无法验算」，
//     宁可报出来让人补，也不猜单位/符号。
//   · 浮点比较用相对容差 1e-6。
//
// 约定：verify 里每条「含 = 的式子」都必须成立；若 answer 是纯数字，
// 还要求最后一条式子的右侧（没有 = 时取整条式子）与 answer 在容差内相等。

var TOL = 1e-6;

function tokenize(text) {
    var s = String(text || '');
    var out = [];
    var i = 0;
    while (i < s.length) {
        var ch = s.charAt(i);
        if (/\s/.test(ch)) { i += 1; continue; }
        if (/[0-9.]/.test(ch)) {
            var num = '';
            while (i < s.length && /[0-9.]/.test(s.charAt(i))) { num += s.charAt(i); i += 1; }
            if (!/^\d+(\.\d+)?$/.test(num) && !/^\.\d+$/.test(num)) return { error: 'bad-number:' + num };
            out.push({ type: 'num', value: Number(num) });
            continue;
        }
        if ('+-*/^()='.indexOf(ch) !== -1) {
            out.push({ type: ch === '=' ? 'eq' : 'op', value: ch });
            i += 1;
            continue;
        }
        return { error: 'bad-char:' + ch };
    }
    return { tokens: out };
}

function parseExpr(tokens, pos) {
    var state = { i: pos };
    function peek() { return tokens[state.i]; }
    function next() { return tokens[state.i++]; }

    function parseSum() {
        var left = parseProduct();
        if (left.error) return left;
        while (peek() && peek().type === 'op' && (peek().value === '+' || peek().value === '-')) {
            var op = next().value;
            var right = parseProduct();
            if (right.error) return right;
            left = { value: op === '+' ? left.value + right.value : left.value - right.value };
        }
        return left;
    }
    function parseProduct() {
        var left = parsePower();
        if (left.error) return left;
        while (peek() && peek().type === 'op' && (peek().value === '*' || peek().value === '/')) {
            var op = next().value;
            var right = parsePower();
            if (right.error) return right;
            if (op === '/' && right.value === 0) return { error: 'div-zero' };
            left = { value: op === '*' ? left.value * right.value : left.value / right.value };
        }
        return left;
    }
    function parsePower() {
        var base = parseUnary();
        if (base.error) return base;
        if (peek() && peek().type === 'op' && peek().value === '^') {
            next();
            var exp = parsePower();
            if (exp.error) return exp;
            return { value: Math.pow(base.value, exp.value) };
        }
        return base;
    }
    function parseUnary() {
        if (peek() && peek().type === 'op' && peek().value === '-') {
            next();
            var v = parseUnary();
            if (v.error) return v;
            return { value: -v.value };
        }
        if (peek() && peek().type === 'op' && peek().value === '+') { next(); return parseUnary(); }
        return parseAtom();
    }
    function parseAtom() {
        var tk = peek();
        if (!tk) return { error: 'unexpected-end' };
        if (tk.type === 'num') { next(); return { value: tk.value }; }
        if (tk.type === 'op' && tk.value === '(') {
            next();
            var inner = parseSum();
            if (inner.error) return inner;
            if (!peek() || peek().value !== ')') return { error: 'missing-paren' };
            next();
            return inner;
        }
        return { error: 'unexpected-token:' + String(tk.value) };
    }

    var res = parseSum();
    if (res.error) return res;
    return { value: res.value, end: state.i };
}

function evalSide(text) {
    var tk = tokenize(text);
    if (tk.error) return { error: tk.error };
    if (!tk.tokens.length) return { error: 'empty' };
    var res = parseExpr(tk.tokens, 0);
    if (res.error) return res;
    if (res.end !== tk.tokens.length) return { error: 'trailing-tokens' };
    return { value: res.value };
}

function close(a, b) {
    if (!isFinite(a) || !isFinite(b)) return false;
    var diff = Math.abs(a - b);
    return diff <= TOL || diff <= TOL * Math.max(Math.abs(a), Math.abs(b));
}

/**
 * 验算一条 verify。
 * @param {string} verify 表达式（可含分号分隔的多条）
 * @param {*} [answer] 题目答案（可选；纯数字时参与比对）
 * @returns {{ok:boolean, reason:string, value?:number, checks?:Array}}
 */
export function verifyAnswer(verify, answer) {
    var text = String(verify == null ? '' : verify).trim();
    if (!text) return { ok: false, reason: 'empty' };
    var parts = text.split(';').map(function (x) { return x.trim(); }).filter(Boolean);
    if (!parts.length) return { ok: false, reason: 'empty' };
    var checks = [];
    var lastValue = null;
    for (var i = 0; i < parts.length; i++) {
        var seg = parts[i];
        var at = seg.indexOf('=');
        if (at === -1) {
            var single = evalSide(seg);
            if (single.error) return { ok: false, reason: single.error };
            lastValue = single.value;
            checks.push({ expr: seg, value: single.value });
            continue;
        }
        var left = evalSide(seg.slice(0, at));
        var right = evalSide(seg.slice(at + 1));
        if (left.error) return { ok: false, reason: 'left:' + left.error };
        if (right.error) return { ok: false, reason: 'right:' + right.error };
        var hit = close(left.value, right.value);
        checks.push({ expr: seg, left: left.value, right: right.value, ok: hit });
        if (!hit) return { ok: false, reason: 'mismatch:' + seg, checks: checks };
        lastValue = right.value;
    }
    if (answer != null && String(answer).trim() !== '') {
        var num = Number(String(answer).replace(/[\s,]/g, ''));
        if (isFinite(num) && lastValue != null && !close(num, lastValue)) {
            return { ok: false, reason: 'answer-mismatch:' + answer + '≠' + lastValue, checks: checks, value: lastValue };
        }
    }
    return { ok: true, reason: 'ok', value: lastValue, checks: checks };
}
