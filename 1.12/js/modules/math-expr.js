// math-expr.js — 安全表达式解析与求值（无 eval / new Function）
//
// 用途：坐标图画板的函数曲线实时预览。CSP 为 script-src 'self'，eval 被禁止，
// 因此不能拿 new Function 直接执行学生输入；这里用一个只认识数学的小型
// 递归下降解析器：数字、x、pi/π/e、+ - * / ^、括号、少数函数，其余一律报错。
//
// 安全边界：不支持赋值、语句、属性访问、逗号表达式；任何未知标识符都报错。
// 精度边界：这是预览用求值器，不是符号计算；等价性判分仍走 judge-expression.js。

export var CONSTANTS = { pi: Math.PI, '\u03C0': Math.PI, e: Math.E };

export var FUNCTIONS = {
    sin: Math.sin,
    cos: Math.cos,
    tan: Math.tan,
    asin: Math.asin,
    acos: Math.acos,
    atan: Math.atan,
    sqrt: Math.sqrt,
    cbrt: function (v) { return Math.cbrt ? Math.cbrt(v) : (v < 0 ? -Math.pow(-v, 1 / 3) : Math.pow(v, 1 / 3)); },
    abs: Math.abs,
    ln: Math.log,
    log: function (v) { return Math.log(v) / Math.LN10; },
    exp: Math.exp
};

/** 词法：返回 token 数组；非法字符直接抛错（由 parseExpr 转成中文提示）。 */
export function tokenize(src) {
    var s = String(src == null ? '' : src);
    var out = [];
    var i = 0;
    while (i < s.length) {
        var ch = s[i];
        if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') { i++; continue; }
        if (ch >= '0' && ch <= '9' || ch === '.') {
            var m = /^\d*\.?\d+(?:[eE][-+]?\d+)?/.exec(s.slice(i));
            if (!m) throw new Error('数字格式不对：' + s.slice(i, i + 4));
            out.push({ t: 'num', v: Number(m[0]) });
            i += m[0].length;
            continue;
        }
        if (/[A-Za-z\u03C0]/.test(ch)) {
            var w = /^[A-Za-z\u03C0]+/.exec(s.slice(i));
            out.push({ t: 'id', v: w[0] });
            i += w[0].length;
            continue;
        }
        if ('+-*/^()'.indexOf(ch) >= 0) { out.push({ t: 'op', v: ch }); i++; continue; }
        if (ch === '\u00D7') { out.push({ t: 'op', v: '*' }); i++; continue; }
        if (ch === '\u00F7') { out.push({ t: 'op', v: '/' }); i++; continue; }
        if (ch === '\u2212') { out.push({ t: 'op', v: '-' }); i++; continue; }
        throw new Error('不认识的符号：' + ch);
    }
    return out;
}

/**
 * 解析成 AST。成功 { ok:true, ast }；失败 { ok:false, error }（中文，可直接展示）。
 */
export function parseExpr(src) {
    var toks;
    try { toks = tokenize(src); } catch (e) { return { ok: false, error: e.message }; }
    if (!toks.length) return { ok: false, error: '表达式为空' };
    var pos = 0;

    function peek() { return toks[pos]; }
    function eat(v) {
        var t = peek();
        if (t && t.t === 'op' && t.v === v) { pos++; return true; }
        return false;
    }
    function startsPrimary(t) {
        if (!t) return false;
        if (t.t === 'num' || t.t === 'id') return true;
        return t.t === 'op' && t.v === '(';
    }

    function parseExprNode() {
        var left = parseTerm();
        while (peek() && peek().t === 'op' && (peek().v === '+' || peek().v === '-')) {
            var op = toks[pos++].v;
            left = { t: 'op', o: op, l: left, r: parseTerm() };
        }
        return left;
    }

    function parseTerm() {
        var left = parseUnary();
        for (;;) {
            var t = peek();
            if (t && t.t === 'op' && (t.v === '*' || t.v === '/')) {
                pos++;
                left = { t: 'op', o: t.v, l: left, r: parseUnary() };
            } else if (startsPrimary(t) && !(t.t === 'id' && FUNCTIONS[t.v] && false)) {
                // 隐式乘法：2x、2(x+1)、x(x+1)
                left = { t: 'op', o: '*', l: left, r: parseUnary() };
            } else break;
        }
        return left;
    }

    function parseUnary() {
        var t = peek();
        if (t && t.t === 'op' && (t.v === '-' || t.v === '+')) {
            pos++;
            var node = parseUnary();
            return t.v === '-' ? { t: 'neg', e: node } : node;
        }
        return parsePower();
    }

    function parsePower() {
        var base = parsePrimary();
        if (peek() && peek().t === 'op' && peek().v === '^') {
            pos++;
            // 右结合：2^3^2 = 2^(3^2)
            return { t: 'op', o: '^', l: base, r: parseUnary() };
        }
        return base;
    }

    function parsePrimary() {
        var t = peek();
        if (!t) throw new Error('表达式在末尾缺少内容');
        if (t.t === 'num') { pos++; return { t: 'num', v: t.v }; }
        if (t.t === 'id') {
            pos++;
            var name = t.v;
            if (FUNCTIONS[name]) {
                if (!eat('(')) throw new Error('函数 ' + name + ' 后要跟括号');
                var arg = parseExprNode();
                if (!eat(')')) throw new Error('函数 ' + name + ' 的括号未闭合');
                return { t: 'fn', f: name, a: arg };
            }
            if (name === 'x') return { t: 'var' };
            if (name in CONSTANTS) return { t: 'num', v: CONSTANTS[name] };
            throw new Error('不认识的标识符：' + name + '（只支持 x、函数名与 pi/e）');
        }
        if (t.t === 'op' && t.v === '(') {
            pos++;
            var inner = parseExprNode();
            if (!eat(')')) throw new Error('括号未闭合');
            return inner;
        }
        throw new Error('这里需要一个数或 x，实际是：' + t.v);
    }

    var ast;
    try { ast = parseExprNode(); } catch (e) { return { ok: false, error: e.message }; }
    if (pos < toks.length) {
        var rest = toks[pos];
        return { ok: false, error: '多余的符号：' + rest.v };
    }
    return { ok: true, ast: ast };
}

/** 求值：x 为自变量；非法运算自然返回 NaN/Infinity（由画板断线处理）。 */
export function evaluate(ast, x) {
    if (!ast) return NaN;
    switch (ast.t) {
        case 'num': return ast.v;
        case 'var': return Number(x);
        case 'neg': return -evaluate(ast.e, x);
        case 'fn': return FUNCTIONS[ast.f](evaluate(ast.a, x));
        case 'op':
            switch (ast.o) {
                case '+': return evaluate(ast.l, x) + evaluate(ast.r, x);
                case '-': return evaluate(ast.l, x) - evaluate(ast.r, x);
                case '*': return evaluate(ast.l, x) * evaluate(ast.r, x);
                case '/': return evaluate(ast.l, x) / evaluate(ast.r, x);
                case '^': return Math.pow(evaluate(ast.l, x), evaluate(ast.r, x));
                default: return NaN;
            }
        default: return NaN;
    }
}

/** 预览用编译器：{ ok:true, fn } 或 { ok:false, error }。 */
export function compile(text) {
    var r = parseExpr(text);
    if (!r.ok) return r;
    var ast = r.ast;
    return { ok: true, ast: ast, fn: function (x) { return evaluate(ast, x); } };
}
