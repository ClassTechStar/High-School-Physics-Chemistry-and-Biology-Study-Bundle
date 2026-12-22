// physics-anim.js — 12 个物理模型的 Canvas 2D 动画（v1.13 第四轮）
//
// 约束：
//   1. 动画只消费 simulate() 的定步长帧（dt=1/60），不自己积分 —— 画面与账本数字同源；
//   2. 每个场景按 SI 单位画真实几何，自动算视口；能量条复现「E 与 E−Wnc 同一条水平线」；
//   3. 无 WebGL、无第三方依赖，低端机也能跑；帧循环用 requestAnimationFrame，
//      首帧静态绘制（prefers-reduced-motion 时不自动播放）。

import { modelById, simulate } from './physics-models.js';

export var FPS = 60;

/** 生成动画帧：{ model, params, frames:[{ t, s, e }] }。 */
export function makeFrames(modelId, params, opts) {
    var model = modelById(modelId);
    if (!model) return null;
    var o = opts || {};
    var dt = Number(o.dt) > 0 ? Number(o.dt) : 1 / FPS;
    var duration = Number(o.duration) > 0 ? Number(o.duration) : 6;
    var p = Object.assign({}, model.params, params || {});
    var sim = simulate(modelId, p, { dt: dt, duration: duration, states: true });
    var frames = sim.rows.map(function (r) {
        return { t: r.t, s: r.st || { t: r.t }, e: { ke: r.ke, pe: r.pe, ee: r.ee, wnc: r.wnc, total: r.total } };
    });
    return { model: model, params: p, frames: frames };
}

/**
 * 碰撞类模型的解析轨道（纯函数）：碰前匀速、碰后按解析末速度。
 * 返回 { tHit, u1, u2, pos(t) }；tHit=Infinity 表示不会相碰。
 */
export function collisionTimeline(params, kind) {
    var p = params || {};
    var m1 = Number(p.m1), v1 = Number(p.v1);
    var m2 = Number(p.m2), v2 = kind === 'elastic' ? Number(p.v2 || 0) : 0;
    var gap = 1.2;
    var rel = v1 - v2;
    var tHit = rel > 0 ? gap / rel : Infinity;
    var u1 = kind === 'elastic'
        ? ((m1 - m2) * v1 + 2 * m2 * v2) / (m1 + m2)
        : (m1 * v1 + m2 * v2) / (m1 + m2);
    var u2 = kind === 'elastic' ? ((m2 - m1) * v2 + 2 * m1 * v1) / (m1 + m2) : u1;
    function pos(t) {
        if (t < tHit) return { x1: v1 * t, x2: gap + v2 * t, stuck: false };
        var after = t - tHit;
        var x1 = v1 * tHit + u1 * after;
        return { x1: x1, x2: kind === 'inelastic' ? x1 : gap + v2 * tHit + u2 * after, stuck: kind === 'inelastic' };
    }
    return { tHit: tHit, u1: u1, u2: u2, pos: pos };
}

/* ───────── 场景（画真实几何，单位 m / rad） ───────── */

var SCENES = {
    'free-fall': {
        bbox: function (p, frames) {
            var top = Number(p.h0 || 0) + 3;
            return { xmin: -3, xmax: 3, ymin: -1, ymax: Math.max(top, 6) };
        },
        draw: function (ctx, v, f, p) {
            v.ground(0);
            var y = f.s.y;
            v.dashed(-1.6, y, 1.6, y);
            v.label('h = ' + y.toFixed(2) + ' m', 1.7, Math.max(y, 0.3), '#0f172a');
            v.ball(0, y, 0.28, '#dc2626');
            v.arrow(0.6, y, 0.6, y + Math.max(0.4, f.s.v / 10), '#1d4ed8');
            v.label('v = ' + f.s.v.toFixed(1) + ' m/s', 0.75, y + 0.3, '#1d4ed8');
        }
    },
    projectile: {
        bbox: function (p, frames) {
            var xs = frames.map(function (f) { return f.s.x || 0; });
            var ys = frames.map(function (f) { return f.s.y || 0; });
            var mx = Math.max.apply(null, xs), my = Math.max.apply(null, ys);
            return { xmin: -2, xmax: Math.max(mx + 2, 6), ymin: -1, ymax: Math.max(my + 2, 4) };
        },
        draw: function (ctx, v, f, p, idx, frames) {
            v.ground(0);
            ctx.strokeStyle = 'rgba(220,38,38,.45)';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            for (var i = 0; i <= idx; i += 2) {
                var pt = frames[Math.min(i, frames.length - 1)].s;
                if (i === 0) ctx.moveTo(v.x(pt.x), v.y(pt.y));
                else ctx.lineTo(v.x(pt.x), v.y(pt.y));
            }
            ctx.stroke();
            v.ball(f.s.x, f.s.y, 0.22, '#dc2626');
        }
    },
    incline: {
        bbox: function (p, frames) {
            var th = (Number(p.angle) * Math.PI) / 180;
            var sLen = Number(p.s);
            return { xmin: -1, xmax: sLen * Math.cos(th) + 2, ymin: -1, ymax: sLen * Math.sin(th) + 2 };
        },
        draw: function (ctx, v, f, p) {
            var th = (Number(p.angle) * Math.PI) / 180;
            var sLen = Number(p.s);
            var top = { x: 0, y: sLen * Math.sin(th) };
            var bottom = { x: sLen * Math.cos(th), y: 0 };
            v.ground(0);
            ctx.fillStyle = '#e2e8f0';
            ctx.strokeStyle = '#94a3b8';
            ctx.beginPath();
            ctx.moveTo(v.x(0), v.y(0));
            ctx.lineTo(v.x(top.x), v.y(top.y));
            ctx.lineTo(v.x(bottom.x), v.y(bottom.y));
            ctx.closePath();
            ctx.fill(); ctx.stroke();
            var s = f.s.s;
            var bx = s * Math.cos(th), by = (sLen - s) * Math.sin(th);
            v.box(bx, by, 0.5, 0.4, th, '#1d4ed8');
            v.label('s = ' + s.toFixed(2) + ' m　v = ' + f.s.v.toFixed(1) + ' m/s', bottom.x * 0.15, top.y + 0.4, '#0f172a');
        }
    },
    atwood: {
        bbox: function (p) {
            return { xmin: -3, xmax: 3, ymin: -7, ymax: 7 };
        },
        draw: function (ctx, v, f, p) {
            var s = f.s.s;
            var cy = 3;
            ctx.strokeStyle = '#94a3b8';
            ctx.lineWidth = 2;
            ctx.beginPath(); ctx.arc(v.x(0), v.y(cy), v.s(0.5), 0, Math.PI * 2); ctx.stroke();
            v.dashed(-1.2, cy, -1.2, cy - (1 + s));
            v.dashed(1.2, cy, 1.2, cy + (1 + s));
            v.box(-1.2, cy - (1 + s), 0.62, 0.62, 0, '#1d4ed8');
            v.box(1.2, cy + (1 + s), 0.45, 0.45, 0, '#dc2626');
            v.label('a = ' + f.s.v.toFixed(1) + ' m/s', -2.6, cy + 4, '#0f172a');
        }
    },
    'spring-shm': {
        bbox: function (p) {
            var A = Number(p.A);
            return { xmin: -2.5 * A, xmax: 2.5 * A, ymin: -1, ymax: 1 };
        },
        draw: function (ctx, v, f, p) {
            var A = Number(p.A);
            v.wall(-2 * A);
            v.spring(-2 * A, 0, f.s.x, 0);
            v.box(f.s.x, 0, 0.36, 0.36, 0, '#1d4ed8');
            v.label('x = ' + f.s.x.toFixed(3) + ' m', -2 * A, 0.55, '#0f172a');
        }
    },
    pendulum: {
        bbox: function (p) {
            var L = Number(p.L);
            return { xmin: -1.4 * L, xmax: 1.4 * L, ymin: -0.3 * L, ymax: 1.25 * L };
        },
        draw: function (ctx, v, f, p) {
            var L = Number(p.L);
            var bx = L * Math.sin(f.s.th), by = L - L * Math.cos(f.s.th);
            ctx.strokeStyle = '#94a3b8';
            ctx.lineWidth = 2;
            ctx.beginPath(); ctx.moveTo(v.x(0), v.y(L)); ctx.lineTo(v.x(bx), v.y(by)); ctx.stroke();
            v.ball(0, L, 0.06, '#0f172a');
            v.ball(bx, by, 0.16, '#dc2626');
            v.label('θ = ' + ((f.s.th * 180) / Math.PI).toFixed(1) + '°', -1.2 * L, L * 1.1, '#0f172a');
        }
    },
    'vertical-circle': {
        bbox: function (p) {
            var R = Number(p.R);
            return { xmin: -R - 1.5, xmax: R + 1.5, ymin: -1, ymax: 2 * R + 1 };
        },
        draw: function (ctx, v, f, p) {
            var R = Number(p.R);
            var cx = 0, cy = R;
            ctx.strokeStyle = '#94a3b8';
            ctx.lineWidth = 2;
            ctx.beginPath(); ctx.arc(v.x(cx), v.y(cy), v.s(R), 0, Math.PI * 2); ctx.stroke();
            var bx = cx + R * Math.sin(f.s.ang), by = cy - R * Math.cos(f.s.ang);
            v.ball(bx, by, 0.2, '#dc2626');
            v.label('v = ' + f.s.v.toFixed(2) + ' m/s', -R - 1, 2 * R + 0.4, '#0f172a');
        }
    },
    'elastic-collision': {
        bbox: function () { return { xmin: -2, xmax: 16, ymin: -2, ymax: 2 }; },
        draw: function (ctx, v, f, p) {
            var tl = collisionTimeline(p, 'elastic');
            var q = tl.pos(f.t);
            v.ground(-0.4);
            v.ball(q.x1, 0, radiusFor(p.m1), '#1d4ed8');
            v.ball(q.x2, 0, radiusFor(p.m2), '#dc2626');
            v.label('碰撞时刻 t* = ' + (isFinite(tl.tHit) ? tl.tHit.toFixed(2) + ' s' : '不会相碰'), -1.5, 1.4, '#0f172a');
        }
    },
    'inelastic-collision': {
        bbox: function () { return { xmin: -2, xmax: 16, ymin: -2, ymax: 2 }; },
        draw: function (ctx, v, f, p) {
            var tl = collisionTimeline(p, 'inelastic');
            var q = tl.pos(f.t);
            v.ground(-0.4);
            v.ball(q.x1, 0, radiusFor(p.m1), '#1d4ed8');
            v.ball(q.x2, 0, radiusFor(p.m2) * (q.stuck ? 0.9 : 1), '#dc2626');
            v.label(q.stuck ? '已粘连：v = ' + tl.u1.toFixed(2) + ' m/s' : '碰前', -1.5, 1.4, '#0f172a');
        }
    },
    'uniform-circular': {
        bbox: function (p) {
            var R = Number(p.R);
            return { xmin: -R - 1.5, xmax: R + 1.5, ymin: -R - 1.5, ymax: R + 1.5 };
        },
        draw: function (ctx, v, f, p) {
            var R = Number(p.R);
            ctx.strokeStyle = '#e2e8f0';
            ctx.lineWidth = 2;
            ctx.beginPath(); ctx.arc(v.x(0), v.y(0), v.s(R), 0, Math.PI * 2); ctx.stroke();
            var bx = R * Math.cos(f.s.ang), by = R * Math.sin(f.s.ang);
            v.ball(bx, by, 0.22, '#dc2626');
            var vx = -Math.sin(f.s.ang), vy = Math.cos(f.s.ang);
            v.arrow(bx, by, bx + 1.6 * vx, by + 1.6 * vy, '#1d4ed8');
        }
    },
    'spring-energy': {
        bbox: function (p) {
            var x = Number(p.x);
            return { xmin: -0.9, xmax: x + 0.6, ymin: -0.6, ymax: 0.6 };
        },
        draw: function (ctx, v, f, p) {
            var x = Number(p.x);
            v.wall(-0.45);
            v.spring(-0.45, 0, 0.1 - x * 0.5, 0);
            v.box(0.1 - x * 0.5, 0, 0.26, 0.26, 0, '#1d4ed8');
            v.arrow(0.1 - x * 0.5, -0.3, 0.1 - x * 0.5 - Math.min(0.9, x * 0.4 + 0.2), -0.3, '#b45309');
            v.label('x = ' + x.toFixed(2) + ' m　E弹 = ' + f.e.ee.toFixed(2) + ' J', -0.45, 0.46, '#0f172a');
        }
    },
    power: {
        bbox: function (p) {
            return { xmin: -1, xmax: Math.max(6, Number(p.v) * 6 + 2), ymin: -1, ymax: 2 };
        },
        draw: function (ctx, v, f, p) {
            var vv = Number(p.v);
            var x = vv * f.t;
            v.ground(0);
            v.box(x, 0.3, 0.7, 0.5, 0, '#1d4ed8');
            v.arrow(x + 0.4, 0.3, x + 0.4 + Math.min(1.4, Number(p.F) / 60 + 0.5), 0.3, '#b45309');
            v.label('W = ' + f.e.wnc.toFixed(1) + ' J　P = ' + (Number(p.F) * vv).toFixed(0) + ' W', 0, 1.6, '#0f172a');
        }
    }
};

function radiusFor(m) {
    var x = Number(m);
    return Math.max(0.18, Math.min(0.45, 0.14 * Math.sqrt(isFinite(x) ? x : 1)));
}

/* ───────── 渲染器 ───────── */

function makeView(ctx, canvas, bbox, bandHeight) {
    var w = canvas.width, h = bandHeight || canvas.height;
    var pad = 24;
    var bw = Math.max(1e-6, bbox.xmax - bbox.xmin);
    var bh = Math.max(1e-6, bbox.ymax - bbox.ymin);
    var scale = Math.min((w - pad * 2) / bw, (h - pad * 2) / bh);
    var cx = (bbox.xmin + bbox.xmax) / 2, cy = (bbox.ymin + bbox.ymax) / 2;

    function X(x) { return w / 2 + (x - cx) * scale; }
    function Y(y) { return h / 2 - (y - cy) * scale; }

    return {
        w: w, h: h, scale: scale,
        x: X, y: Y, s: function (len) { return Math.max(1, len * scale); },
        ground: function (y) {
            ctx.strokeStyle = '#94a3b8';
            ctx.lineWidth = 1.5;
            ctx.beginPath(); ctx.moveTo(0, Y(y)); ctx.lineTo(w, Y(y)); ctx.stroke();
        },
        ball: function (x, y, r, color) {
            ctx.fillStyle = color || '#dc2626';
            ctx.beginPath(); ctx.arc(X(x), Y(y), Math.max(3, r * scale), 0, Math.PI * 2); ctx.fill();
        },
        box: function (x, y, bw2, bh2, rot, color) {
            ctx.save();
            ctx.translate(X(x), Y(y));
            ctx.rotate(-(rot || 0));
            ctx.fillStyle = color || '#1d4ed8';
            ctx.fillRect((-bw2 * scale) / 2, (-bh2 * scale) / 2, bw2 * scale, bh2 * scale);
            ctx.restore();
        },
        dashed: function (x1, y1, x2, y2) {
            ctx.setLineDash([4, 4]);
            ctx.strokeStyle = '#cbd5e1';
            ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(X(x1), Y(y1)); ctx.lineTo(X(x2), Y(y2)); ctx.stroke();
            ctx.setLineDash([]);
        },
        arrow: function (x1, y1, x2, y2, color) {
            ctx.strokeStyle = color || '#1d4ed8';
            ctx.fillStyle = color || '#1d4ed8';
            ctx.lineWidth = 1.5;
            ctx.beginPath(); ctx.moveTo(X(x1), Y(y1)); ctx.lineTo(X(x2), Y(y2)); ctx.stroke();
            var ang = Math.atan2(Y(y2) - Y(y1), X(x2) - X(x1));
            var hx = X(x2), hy = Y(y2);
            ctx.beginPath();
            ctx.moveTo(hx, hy);
            ctx.lineTo(hx - 7 * Math.cos(ang - 0.4), hy - 7 * Math.sin(ang - 0.4));
            ctx.lineTo(hx - 7 * Math.cos(ang + 0.4), hy - 7 * Math.sin(ang + 0.4));
            ctx.closePath(); ctx.fill();
        },
        wall: function (x) {
            ctx.fillStyle = '#64748b';
            ctx.fillRect(X(x) - 3, Y(0.5), 4, this.s(1));
        },
        spring: function (x1, y1, x2, y2) {
            var coils = 8;
            ctx.strokeStyle = '#94a3b8';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(X(x1), Y(y1));
            for (var i = 0; i <= coils * 2; i++) {
                var tx = x1 + ((x2 - x1) * i) / (coils * 2);
                var ty = y1 + ((y2 - y1) * i) / (coils * 2) + (i % 2 ? 0.06 : -0.06);
                ctx.lineTo(X(tx), Y(ty));
            }
            ctx.lineTo(X(x2), Y(y2));
            ctx.stroke();
        },
        label: function (text, x, y, color) {
            ctx.fillStyle = color || '#0f172a';
            ctx.font = '12px system-ui, sans-serif';
            ctx.fillText(text, X(x), Y(y));
        }
    };
}

function drawEnergyStrip(ctx, canvas, frames, idx) {
    var bandTop = canvas.height - 64;
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, bandTop, canvas.width, 64);
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, bandTop); ctx.lineTo(canvas.width, bandTop); ctx.stroke();

    var maxE = 1e-6;
    frames.forEach(function (f) {
        maxE = Math.max(maxE, Math.abs(f.e.total), Math.abs(f.e.total - f.e.wnc));
    });
    function px(i) { return (i / Math.max(1, frames.length - 1)) * (canvas.width - 16) + 8; }
    function py(val) { return bandTop + 52 - (val / maxE) * 44; }

    // E（总机械能）
    ctx.strokeStyle = '#1d4ed8';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    frames.forEach(function (f, i) { i === 0 ? ctx.moveTo(px(i), py(f.e.total)) : ctx.lineTo(px(i), py(f.e.total)); });
    ctx.stroke();
    // E − Wnc（保守力场里应为水平线）
    ctx.strokeStyle = '#059669';
    ctx.beginPath();
    frames.forEach(function (f, i) { i === 0 ? ctx.moveTo(px(i), py(f.e.total - f.e.wnc)) : ctx.lineTo(px(i), py(f.e.total - f.e.wnc)); });
    ctx.stroke();

    var ci = px(Math.min(idx, frames.length - 1));
    ctx.strokeStyle = '#dc2626';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(ci, bandTop + 2); ctx.lineTo(ci, bandTop + 58); ctx.stroke();

    ctx.fillStyle = '#64748b';
    ctx.font = '11px system-ui, sans-serif';
    ctx.fillText('蓝 E　绿 E−Wnc（水平 = 无外力做功或已计入）', 10, bandTop + 15);
}

/**
 * 播放动画。host 为容器；返回 { stop, play, pause, frames }。
 * opts: { params, autoplay, duration }
 */
export function play(host, modelId, opts) {
    var o = opts || {};
    var pack = makeFrames(modelId, o.params, { duration: o.duration || 6 });
    if (!pack) return null;
    var scene = SCENES[modelId];
    if (!scene) return null;

    host.textContent = '';
    var canvas = document.createElement('canvas');
    canvas.width = 620;
    canvas.height = 400;
    canvas.className = 'physics-anim-canvas';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', pack.model.name + ' 动画');
    host.appendChild(canvas);
    var ctx = canvas.getContext('2d');
    var bbox = scene.bbox(pack.params, pack.frames);
    var view = makeView(ctx, canvas, bbox, canvas.height - 64);

    var idx = 0;
    var playing = !(o.autoplay === false);
    var last = 0;
    var raf = 0;
    var stopped = false;

    function paint() {
        var f = pack.frames[Math.min(idx, pack.frames.length - 1)];
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        scene.draw(ctx, view, f, pack.params, idx, pack.frames);
        drawEnergyStrip(ctx, canvas, pack.frames, idx);
        ctx.fillStyle = '#0f172a';
        ctx.font = '12px system-ui, sans-serif';
        ctx.fillText(pack.model.name + '　t = ' + f.t.toFixed(2) + ' s', 10, 18);
    }

    function loop(ts) {
        if (stopped) return;
        if (playing) {
            if (!last) last = ts;
            var elapsed = (ts - last) / 1000;
            last = ts;
            idx = (idx + Math.round(elapsed * FPS)) % pack.frames.length;
            paint();
        }
        raf = requestAnimationFrame(loop);
    }

    paint();
    if (playing && typeof requestAnimationFrame === 'function') raf = requestAnimationFrame(loop);

    return {
        frames: pack.frames,
        pause: function () { playing = false; },
        resume: function () { playing = true; last = 0; },
        stop: function () { stopped = true; playing = false; if (raf) cancelAnimationFrame(raf); host.textContent = ''; }
    };
}
