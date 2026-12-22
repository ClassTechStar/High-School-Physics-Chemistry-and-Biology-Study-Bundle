// math-keyboard.js — 移动端数学符号键盘（v1.13 第四轮）
//
// 设计约束：
//   1. 纯函数先行：insertText / backspace 不碰 DOM，Node 可单测；
//   2. 不改变作答契约：键盘只往现有 <input> 里插字符并派发 input 事件，
//      提交路径仍读同一个 #exam-subjective-input，判分内核完全无感；
//   3. 移动优先：粗指针设备（手机/平板）自动展开；桌面端折叠为一个「符号」切换钮，
//      避免占屏。

export var KEY_SETS = {
    numeric: ['7', '8', '9', '4', '5', '6', '1', '2', '3', '0', '.', '-', 'e', '\u232B', '\u6E05\u9664'],
    expression: ['x', '^2', '^', '\u221A', '\u03C0', '(', ')', '+', '-', '*', '/', 'e', 'sin(', 'cos(', 'tan(', 'ln(', 'log(', 'abs(', '\u2264', '\u2265', '\u232B', '\u6E05\u9664'],
    number_line: ['x', '<', '\u2264', '>', '\u2265', '-', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '\u6216', '\u222A', '(', ')', '[', ']', '\u232B', '\u6E05\u9664'],
    coordinate_graph: ['(', ')', ',', '-', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'y=', 'x^2', '\u232B', '\u6E05\u9664']
};

var BACKSPACE = '\u232B';
var CLEAR = '\u6E05\u9664';

/** 在 [start,end) 处插入文本，返回新值与插入后的光标位。 */
export function insertText(value, start, end, token) {
    var v = String(value == null ? '' : value);
    var s = clamp(start, 0, v.length);
    var e = clamp(end == null ? s : end, s, v.length);
    return { value: v.slice(0, s) + token + v.slice(e), caret: s + token.length };
}

/** 退格：有选区删选区，否则删光标前一个字符。 */
export function backspace(value, start, end) {
    var v = String(value == null ? '' : value);
    var s = clamp(start, 0, v.length);
    var e = clamp(end == null ? s : end, s, v.length);
    if (e > s) return { value: v.slice(0, s) + v.slice(e), caret: s };
    if (s === 0) return { value: v, caret: 0 };
    return { value: v.slice(0, s - 1) + v.slice(s), caret: s - 1 };
}

function clamp(n, min, max) {
    var x = Number(n);
    if (!isFinite(x)) return max;
    return Math.max(min, Math.min(max, Math.round(x)));
}

/** 应用一个键：返回 {value, caret}；CLEAR 返回空串。 */
export function applyKey(value, start, end, key) {
    if (key === CLEAR) return { value: '', caret: 0 };
    if (key === BACKSPACE) return backspace(value, start, end);
    return insertText(value, start, end, key);
}

function needsKeyboard() {
    try {
        if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) return true;
        return (navigator.maxTouchPoints || 0) > 0;
    } catch (e) {
        return false;
    }
}

/**
 * 把符号键盘挂到输入框后面。重复调用安全（同一输入框只挂一次）。
 * 返回 { el, toggle } 便于测试/外部收起。
 */
export function mount(input, kind) {
    if (!input || !input.parentNode) return null;
    if (input.getAttribute('data-math-kb') === '1') {
        var exist = input.parentNode.querySelector('.math-kb');
        return exist ? { el: exist } : null;
    }
    input.setAttribute('data-math-kb', '1');
    input.setAttribute('autocomplete', 'off');
    input.setAttribute('autocapitalize', 'off');
    input.setAttribute('spellcheck', 'false');

    var keys = KEY_SETS[kind] || KEY_SETS.expression;
    var box = document.createElement('div');
    box.className = 'math-kb';
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', '数学符号键盘');

    keys.forEach(function (k) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'math-kb-key' + (k === BACKSPACE || k === CLEAR ? ' is-fn' : '');
        b.textContent = k;
        b.setAttribute('data-key', k);
        b.setAttribute('aria-label', k === BACKSPACE ? '退格' : k === CLEAR ? '清空' : '插入 ' + k);
        box.appendChild(b);
    });

    // pointerdown 不抢走输入框焦点（否则光标位置丢失，插入点不对）
    box.addEventListener('pointerdown', function (e) { e.preventDefault(); });
    box.addEventListener('click', function (e) {
        var btn = e.target && e.target.closest ? e.target.closest('[data-key]') : null;
        if (!btn) return;
        var key = btn.getAttribute('data-key');
        var v = input.value;
        var start = input.selectionStart == null ? v.length : input.selectionStart;
        var end = input.selectionEnd == null ? start : input.selectionEnd;
        var next = applyKey(v, start, end, key);
        input.value = next.value;
        try { input.setSelectionRange(next.caret, next.caret); } catch (err) { /* ignore */ }
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.focus();
    });

    var coarse = needsKeyboard();
    box.hidden = !coarse;
    input.parentNode.insertBefore(box, input.nextSibling);

    var toggle = null;
    if (!coarse) {
        toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'math-kb-toggle';
        toggle.textContent = '\u2328 \u7B26\u53F7';
        toggle.setAttribute('aria-expanded', 'false');
        toggle.addEventListener('click', function () {
            box.hidden = !box.hidden;
            toggle.setAttribute('aria-expanded', String(!box.hidden));
            if (!box.hidden) input.focus();
        });
        input.parentNode.insertBefore(toggle, box);
    }
    return { el: box, toggle: toggle };
}
