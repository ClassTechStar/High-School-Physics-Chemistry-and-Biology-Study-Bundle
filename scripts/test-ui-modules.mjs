#!/usr/bin/env node
/**
 * test-ui-modules.mjs — 第四轮新增 UI 模块的纯函数单测
 *
 * 覆盖：
 *   math-keyboard  —— 插入/选区替换/退格/清空/键位集合
 *   graph-board    —— 吸附、两点定线、序列化与 parseGraphInput 往返、拖拽命中
 *   pdb            —— ID 校验、RCSB URL、原子计数、成功/404/超限/超时/坏 ID
 *   physics-anim   —— 12 模型帧生成、碰撞时间线连续性与粘连
 *
 * 说明：这些模块的 DOM 部分（mount/pointer 事件）不在此测；用 e2e/lab.spec.js 与
 * e2e/answer-tools.spec.js 覆盖真实渲染。
 */
import { insertText, backspace, applyKey, KEY_SETS } from '../1.12/js/modules/math-keyboard.js';
import { snapToGrid, lineFrom2Points, itemsToText, nearestItem, toAnswerItems, pretty } from '../1.12/js/modules/graph-board.js';
import { validatePdbId, pdbUrl, countAtoms, fetchPdb } from '../1.12/js/modules/pdb.js';
import { makeFrames, collisionTimeline } from '../1.12/js/modules/physics-anim.js';
import { MODELS } from '../1.12/js/modules/physics-models.js';
import { parseGraphInput } from '../1.12/js/modules/judge-graph.js';
import { parseExpr, evaluate, compile } from '../1.12/js/modules/math-expr.js';

let pass = 0;
const failures = [];

function check(name, fn) {
    try {
        const r = fn();
        if (r === false) throw new Error('返回 false');
        pass++;
    } catch (e) {
        failures.push(name + ' :: ' + (e && e.message ? e.message : String(e)));
    }
}

function eq(actual, expected, label) {
    const a = JSON.stringify(actual);
    const b = JSON.stringify(expected);
    if (a !== b) throw new Error((label || '') + ' 期望 ' + b + ' 实际 ' + a);
}

function approx(actual, expected, tol, label) {
    if (!(Math.abs(actual - expected) <= tol)) {
        throw new Error((label || '') + ' 期望 ' + expected + '±' + tol + ' 实际 ' + actual);
    }
}

/* ───────── math-keyboard ───────── */

check('kb: 光标处插入', () => {
    eq(insertText('x^2', 1, 1, '+1'), { value: 'x+1^2', caret: 3 });
});

check('kb: 选区替换', () => {
    eq(insertText('x^2', 1, 3, '+1'), { value: 'x+1', caret: 3 });
});

check('kb: 退格删单字符', () => {
    eq(backspace('abc', 3, 3), { value: 'ab', caret: 2 });
});

check('kb: 退格删选区', () => {
    eq(backspace('abcdef', 1, 4), { value: 'aef', caret: 1 });
});

check('kb: 行首退格无变化', () => {
    eq(backspace('abc', 0, 0), { value: 'abc', caret: 0 });
});

check('kb: 清空', () => {
    eq(applyKey('anything', 2, 2, '\u6E05\u9664'), { value: '', caret: 0 });
});

check('kb: 越界光标被夹紧', () => {
    eq(insertText('ab', 99, 99, 'c'), { value: 'abc', caret: 3 });
});

check('kb: 四套键位都存在且覆盖必要符号', () => {
    const need = {
        numeric: ['0', '9', '.', '-', 'e'],
        expression: ['x', '^', '\u221A', '\u03C0', 'sin(', '\u2264', '\u2265'],
        number_line: ['x', '<', '\u2264', '\u2265', '\u6216', '[', ']'],
        coordinate_graph: ['(', ')', ',', 'y=']
    };
    for (const [kind, keys] of Object.entries(need)) {
        const set = KEY_SETS[kind];
        if (!Array.isArray(set) || !set.length) throw new Error(kind + ' 键位缺失');
        for (const k of keys) if (set.indexOf(k) < 0) throw new Error(kind + ' 缺键 ' + k);
        eq(new Set(set).size, set.length, kind + ' 键位重复');
    }
});

/* ───────── graph-board ───────── */

check('graph: 吸附 0.5', () => {
    eq(snapToGrid(0.74, 0.5), 0.5);
    eq(snapToGrid(-0.74, 0.5), -0.5);
    eq(snapToGrid(2.5, 0.5), 2.5);
});

check('graph: 两点定线过两点', () => {
    const l = lineFrom2Points({ x: 0, y: 1 }, { x: 2, y: 3 });
    eq(l.a * 0 + l.b * 1 + l.c, 0);
    eq(l.a * 2 + l.b * 3 + l.c, 0);
});

check('graph: 竖直线 b=0', () => {
    const l = lineFrom2Points({ x: 1, y: -1 }, { x: 1, y: 4 });
    eq(l.b, 0);
    eq(l.a, 5);
    eq(l.c, -5);
});

check('graph: 同点定线返回 null', () => {
    eq(lineFrom2Points({ x: 1, y: 1 }, { x: 1, y: 1 }), null);
});

check('graph: 序列化往返（点/线/函数）', () => {
    const items = [
        { kind: 'point', x: 2, y: -1 },
        { kind: 'line', p1: { x: 0, y: 0 }, p2: { x: 2, y: 2 } },
        { kind: 'function', expr: 'x^2' }
    ];
    const text = itemsToText(toAnswerItems(items));
    const parsed = parseGraphInput(text, [{ kind: 'point' }, { kind: 'line' }, { kind: 'function' }]);
    if (parsed.error) throw new Error(parsed.error);
    eq(parsed.items.length, 3);
    eq(parsed.items[0], { kind: 'point', x: 2, y: -1 });
    eq(parsed.items[1], { kind: 'line', a: 2, b: -2, c: 0 });
    eq(parsed.items[2], { kind: 'function', expr: 'x^2' });
});

check('graph: 拖拽命中取最近', () => {
    const hit = nearestItem([{ kind: 'point', x: 0, y: 0 }, { kind: 'point', x: 2, y: 2 }], 1.9, 2.1, 0.45);
    eq(hit && hit.index, 1);
    eq(nearestItem([{ kind: 'point', x: 0, y: 0 }], 5, 5, 0.45), null);
});

check('graph: pretty 去掉浮点噪声', () => {
    eq(pretty(0.30000000000000004), '0.3');
    eq(pretty(-2), '-2');
});

check('graph: 函数槽位序列化为 y= 形式', () => {
    const text = itemsToText(toAnswerItems([{ kind: 'function', expr: 'x^2-1' }]));
    eq(text, 'y=x^2-1');
    const parsed = parseGraphInput(text, [{ kind: 'function' }]);
    if (parsed.error) throw new Error(parsed.error);
    eq(parsed.items[0], { kind: 'function', expr: 'x^2-1' });
});

/* ───────── math-expr（曲线预览的安全求值器） ───────── */

function val(text, x) {
    const c = compile(text);
    if (!c.ok) throw new Error(text + ' 解析失败：' + c.error);
    return c.fn(x);
}

check('expr: 四则优先级', () => {
    eq(val('1+2*3', 0), 7);
    eq(val('(1+2)*3', 0), 9);
    eq(val('8/4/2', 0), 1);
});

check('expr: 乘方右结合', () => {
    eq(val('2^3^2', 0), 512);
    eq(val('-2^2', 0), -4);
    eq(val('2^-1', 0), 0.5);
});

check('expr: 隐式乘法', () => {
    eq(val('2x', 3), 6);
    eq(val('2(x+1)', 3), 8);
    eq(val('x(x+1)', 2), 6);
    eq(val('3sin(0)', 0), 0);
});

check('expr: 函数与常量', () => {
    approx(val('sin(pi/2)', 0), 1, 1e-12);
    approx(val('cos(0)', 0), 1, 1e-12);
    approx(val('sqrt(9)', 0), 3, 1e-12);
    eq(val('abs(-3)', 0), 3);
    approx(val('ln(e)', 0), 1, 1e-12);
    approx(val('log(100)', 0), 2, 1e-12);
    approx(val('exp(0)', 0), 1, 1e-12);
});

check('expr: 除零得 Infinity 而不是抛错', () => {
    eq(val('1/x', 0), Infinity);
});

check('expr: 非法输入给出可读错误', () => {
    const cases = ['', 'sin(', 'x+', 'foo(1)', 'x@1', '(x+1', 'x)', '1..2'];
    for (const t of cases) {
        const r = parseExpr(t);
        if (r.ok) throw new Error('应报错却通过：' + JSON.stringify(t));
        if (!r.error || typeof r.error !== 'string') throw new Error('缺少错误文案：' + JSON.stringify(t));
    }
});

check('expr: 不支持属性访问/赋值等越界语法', () => {
    for (const t of ['x.y', 'window.alert(1)', 'x=1', 'this', 'constructor', 'globalThis']) {
        if (parseExpr(t).ok) throw new Error('越界语法被接受：' + t);
    }
});

check('expr: 字符串与注释不执行', () => {
    for (const t of ['"x"', "x'", 'x /* 1 */', 'x // 1']) {
        if (parseExpr(t).ok) throw new Error('应拒绝：' + t);
    }
});

/* ───────── pdb ───────── */

check('pdb: ID 校验', () => {
    eq(validatePdbId('1crn'), { ok: true, id: '1CRN' });
    eq(validatePdbId('abc').ok, false);
    eq(validatePdbId('ABCD').ok, false);
    eq(validatePdbId('1CR').ok, false);
});

check('pdb: URL', () => {
    eq(pdbUrl('1crn'), 'https://files.rcsb.org/download/1CRN.pdb');
});

check('pdb: 原子计数', () => {
    const text = 'HEADER\nATOM      1  N   ALA A   1\nHETATM    2  O   HOH A 101\nEND\n';
    eq(countAtoms(text), 2);
});

check('pdb: fetch 成功', async () => {
    const fake = async () => ({ ok: true, text: async () => 'ATOM      1  N   ALA A   1\nEND' });
    const r = await fetchPdb('1crn', { fetch: fake });
    eq(r.id, '1CRN');
    eq(r.atoms, 1);
    if (!(r.bytes > 0)) throw new Error('bytes 未统计');
});

check('pdb: 404 给出可读原因', async () => {
    const fake = async () => ({ ok: false, text: async () => '' });
    try {
        await fetchPdb('9ZZZ', { fetch: fake });
    } catch (e) {
        if (!/未找到/.test(e.message)) throw new Error('文案不符：' + e.message);
        return;
    }
    throw new Error('未抛错');
});

check('pdb: 超限拒绝', async () => {
    const fake = async () => ({ ok: true, text: async () => 'ATOM  ' + 'x'.repeat(500) });
    try {
        await fetchPdb('1crn', { fetch: fake, maxBytes: 100 });
    } catch (e) {
        if (!/过大/.test(e.message)) throw new Error('文案不符：' + e.message);
        return;
    }
    throw new Error('未抛错');
});

check('pdb: 超时映射为可读错误', async () => {
    const fake = (url, opts) => new Promise((res, rej) => {
        if (opts && opts.signal) opts.signal.addEventListener('abort', () => {
            const e = new Error('aborted'); e.name = 'AbortError'; rej(e);
        });
    });
    try {
        await fetchPdb('1crn', { fetch: fake, timeoutMs: 15 });
    } catch (e) {
        if (!/超时/.test(e.message)) throw new Error('文案不符：' + e.message);
        return;
    }
    throw new Error('未抛错');
});

check('pdb: 坏 ID 不发请求', async () => {
    let called = false;
    const fake = async () => { called = true; return { ok: true, text: async () => '' }; };
    try { await fetchPdb('12', { fetch: fake }); } catch (e) { /* expected */ }
    eq(called, false);
});

/* ───────── physics-anim ───────── */

check('anim: 12 个模型都能生成帧', () => {
    eq(MODELS.length, 12);
    for (const m of MODELS) {
        const pack = makeFrames(m.id, {}, { duration: 1, dt: 1 / 60 });
        if (!pack) throw new Error(m.id + ' 无帧');
        eq(pack.frames.length, 61, m.id + ' 帧数');
        for (const f of pack.frames) {
            if (!Number.isFinite(f.t)) throw new Error(m.id + ' t 非数');
            if (!f.s || typeof f.s !== 'object') throw new Error(m.id + ' 缺状态');
        }
    }
});

check('anim: 自由落体高度单调下降', () => {
    const pack = makeFrames('free-fall', { h0: 20, v0: 0 }, { duration: 1 });
    const ys = pack.frames.map((f) => f.s.y);
    for (let i = 1; i < ys.length; i++) if (!(ys[i] < ys[i - 1])) throw new Error('第 ' + i + ' 帧未下降');
});

check('anim: 抛体水平位置单调增', () => {
    const pack = makeFrames('projectile', { v0: 20, angle: 30 }, { duration: 1 });
    const xs = pack.frames.map((f) => f.s.x);
    for (let i = 1; i < xs.length; i++) if (!(xs[i] > xs[i - 1])) throw new Error('第 ' + i + ' 帧未前进');
});

check('anim: 弹簧振子不越界', () => {
    const A = 0.2;
    const pack = makeFrames('spring-shm', { k: 20, m: 0.5, A: A }, { duration: 2 });
    for (const f of pack.frames) if (Math.abs(f.s.x) > A + 1e-3) throw new Error('越界 ' + f.s.x);
});

check('anim: 碰撞时间线在 tHit 连续', () => {
    const tl = collisionTimeline({ m1: 2, v1: 3, m2: 1, v2: 0 }, 'elastic');
    approx(tl.tHit, 0.4, 1e-9);
    const before = tl.pos(tl.tHit - 1e-7);
    const after = tl.pos(tl.tHit + 1e-7);
    approx(before.x1, after.x1, 1e-5, 'x1 连续');
});

check('anim: 完全非弹性碰撞后粘连', () => {
    const tl = collisionTimeline({ m1: 2, v1: 4, m2: 2 }, 'inelastic');
    const q = tl.pos(tl.tHit + 1);
    eq(q.stuck, true);
    approx(q.x1, q.x2, 1e-9);
});

check('anim: 弹性碰撞末速度与解析解一致', () => {
    const tl = collisionTimeline({ m1: 2, v1: 3, m2: 1, v2: 0 }, 'elastic');
    approx(tl.u1, 1, 1e-9);
    approx(tl.u2, 4, 1e-9);
});

/* ───────── 汇总（支持 async 用例：先收集 Promise） ───────── */

Promise.resolve().then(async () => {
    // 上面把 async 用例也交给了 check()：它们返回 Promise，需单独等待其结果
    // —— 这里重跑一遍 async 用例以确保断言真正执行。
    const asyncChecks = [
        ['pdb: fetch 成功', async () => {
            const fake = async () => ({ ok: true, text: async () => 'ATOM      1  N   ALA A   1\nEND' });
            const r = await fetchPdb('1crn', { fetch: fake });
            eq(r.id, '1CRN'); eq(r.atoms, 1);
        }],
        ['pdb: 404 给出可读原因', async () => {
            const fake = async () => ({ ok: false, text: async () => '' });
            try { await fetchPdb('9ZZZ', { fetch: fake }); } catch (e) { if (!/未找到/.test(e.message)) throw e; return; }
            throw new Error('未抛错');
        }],
        ['pdb: 超限拒绝', async () => {
            const fake = async () => ({ ok: true, text: async () => 'ATOM  ' + 'x'.repeat(500) });
            try { await fetchPdb('1crn', { fetch: fake, maxBytes: 100 }); } catch (e) { if (!/过大/.test(e.message)) throw e; return; }
            throw new Error('未抛错');
        }],
        ['pdb: 超时映射为可读错误', async () => {
            const fake = (url, opts) => new Promise((res, rej) => {
                if (opts && opts.signal) opts.signal.addEventListener('abort', () => {
                    const e = new Error('aborted'); e.name = 'AbortError'; rej(e);
                });
            });
            try { await fetchPdb('1crn', { fetch: fake, timeoutMs: 15 }); } catch (e) { if (!/超时/.test(e.message)) throw e; return; }
            throw new Error('未抛错');
        }],
        ['pdb: 坏 ID 不发请求', async () => {
            let called = false;
            const fake = async () => { called = true; return { ok: true, text: async () => '' }; };
            try { await fetchPdb('12', { fetch: fake }); } catch (e) { /* expected */ }
            eq(called, false);
        }]
    ];
    for (const [name, fn] of asyncChecks) {
        try { await fn(); pass++; } catch (e) { failures.push(name + ' :: ' + (e && e.message ? e.message : String(e))); }
    }

    console.log('UI 模块单测：' + pass + ' passed / ' + (pass + failures.length - failures.length) + '');
    if (failures.length) {
        for (const f of failures) console.error('  ✗ ' + f);
        console.error('失败 ' + failures.length + ' 项');
        process.exit(1);
    }
    console.log('全部通过：' + pass + ' 项');
});
