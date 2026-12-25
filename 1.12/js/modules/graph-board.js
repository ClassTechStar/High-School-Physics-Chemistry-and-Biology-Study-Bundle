// graph-board.js — 坐标图拖拽作图 + 函数曲线实时预览（v1.13 第四轮）
//
// 目标：把「坐标图题」的作答从纯文本升级为可拖的画板，但**不改判分契约**——
// 画板只负责把图形序列化成 parseGraphInput 认识的文本写回 #exam-subjective-input，
// 提交/判分路径一行不动（judge-graph 的 answer 结构、容差、类型顺序全部保持）。
//
// 槽位（与 answer 一一对应，顺序即序列化顺序）：
//   point    单击落点（吸附 0.5），拖动已有点微调；
//   line     两次单击定义一条直线（端点可拖），系数取整数 a,b,c；
//   function 每槽一个 "y =" 输入框，输入即用 math-expr 的安全求值器实时画曲线
//            （CSP 禁止 eval，所以不用 new Function；表达式非法时红字提示且不画）。

import { compile } from './math-expr.js';

export var SNAP = 0.5;
export var CURVE_SAMPLES = 320;
export var CURVE_COLORS = ['#7c3aed', '#0ea5e9', '#059669', '#db2777'];

/* ───────── 纯函数（Node 可单测） ───────── */

export function snapToGrid(v, step) {
    var s = Number(step) > 0 ? Number(step) : SNAP;
    return Math.round(Number(v) / s) * s;
}

export function pretty(n) {
    var x = Number(n);
    if (!isFinite(x)) return '0';
    var r = Math.round(x * 1e6) / 1e6;
    return String(r);
}

/** 两点定直线 → { a, b, c }（ax+by+c=0，整数/半整数系数，未归一化）。 */
export function lineFrom2Points(p1, p2) {
    if (!p1 || !p2) return null;
    var a = p2.y - p1.y;
    var b = p1.x - p2.x;
    var c = p2.x * p1.y - p1.x * p2.y;
    if (a === 0 && b === 0) return null;
    return { a: a, b: b, c: c };
}

/** 元素数组 → 文本（每行一个，顺序与 answer 一致）。 */
export function itemsToText(items) {
    return (items || []).map(function (it) {
        if (!it) return '';
        if (it.kind === 'point') return pretty(it.x) + ',' + pretty(it.y);
        if (it.kind === 'line') return pretty(it.a) + ',' + pretty(it.b) + ',' + pretty(it.c);
        if (it.kind === 'function') return 'y=' + (it.expr || '');
        return '';
    }).join('\n');
}

/** 最近的可拖手柄：返回 { index, distance } 或 null。 */
export function nearestItem(items, x, y, tol) {
    var t = Number(tol) > 0 ? Number(tol) : 0.4;
    var best = null;
    (items || []).forEach(function (it, i) {
        var d;
        if (it && it.kind === 'point') d = Math.hypot(it.x - x, it.y - y);
        else if (it && it.kind === 'line' && it.p1 && it.p2) d = Math.min(Math.hypot(it.p1.x - x, it.p1.y - y), Math.hypot(it.p2.x - x, it.p2.y - y));
        else return;
        if (d <= t && (!best || d < best.distance)) best = { index: i, distance: d };
    });
    return best;
}

/** 画板元素的最终表示（line 从端点转成 a,b,c）。 */
export function toAnswerItems(items) {
    return (items || []).map(function (it) {
        if (!it) return null;
        if (it.kind === 'line') {
            var l = lineFrom2Points(it.p1, it.p2);
            return l ? { kind: 'line', a: l.a, b: l.b, c: l.c } : null;
        }
        if (it.kind === 'point') return { kind: 'point', x: it.x, y: it.y };
        if (it.kind === 'function') return { kind: 'function', expr: it.expr };
        return null;
    }).filter(Boolean);
}

/* ───────── 画板 UI ───────── */

function palette(kind) {
    if (kind === 'line') return { stroke: '#1d4ed8', fill: '#1d4ed8' };
    return { stroke: '#dc2626', fill: '#dc2626' };
}

/**
 * 挂载画板。host：容器；template：题目 answer 数组（决定槽位与 kind）；input：隐藏的文本输入。
 * 返回 { redraw, getItems, setItems, destroy }。
 */
export function mount(host, template, input) {
    if (!host || !input) return null;
    var kinds = (template || []).map(function (t) { return t && t.kind; }).filter(Boolean);
    if (!kinds.length) {
        var emptyNote = document.createElement('p');
        emptyNote.className = 'graph-board-note';
        emptyNote.textContent = '本题缺少坐标图数据，可按提示文本作答。';
        host.appendChild(emptyNote);
        return null;
    }
    input.setAttribute('autocomplete', 'off');
    input.setAttribute('spellcheck', 'false');

    var slots = kinds.map(function (k) { return { kind: k, item: null }; });
    var canvas = document.createElement('canvas');
    canvas.width = 560;
    canvas.height = 360;
    canvas.className = 'graph-board-canvas';
    canvas.setAttribute('role', 'application');
    canvas.setAttribute('aria-label', '坐标图作图板：点与直线可拖，函数输入即时出曲线');
    host.appendChild(canvas);
    var ctx = canvas.getContext('2d');

    var view = { xmin: -6, xmax: 6, ymin: -6, ymax: 6 };
    var pending = null; // { slot: index, p: {x,y} } 直线的第一个端点
    var drag = null;    // { slot, which }

    function toScreenX(x) { return ((x - view.xmin) / (view.xmax - view.xmin)) * canvas.width; }
    function toScreenY(y) { return canvas.height - ((y - view.ymin) / (view.ymax - view.ymin)) * canvas.height; }
    function toWorldX(px) { return view.xmin + (px / canvas.width) * (view.xmax - view.xmin); }
    function toWorldY(py) { return view.ymin + ((canvas.height - py) / canvas.height) * (view.ymax - view.ymin); }

    function fit() {
        var xs = [], ys = [];
        slots.forEach(function (s) {
            var it = s.item;
            if (!it) return;
            if (it.kind === 'point') { xs.push(it.x); ys.push(it.y); }
            if (it.kind === 'line' && it.p1 && it.p2) { xs.push(it.p1.x, it.p2.x); ys.push(it.p1.y, it.p2.y); }
            if (it.kind === 'function' && it.compiled) {
                for (var i = 0; i <= 64; i++) {
                    var x = -6 + (i / 64) * 12;
                    var y = it.compiled(x);
                    if (isFinite(y) && Math.abs(y) <= 50) ys.push(y);
                }
            }
        });
        xs.push(-3, 3); ys.push(-3, 3);
        var minX = Math.min.apply(null, xs) - 2, maxX = Math.max.apply(null, xs) + 2;
        var minY = Math.min.apply(null, ys) - 2, maxY = Math.max.apply(null, ys) + 2;
        // 极端值（如 1/x 在 0 附近）会把视口拉爆：夹在 ±40 内，超出靠断线处理
        minY = Math.max(-40, minY); maxY = Math.min(40, maxY);
        if (maxY - minY < 4) { minY -= 1; maxY += 1; }
        view = { xmin: minX, xmax: maxX, ymin: minY, ymax: maxY };
    }

    function drawGrid() {
        var step = niceStep((view.xmax - view.xmin) / 10);
        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 1;
        for (var gx = Math.ceil(view.xmin / step) * step; gx <= view.xmax; gx += step) {
            var px = toScreenX(gx);
            ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, canvas.height); ctx.stroke();
        }
        for (var gy = Math.ceil(view.ymin / step) * step; gy <= view.ymax; gy += step) {
            var py = toScreenY(gy);
            ctx.beginPath(); ctx.moveTo(0, py); ctx.lineTo(canvas.width, py); ctx.stroke();
        }
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1.5;
        var ax = toScreenX(0), ay = toScreenY(0);
        ctx.beginPath(); ctx.moveTo(0, ay); ctx.lineTo(canvas.width, ay); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(ax, 0); ctx.lineTo(ax, canvas.height); ctx.stroke();
    }

    function drawLine(p1, p2, color) {
        var l = lineFrom2Points(p1, p2);
        if (!l) return;
        var pts = [];
        if (l.b !== 0) {
            pts.push({ x: view.xmin, y: -(l.a * view.xmin + l.c) / l.b });
            pts.push({ x: view.xmax, y: -(l.a * view.xmax + l.c) / l.b });
        }
        if (l.a !== 0) {
            pts.push({ x: -(l.b * view.ymin + l.c) / l.a, y: view.ymin });
            pts.push({ x: -(l.b * view.ymax + l.c) / l.a, y: view.ymax });
        }
        var inside = pts.filter(function (p) {
            return p.x >= view.xmin - 1e-9 && p.x <= view.xmax + 1e-9 && p.y >= view.ymin - 1e-9 && p.y <= view.ymax + 1e-9;
        });
        if (inside.length < 2) return;
        inside.sort(function (u, v) { return u.x - v.x || u.y - v.y; });
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(toScreenX(inside[0].x), toScreenY(inside[0].y));
        ctx.lineTo(toScreenX(inside[inside.length - 1].x), toScreenY(inside[inside.length - 1].y));
        ctx.stroke();
    }

    /** 函数曲线：320 点采样；非有限值或超大跳变处断线（渐近线不被画成竖线）。 */
    function drawCurve(fn, color) {
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        var started = false;
        var prevPy = null;
        for (var i = 0; i <= CURVE_SAMPLES; i++) {
            var x = view.xmin + (i / CURVE_SAMPLES) * (view.xmax - view.xmin);
            var y;
            try { y = fn(x); } catch (e) { y = NaN; }
            if (!isFinite(y) || Math.abs(y) > 1e6) { started = false; prevPy = null; continue; }
            var py = toScreenY(y);
            if (!started || (prevPy !== null && Math.abs(py - prevPy) > canvas.height * 0.8)) {
                ctx.moveTo(toScreenX(x), py);
                started = true;
            } else {
                ctx.lineTo(toScreenX(x), py);
            }
            prevPy = py;
        }
        ctx.stroke();
    }

    function draw() {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        drawGrid();

        var fnIndex = 0;
        slots.forEach(function (s) {
            var it = s.item;
            if (!it) return;
            if (it.kind === 'point') {
                var x = toScreenX(it.x), y = toScreenY(it.y);
                ctx.fillStyle = palette('point').fill;
                ctx.beginPath(); ctx.arc(x, y, 6, 0, Math.PI * 2); ctx.fill();
                ctx.fillStyle = '#0f172a';
                ctx.font = '12px system-ui, sans-serif';
                ctx.fillText('(' + pretty(it.x) + ', ' + pretty(it.y) + ')', x + 9, y - 9);
            } else if (it.kind === 'line' && it.p1 && it.p2) {
                drawLine(it.p1, it.p2, palette('line').stroke);
                [it.p1, it.p2].forEach(function (p) {
                    ctx.fillStyle = '#ffffff';
                    ctx.strokeStyle = palette('line').stroke;
                    ctx.lineWidth = 2;
                    ctx.beginPath(); ctx.arc(toScreenX(p.x), toScreenY(p.y), 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
                });
            } else if (it.kind === 'function' && it.compiled) {
                drawCurve(it.compiled, CURVE_COLORS[fnIndex % CURVE_COLORS.length]);
                fnIndex++;
            }
        });

        if (pending) {
            ctx.strokeStyle = '#f59e0b';
            ctx.setLineDash([4, 4]);
            ctx.beginPath();
            ctx.moveTo(toScreenX(pending.p.x) - 8, toScreenY(pending.p.y));
            ctx.lineTo(toScreenX(pending.p.x) + 8, toScreenY(pending.p.y));
            ctx.moveTo(toScreenX(pending.p.x), toScreenY(pending.p.y) - 8);
            ctx.lineTo(toScreenX(pending.p.x), toScreenY(pending.p.y) + 8);
            ctx.stroke();
            ctx.setLineDash([]);
        }

        ctx.fillStyle = '#64748b';
        ctx.font = '12px system-ui, sans-serif';
        var done = slots.filter(function (s) { return s.item; }).length;
        ctx.fillText('已完成 ' + done + '/' + slots.length + '　' + tipText(), 10, canvas.height - 10);
    }

    function tipText() {
        var hasLine = slots.some(function (s) { return s.kind === 'line'; });
        var hasPoint = slots.some(function (s) { return s.kind === 'point'; });
        if (pending) return '再点一次确定第二个端点（直线）';
        if (hasLine && hasPoint) return '单击落点；直线点两次，端点可拖；函数直接在下方输入';
        if (hasLine) return '单击两次确定一条直线，端点可拖动';
        if (hasPoint) return '单击落点，拖动调整（吸附 ' + SNAP + '）';
        return '在下方输入 y 的表达式，曲线会实时画出来';
    }

    function niceStep(rough) {
        var pow = Math.pow(10, Math.floor(Math.log(rough) / Math.LN10));
        var cands = [1, 2, 5, 10].map(function (k) { return k * pow; });
        for (var i = 0; i < cands.length; i++) if (cands[i] >= rough) return cands[i];
        return cands[cands.length - 1];
    }

    /** 函数槽位：每槽一行输入，输入即编译 → 成功画曲线，失败红字提示。 */
    function buildFunctionRows() {
        var fnSlots = [];
        slots.forEach(function (s, i) { if (s.kind === 'function') fnSlots.push(i); });
        if (!fnSlots.length) return null;
        var rows = document.createElement('div');
        rows.className = 'graph-board-fns';
        fnSlots.forEach(function (idx, n) {
            var row = document.createElement('div');
            row.className = 'graph-board-fn';
            var tag = document.createElement('span');
            tag.className = 'graph-board-fn-tag';
            tag.textContent = 'y =';
            var inp = document.createElement('input');
            inp.type = 'text';
            inp.className = 'graph-board-fn-input';
            inp.setAttribute('autocomplete', 'off');
            inp.setAttribute('spellcheck', 'false');
            inp.setAttribute('inputmode', 'text');
            inp.setAttribute('aria-label', '第 ' + (n + 1) + ' 个函数，形如 x^2-2x+1');
            inp.placeholder = '如 x^2-2x+1、sin(x)、sqrt(x)';
            var hint = document.createElement('span');
            hint.className = 'graph-board-fn-err';
            hint.setAttribute('role', 'status');
            row.appendChild(tag);
            row.appendChild(inp);
            row.appendChild(hint);
            rows.appendChild(row);

            inp.addEventListener('input', function () {
                var text = inp.value.trim();
                if (!text) {
                    slots[idx].item = null;
                    hint.textContent = '';
                    inp.classList.remove('is-bad');
                } else {
                    var c = compile(text);
                    if (!c.ok) {
                        slots[idx].item = null;
                        hint.textContent = c.error;
                        inp.classList.add('is-bad');
                    } else {
                        slots[idx].item = { kind: 'function', expr: text, compiled: c.fn };
                        hint.textContent = '';
                        inp.classList.remove('is-bad');
                    }
                }
                fit();
                sync();
            });

            // 移动端符号键盘（懒加载；失败不影响输入）
            import('./math-keyboard.js')
                .then(function (m) { if (m && typeof m.mount === 'function') m.mount(inp, 'coordinate_graph'); })
                .catch(function () { /* 极旧浏览器：纯文本输入 */ });
        });
        return rows;
    }

    /** 串行化：按槽位顺序输出，未填的槽位跳过（数量不足由判分给出提示）。 */
    function serialize() {
        return slots.map(function (s) {
            if (!s.item) return '';
            if (s.item.kind === 'function') return 'y=' + s.item.expr;
            return itemsToText([toAnswerItems([s.item])[0]]);
        }).filter(Boolean).join('\n');
    }

    function sync() {
        input.value = serialize();
        input.dispatchEvent(new Event('input', { bubbles: true }));
        draw();
    }

    function localPoint(e) {
        var r = canvas.getBoundingClientRect();
        var px = (e.clientX - r.left) * (canvas.width / r.width);
        var py = (e.clientY - r.top) * (canvas.height / r.height);
        return { x: snapToGrid(toWorldX(px)), y: snapToGrid(toWorldY(py)) };
    }

    function findHandle(x, y, tol) {
        var best = null;
        slots.forEach(function (s, idx) {
            var it = s.item;
            if (!it) return;
            if (it.kind === 'point') {
                var d = Math.hypot(it.x - x, it.y - y);
                if (d <= tol && (!best || d < best.distance)) best = { slot: idx, which: 'point', distance: d };
            } else if (it.kind === 'line' && it.p1 && it.p2) {
                var d1 = Math.hypot(it.p1.x - x, it.p1.y - y);
                var d2 = Math.hypot(it.p2.x - x, it.p2.y - y);
                var dd = Math.min(d1, d2);
                if (dd <= tol && (!best || dd < best.distance)) best = { slot: idx, which: d1 <= d2 ? 'p1' : 'p2', distance: dd };
            }
        });
        return best;
    }

    function firstEmpty(kind) {
        for (var i = 0; i < slots.length; i++) if (slots[i].kind === kind && !slots[i].item) return i;
        return -1;
    }

    canvas.addEventListener('pointerdown', function (e) {
        var p = localPoint(e);
        var hit = findHandle(p.x, p.y, 0.45);
        if (hit) { drag = hit; return; }
        if (pending) {
            var slotIdx = pending.slot;
            slots[slotIdx].item = { kind: 'line', p1: pending.p, p2: p };
            pending = null;
            fit();
            sync();
            return;
        }
        var pointSlot = firstEmpty('point');
        if (pointSlot >= 0) {
            slots[pointSlot].item = { kind: 'point', x: p.x, y: p.y };
            fit();
            sync();
            return;
        }
        var lineSlot = firstEmpty('line');
        if (lineSlot >= 0) {
            pending = { slot: lineSlot, p: p };
            draw();
        }
    });

    canvas.addEventListener('pointermove', function (e) {
        if (!drag) return;
        var p = localPoint(e);
        var it = slots[drag.slot].item;
        if (!it) { drag = null; return; }
        if (it.kind === 'point') { it.x = p.x; it.y = p.y; }
        else if (it.kind === 'line') {
            if (drag.which === 'p1') it.p1 = p; else it.p2 = p;
        }
        sync();
    });

    function endDrag() { drag = null; }
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
    canvas.addEventListener('pointerleave', function () { if (drag) drag = null; });

    var rows = buildFunctionRows();
    if (rows) host.appendChild(rows);

    var reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'graph-board-reset';
    reset.textContent = '清空画板';
    reset.addEventListener('click', function () {
        slots.forEach(function (s) { s.item = null; });
        pending = null;
        drag = null;
        if (rows) {
            rows.querySelectorAll('.graph-board-fn-input').forEach(function (i) { i.value = ''; i.classList.remove('is-bad'); });
            rows.querySelectorAll('.graph-board-fn-err').forEach(function (h) { h.textContent = ''; });
        }
        fit();
        sync();
    });
    host.appendChild(reset);

    fit();
    draw();
    input.value = input.value || '';

    return {
        redraw: draw,
        getItems: function () { return toAnswerItems(slots.map(function (s) { return s.item; }).filter(Boolean)); },
        // 供测试/回填：接受 point/line(p1,p2)/function(expr)，按槽位顺序落位
        setItems: function (list) {
            slots.forEach(function (s) { s.item = null; });
            (list || []).forEach(function (it, i) {
                if (!it || !slots[i] || slots[i].kind !== it.kind) return;
                if (it.kind === 'point') slots[i].item = { kind: 'point', x: Number(it.x), y: Number(it.y) };
                if (it.kind === 'line' && it.p1 && it.p2) slots[i].item = { kind: 'line', p1: { x: Number(it.p1.x), y: Number(it.p1.y) }, p2: { x: Number(it.p2.x), y: Number(it.p2.y) } };
                if (it.kind === 'function' && it.expr) {
                    var c = compile(it.expr);
                    if (c.ok) slots[i].item = { kind: 'function', expr: it.expr, compiled: c.fn };
                }
            });
            fit();
            sync();
            return true;
        },
        destroy: function () { host.textContent = ''; }
    };
}
