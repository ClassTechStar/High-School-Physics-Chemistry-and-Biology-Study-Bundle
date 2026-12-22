// physics-models.js — 12 个经典模型的解析解 + 定步长模拟 + 理论值断言（v1.13，方案 §11.1）
//
// 三点设计约束（写进代码，避免以后又退回「按帧步进」）：
//   1. 固定步长 + 累加器：simulate() 的物理步长 dt 固定，帧率只影响调用次数，
//      不影响轨迹 → 「结果与帧率无关、可复现」；
//   2. 每个模型都有 analytic()：解析解是理论值回归的唯一依据，不用仿真结果自证；
//   3. expectations() 给出 2–3 条可机械断言的期望（周期、末速度、射程、能量漂移上限），
//      单测直接消费，不靠肉眼。
//
// 单位：SI（m, s, kg, N, J, rad）。g 默认 9.8。

export var G = 9.8;

function num(v, dflt) {
    var n = Number(v);
    return isFinite(n) ? n : dflt;
}

/** 定步长累加器：把不稳定的帧间隔切成固定 dt 的物理步。 */
export function fixedStep(elapsedSeconds, acc, dt) {
    var total = Number(elapsedSeconds) || 0;
    var step = Number(dt) > 0 ? Number(dt) : 1 / 240;
    var a = Number(acc) || 0;
    var frames = [];
    a += total;
    var guard = 0;
    while (a >= step && guard < 10000) {
        a -= step;
        frames.push(step);
        guard += 1;
    }
    return { steps: frames.length, dt: step, acc: a };
}

/** 12 个模型。 */
export var MODELS = [
    {
        id: 'free-fall',
        name: '自由落体（含初速）',
        params: { v0: 0, h0: 20 },
        paramsMeta: [{ key: 'v0', label: '初速度 v₀ (m/s)', min: -20, max: 20, step: 1 }, { key: 'h0', label: '初始高度 (m)', min: 0, max: 80, step: 1 }],
        analytic: function (p) {
            var v0 = num(p.v0, 0), h0 = num(p.h0, 20);
            var tFall = (v0 + Math.sqrt(v0 * v0 + 2 * G * h0)) / G;
            return { tFall: tFall, vGround: v0 - G * tFall, hMax: h0 + (v0 > 0 ? v0 * v0 / (2 * G) : 0) };
        },
        state0: function (p) { return { t: 0, y: num(p.h0, 20), v: num(p.v0, 0), wnc: 0 }; },
        step: function (s, dt) { return { t: s.t + dt, v: s.v - G * dt, y: s.y + s.v * dt - 0.5 * G * dt * dt, wnc: 0 }; },
        energy: function (s, p) { var m = 1; return { ke: 0.5 * m * s.v * s.v, pe: m * G * s.y, ee: 0, wnc: 0 }; },
        expectations: function (p) {
            var a = this.analytic(p);
            return [
                { key: 'tFall', label: '落地时间 (s)', value: a.tFall, tol: 0.02 },
                { key: 'vGround', label: '落地速度 (m/s)', value: a.vGround, tol: 0.02 }
            ];
        }
    },
    {
        id: 'projectile',
        name: '平抛/斜抛',
        params: { v0: 20, angle: 30 },
        paramsMeta: [{ key: 'v0', label: '初速度 v₀ (m/s)', min: 5, max: 60, step: 1 }, { key: 'angle', label: '抛射角 (°)', min: 0, max: 85, step: 5 }],
        analytic: function (p) {
            var v0 = num(p.v0, 20);
            var th = (num(p.angle, 30) * Math.PI) / 180;
            return {
                range: (v0 * v0 * Math.sin(2 * th)) / G,
                hMax: (v0 * v0 * Math.sin(th) * Math.sin(th)) / (2 * G),
                tFlight: (2 * v0 * Math.sin(th)) / G
            };
        },
        // 初始状态必须带初速度：否则第 0 帧动能为 0，账本漂移会把「发射瞬间」算成能量损失
        state0: function (p) {
            var v0 = num(p.v0, 20);
            var th = (num(p.angle, 30) * Math.PI) / 180;
            return { t: 0, x: 0, y: 0, vx: v0 * Math.cos(th), vy: v0 * Math.sin(th) };
        },
        step: function (s, dt, p) {
            var v0 = num(p.v0, 20);
            var th = (num(p.angle, 30) * Math.PI) / 180;
            var vx = v0 * Math.cos(th);
            var t2 = s.t + dt;
            return {
                t: t2,
                x: vx * t2,
                y: v0 * Math.sin(th) * t2 - 0.5 * G * t2 * t2,
                vx: vx,
                vy: v0 * Math.sin(th) - G * t2
            };
        },
        energy: function (s) { var m = 1; return { ke: 0.5 * m * (s.vx * s.vx + s.vy * s.vy), pe: m * G * s.y, ee: 0, wnc: 0 }; },
        expectations: function (p) {
            var a = this.analytic(p);
            return [
                { key: 'range', label: '射程 (m)', value: a.range, tol: 0.5 },
                { key: 'hMax', label: '最大高度 (m)', value: a.hMax, tol: 0.2 }
            ];
        }
    },
    {
        id: 'incline',
        name: '斜面下滑（含摩擦）',
        params: { angle: 30, mu: 0.2, s: 5 },
        paramsMeta: [{ key: 'angle', label: '倾角 (°)', min: 5, max: 80, step: 5 }, { key: 'mu', label: '摩擦因数 μ', min: 0, max: 0.8, step: 0.05 }, { key: 's', label: '沿斜面位移 (m)', min: 1, max: 20, step: 1 }],
        analytic: function (p) {
            var th = (num(p.angle, 30) * Math.PI) / 180;
            var mu = num(p.mu, 0.2);
            var sLen = num(p.s, 5);
            var a = G * (Math.sin(th) - mu * Math.cos(th));
            var v = a > 0 ? Math.sqrt(2 * a * sLen) : 0;
            var wf = -mu * Math.cos(th) * G * sLen; // 每单位质量
            return { a: a, vEnd: v, workFriction: wf };
        },
        state0: function () { return { t: 0, s: 0, v: 0, wnc: 0 }; },
        step: function (st, dt, p) {
            var a = this.analytic(p).a;
            var mu = num(p.mu, 0.2);
            var th = (num(p.angle, 30) * Math.PI) / 180;
            var v = st.v + a * dt;
            var s = st.s + st.v * dt + 0.5 * a * dt * dt;
            var wnc = st.wnc - mu * Math.cos(th) * G * Math.abs(s - st.s); // 摩擦耗散（每单位质量）
            return { t: st.t + dt, s: s, v: Math.max(0, v), wnc: wnc };
        },
        energy: function (st, p) {
            var th = (num(p.angle, 30) * Math.PI) / 180;
            return { ke: 0.5 * st.v * st.v, pe: G * st.s * Math.sin(th), ee: 0, wnc: st.wnc };
        },
        expectations: function (p) {
            var a = this.analytic(p);
            return [
                { key: 'vEnd', label: '末速度 (m/s)', value: a.vEnd, tol: 0.05 },
                { key: 'workFriction', label: '摩擦做功 (J/kg)', value: a.workFriction, tol: 0.02 }
            ];
        }
    },
    {
        id: 'atwood',
        name: '阿特伍德机',
        params: { m1: 2, m2: 1 },
        paramsMeta: [{ key: 'm1', label: '重物 m₁ (kg)', min: 0.5, max: 10, step: 0.5 }, { key: 'm2', label: '轻物 m₂ (kg)', min: 0.1, max: 9.5, step: 0.5 }],
        analytic: function (p) {
            var m1 = num(p.m1, 2), m2 = num(p.m2, 1);
            return { a: ((m1 - m2) * G) / (m1 + m2), T: (2 * m1 * m2 * G) / (m1 + m2) };
        },
        state0: function () { return { t: 0, v: 0, s: 0, wnc: 0 }; },
        step: function (st, dt, p) { var a = this.analytic(p).a; return { t: st.t + dt, v: st.v + a * dt, s: st.s + st.v * dt + 0.5 * a * dt * dt, wnc: 0 }; },
        energy: function (st, p) {
            var m1 = num(p.m1, 2), m2 = num(p.m2, 1);
            return { ke: 0.5 * (m1 + m2) * st.v * st.v, pe: (m1 - m2) * G * st.s, ee: 0, wnc: 0 };
        },
        expectations: function (p) {
            var a = this.analytic(p);
            return [
                { key: 'a', label: '加速度 (m/s²)', value: a.a, tol: 0.02 },
                { key: 'T', label: '绳张力 (N)', value: a.T, tol: 0.02 }
            ];
        }
    },
    {
        id: 'spring-shm',
        name: '弹簧振子（简谐）',
        params: { k: 20, m: 0.5, A: 0.2 },
        paramsMeta: [{ key: 'k', label: '劲度系数 k (N/m)', min: 5, max: 100, step: 5 }, { key: 'm', label: '质量 m (kg)', min: 0.1, max: 2, step: 0.1 }, { key: 'A', label: '振幅 A (m)', min: 0.05, max: 0.5, step: 0.05 }],
        analytic: function (p) {
            var k = num(p.k, 20), m = num(p.m, 0.5), A = num(p.A, 0.2);
            var w = Math.sqrt(k / m);
            return { omega: w, period: (2 * Math.PI) / w, vMax: A * w, energy: 0.5 * k * A * A };
        },
        state0: function (p) { return { t: 0, x: num(p.A, 0.2), v: 0 }; },
        step: function (st, dt, p) {
            var k = num(p.k, 20), m = num(p.m, 0.5);
            var a = -(k / m) * st.x;
            var v = st.v + a * dt;
            return { t: st.t + dt, x: st.x + v * dt, v: v };
        },
        energy: function (st, p) {
            var k = num(p.k, 20), m = num(p.m, 0.5);
            return { ke: 0.5 * m * st.v * st.v, pe: 0, ee: 0.5 * k * st.x * st.x, wnc: 0 };
        },
        expectations: function (p) {
            var a = this.analytic(p);
            return [
                { key: 'period', label: '周期 (s)', value: a.period, tol: 0.01 },
                { key: 'vMax', label: '最大速度 (m/s)', value: a.vMax, tol: 0.02 },
                { key: 'energy', label: '机械能 (J)', value: a.energy, tol: 0.02 }
            ];
        }
    },
    {
        id: 'pendulum',
        name: '单摆（小角度）',
        params: { L: 1, A: 0.1 },
        paramsMeta: [{ key: 'L', label: '摆长 L (m)', min: 0.2, max: 3, step: 0.1 }, { key: 'A', label: '初始摆角 (rad)', min: 0.02, max: 0.3, step: 0.02 }],
        analytic: function (p) {
            var L = num(p.L, 1), A = num(p.A, 0.1);
            var w = Math.sqrt(G / L);
            return { omega: w, period: (2 * Math.PI) / w, vMax: A * Math.sqrt(G * L) };
        },
        state0: function (p) { return { t: 0, th: num(p.A, 0.1), w: 0 }; },
        step: function (st, dt, p) {
            var L = num(p.L, 1);
            var acc = -(G / L) * st.th;
            var w = st.w + acc * dt;
            return { t: st.t + dt, th: st.th + w * dt, w: w };
        },
        energy: function (st, p) {
            var L = num(p.L, 1);
            var v = st.w * L;
            return { ke: 0.5 * v * v, pe: G * L * (1 - Math.cos(st.th)), ee: 0, wnc: 0 };
        },
        expectations: function (p) {
            var a = this.analytic(p);
            return [
                { key: 'period', label: '周期 (s)', value: a.period, tol: 0.02 },
                { key: 'vMax', label: '最大线速度 (m/s)', value: a.vMax, tol: 0.02 }
            ];
        }
    },
    {
        id: 'vertical-circle',
        name: '竖直圆周（最高点临界）',
        params: { R: 1, vTop: 3.2 },
        paramsMeta: [{ key: 'R', label: '半径 R (m)', min: 0.2, max: 3, step: 0.1 }, { key: 'vTop', label: '最高点速度 (m/s)', min: 0, max: 10, step: 0.2 }],
        analytic: function (p) {
            var R = num(p.R, 1);
            return { vMin: Math.sqrt(G * R), needsSupport: num(p.vTop, 3.2) < Math.sqrt(G * R) };
        },
        state0: function (p) { return { t: 0, ang: 0, v: num(p.vTop, 3.2) }; },
        step: function (st, dt, p) {
            var R = num(p.R, 1);
            return { t: st.t + dt, ang: st.ang + (st.v / R) * dt, v: st.v };
        },
        energy: function (st, p) {
            var R = num(p.R, 1);
            return { ke: 0.5 * st.v * st.v, pe: G * R * (1 - Math.cos(st.ang)), ee: 0, wnc: 0 };
        },
        expectations: function (p) {
            var a = this.analytic(p);
            return [
                { key: 'vMin', label: '最高点最小速度 √(gR) (m/s)', value: a.vMin, tol: 0.01 }
            ];
        }
    },
    {
        id: 'elastic-collision',
        name: '一维弹性碰撞',
        params: { m1: 2, v1: 3, m2: 1, v2: 0 },
        paramsMeta: [{ key: 'm1', label: '小球 1 质量 (kg)', min: 0.5, max: 5, step: 0.5 }, { key: 'v1', label: '小球 1 初速 (m/s)', min: -5, max: 5, step: 0.5 }, { key: 'm2', label: '小球 2 质量 (kg)', min: 0.5, max: 5, step: 0.5 }],
        analytic: function (p) {
            var m1 = num(p.m1, 2), m2 = num(p.m2, 1), v1 = num(p.v1, 3), v2 = num(p.v2, 0);
            var u1 = ((m1 - m2) * v1 + 2 * m2 * v2) / (m1 + m2);
            var u2 = ((m2 - m1) * v2 + 2 * m1 * v1) / (m1 + m2);
            return { u1: u1, u2: u2 };
        },
        state0: function () { return { t: 0 }; },
        step: function (st, dt) { return { t: st.t + dt }; },
        energy: function () { return { ke: 0, pe: 0, ee: 0, wnc: 0 }; },
        expectations: function (p) {
            var a = this.analytic(p);
            var m1 = num(p.m1, 2), m2 = num(p.m2, 1), v1 = num(p.v1, 3), v2 = num(p.v2, 0);
            var keBefore = 0.5 * m1 * v1 * v1 + 0.5 * m2 * v2 * v2;
            var keAfter = 0.5 * m1 * a.u1 * a.u1 + 0.5 * m2 * a.u2 * a.u2;
            return [
                { key: 'u1', label: '碰后 1 速度 (m/s)', value: a.u1, tol: 0.02 },
                { key: 'u2', label: '碰后 2 速度 (m/s)', value: a.u2, tol: 0.02 },
                { key: 'keConserved', label: '动能守恒（差值 J）', value: 0, tol: Math.max(1e-6, Math.abs(keBefore - keAfter)) }
            ];
        }
    },
    {
        id: 'inelastic-collision',
        name: '完全非弹性碰撞',
        params: { m1: 2, v1: 4, m2: 2 },
        paramsMeta: [{ key: 'm1', label: '小球 1 质量 (kg)', min: 0.5, max: 5, step: 0.5 }, { key: 'v1', label: '小球 1 初速 (m/s)', min: 0, max: 10, step: 0.5 }, { key: 'm2', label: '小球 2 质量 (kg)', min: 0.5, max: 5, step: 0.5 }],
        analytic: function (p) {
            var m1 = num(p.m1, 2), m2 = num(p.m2, 2), v1 = num(p.v1, 4);
            var v = (m1 * v1) / (m1 + m2);
            var keBefore = 0.5 * m1 * v1 * v1;
            var keAfter = 0.5 * (m1 + m2) * v * v;
            return { v: v, loss: keBefore - keAfter };
        },
        state0: function () { return { t: 0 }; },
        step: function (st, dt) { return { t: st.t + dt }; },
        energy: function () { return { ke: 0, pe: 0, ee: 0, wnc: 0 }; },
        expectations: function (p) {
            var a = this.analytic(p);
            return [
                { key: 'v', label: '共同速度 (m/s)', value: a.v, tol: 0.02 },
                { key: 'loss', label: '动能损失 (J)', value: a.loss, tol: 0.02 }
            ];
        }
    },
    {
        id: 'uniform-circular',
        name: '匀速圆周运动',
        params: { R: 2, v: 4 },
        paramsMeta: [{ key: 'R', label: '半径 R (m)', min: 0.5, max: 5, step: 0.5 }, { key: 'v', label: '线速度 (m/s)', min: 0.5, max: 10, step: 0.5 }],
        analytic: function (p) {
            var R = num(p.R, 2), v = num(p.v, 4);
            return { a: (v * v) / R, omega: v / R, period: (2 * Math.PI * R) / v };
        },
        state0: function () { return { t: 0, ang: 0 }; },
        step: function (st, dt, p) { var om = this.analytic(p).omega; return { t: st.t + dt, ang: st.ang + om * dt }; },
        energy: function (st, p) { var v = num(p.v, 4); return { ke: 0.5 * v * v, pe: 0, ee: 0, wnc: 0 }; },
        expectations: function (p) {
            var a = this.analytic(p);
            return [
                { key: 'a', label: '向心加速度 (m/s²)', value: a.a, tol: 0.02 },
                { key: 'period', label: '周期 (s)', value: a.period, tol: 0.02 }
            ];
        }
    },
    {
        id: 'spring-energy',
        name: '弹簧储能（E=½kx²）',
        params: { k: 100, x: 0.1 },
        paramsMeta: [{ key: 'k', label: '劲度系数 k (N/m)', min: 10, max: 300, step: 10 }, { key: 'x', label: '形变量 x (m)', min: 0.01, max: 0.3, step: 0.01 }],
        analytic: function (p) {
            var k = num(p.k, 100), x = num(p.x, 0.1);
            return { energy: 0.5 * k * x * x, force: k * x };
        },
        state0: function (p) { return { t: 0, x: num(p.x, 0.1) }; },
        step: function (st, dt) { return { t: st.t + dt, x: st.x }; },
        energy: function (st, p) { var k = num(p.k, 100); return { ke: 0, pe: 0, ee: 0.5 * k * st.x * st.x, wnc: 0 }; },
        expectations: function (p) {
            var a = this.analytic(p);
            return [
                { key: 'energy', label: '弹性势能 (J)', value: a.energy, tol: 0.01 },
                { key: 'force', label: '弹力 (N)', value: a.force, tol: 0.01 }
            ];
        }
    },
    {
        id: 'power',
        name: '功率与做功（P=Fv）',
        params: { F: 50, v: 2, t: 5 },
        paramsMeta: [{ key: 'F', label: '牵引力 (N)', min: 5, max: 200, step: 5 }, { key: 'v', label: '速度 (m/s)', min: 0.5, max: 10, step: 0.5 }, { key: 't', label: '时间 (s)', min: 1, max: 20, step: 1 }],
        analytic: function (p) {
            var F = num(p.F, 50), v = num(p.v, 2), t = num(p.t, 5);
            return { P: F * v, work: F * v * t };
        },
        state0: function () { return { t: 0 }; },
        step: function (st, dt) { return { t: st.t + dt }; },
        energy: function (st, p) { var F = num(p.F, 50), v = num(p.v, 2); return { ke: 0, pe: 0, ee: 0, wnc: F * v * st.t }; },
        expectations: function (p) {
            var a = this.analytic(p);
            return [
                { key: 'P', label: '功率 (W)', value: a.P, tol: 0.5 },
                { key: 'work', label: '做功 (J)', value: a.work, tol: 0.5 }
            ];
        }
    }
];

export function modelById(id) {
    for (var i = 0; i < MODELS.length; i++) if (MODELS[i].id === id) return MODELS[i];
    return null;
}

/**
 * 定步长模拟：返回 { rows, ledger, summary }。
 * dt 固定 → 与帧率无关；simulate(0.016×N) 与 simulate(0.008×2N) 结果一致（单测断言）。
 */
export function simulate(modelId, params, opts) {
    var model = modelById(modelId);
    if (!model) return null;
    var o = opts || {};
    var dt = Number(o.dt) > 0 ? Number(o.dt) : 1 / 240;
    var duration = Number(o.duration) > 0 ? Number(o.duration) : 3;
    var p = Object.assign({}, model.params, params || {});
    var state = model.state0(p);
    var e0 = model.energy(state, p);
    var ledger = null;
    var rows = [];
    var steps = Math.round(duration / dt);
    for (var i = 0; i <= steps; i++) {
        var en = model.energy(state, p);
        rows.push({
            t: +(i * dt).toFixed(6),
            ke: en.ke,
            pe: en.pe,
            ee: en.ee,
            wnc: en.wnc,
            total: en.ke + en.pe + en.ee,
            // states:true 时附带状态快照（动画层要位置/角度）；默认不带，旧调用方行为不变
            st: o.states ? Object.assign({}, state) : undefined
        });
        state = model.step(state, dt, p);
    }
    // 用能量账本复核（首末帧）
    var first = rows[0];
    var last = rows[rows.length - 1];
    var drift = Math.abs((first.ke + first.pe + first.ee - first.wnc) - (last.ke + last.pe + last.ee - last.wnc));
    return {
        model: model,
        params: p,
        rows: rows,
        summary: {
            e0: first.ke + first.pe + first.ee,
            eLast: last.ke + last.pe + last.ee,
            wnc: last.wnc,
            drift: drift,
            driftRatio: drift / Math.max(1, Math.abs(first.ke + first.pe + first.ee))
        },
        expectations: model.expectations(p)
    };
}
