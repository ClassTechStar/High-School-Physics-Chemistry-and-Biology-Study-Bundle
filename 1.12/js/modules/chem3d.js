// chem3d.js — 分子 3D 层（v1.13，方案 §11.2）
//
// 优先用本地化的 3Dmol.js（WebGL，BSD-3，见 vendor/3dmol/LICENSE）；
// WebGL 不可用 / 脚本没加载成功时，退回 Canvas 2D 投影（球棍，慢速自转，可拖动）。
//
// 数据边界：molecules.json 里的坐标是**理想化几何**（教材键长 + VSEPR 角），
// 界面必须把这句话显示出来，不许让人以为这是量化优化结构。

export var NOTICE = '理想化几何（教材键长 + 理想键角），用于看形状与键连关系，非量子化学优化结构。';

function elColor(el) {
    var map = {
        H: '#e5e7eb', C: '#374151', N: '#3b82f6', O: '#ef4444', S: '#f59e0b', Cl: '#22c55e'
    };
    return map[el] || '#94a3b8';
}

function elRadius(el) {
    var map = { H: 0.31, C: 0.7, N: 0.65, O: 0.66, S: 1.0, Cl: 1.0 };
    return map[el] || 0.6;
}

/**
 * 渲染到容器。返回 { mode: 'webgl'|'canvas', destroy() }。
 */
export function render(container, molecule, opts) {
    var host = typeof container === 'string' ? document.getElementById(container) : container;
    if (!host || !molecule) return null;
    var o = opts || {};
    var style = o.style || 'stick';

    if (window.$3Dmol && typeof window.$3Dmol.createViewer === 'function') {
        try {
            host.innerHTML = '';
            var viewer = window.$3Dmol.createViewer(host, { backgroundColor: 'white' });
            viewer.addModel(molecule.sdf, 'sdf');
            if (style === 'sphere') {
                viewer.setStyle({}, { sphere: { scale: 0.45 }, stick: { radius: 0.12 } });
            } else if (style === 'line') {
                viewer.setStyle({}, { line: { linewidth: 3 } });
            } else {
                viewer.setStyle({}, { stick: { radius: 0.16 }, sphere: { scale: 0.25 } });
            }
            if (o.surface) {
                viewer.addSurface(window.$3Dmol.SurfaceType.VDW, { opacity: 0.65, color: 'white' });
            }
            viewer.zoomTo();
            viewer.render();
            if (o.spin !== false) viewer.spin('y', 0.6);
            return {
                mode: 'webgl',
                destroy: function () {
                    try { viewer.spin(false); } catch (e) { /* ignore */ }
                    host.innerHTML = '';
                }
            };
        } catch (e) {
            // 落到 2D 回退
        }
    }
    return renderCanvas(host, molecule, o);
}

/**
 * 渲染外部 PDB 文本（在线加载用）。无 3Dmol/WebGL 时返回 { mode:'unsupported' }，
 * 由调用方提示「需 WebGL」，不回退到 Canvas（PDB 解析器不在本项目范围内）。
 */
export function renderPdb(host, pdbText, opts) {
    var o = opts || {};
    if (!host || !pdbText) return null;
    if (!(window.$3Dmol && typeof window.$3Dmol.createViewer === 'function')) {
        return { mode: 'unsupported', destroy: function () { host.textContent = ''; } };
    }
    try {
        host.innerHTML = '';
        var viewer = window.$3Dmol.createViewer(host, { backgroundColor: 'white' });
        viewer.addModel(String(pdbText), 'pdb');
        if (o.style === 'sphere') viewer.setStyle({}, { sphere: { scale: 0.6 } });
        else if (o.style === 'line') viewer.setStyle({}, { line: { linewidth: 2 } });
        else viewer.setStyle({}, { cartoon: { color: 'spectrum' }, stick: { radius: 0.1 } });
        viewer.zoomTo();
        viewer.render();
        if (o.spin) viewer.spin('y', 0.6);
        return {
            mode: 'webgl',
            destroy: function () {
                try { viewer.spin(false); } catch (e) { /* ignore */ }
                host.innerHTML = '';
            }
        };
    } catch (e) {
        return { mode: 'unsupported', destroy: function () { host.textContent = ''; } };
    }
}

/** Canvas 2D 回退：正交投影 + 简单绕 y 轴旋转。 */
export function renderCanvas(host, molecule, opts) {
    var o = opts || {};
    var canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 420;
    canvas.className = 'chem3d-canvas';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', molecule.name + ' 的球棍模型（Canvas 2D 回退）');
    host.innerHTML = '';
    host.appendChild(canvas);
    var ctx = canvas.getContext('2d');
    var angle = 0;
    var dragging = false;
    var lastX = 0;
    var stopped = false;

    function project(a) {
        var cos = Math.cos(angle), sin = Math.sin(angle);
        var x = a.x * cos - a.z * sin;
        var z = a.x * sin + a.z * cos;
        return { x: x, y: a.y, z: z };
    }
    function draw() {
        if (stopped) return;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        var scale = o.scale || 70;
        var cx = canvas.width / 2;
        var cy = canvas.height / 2;
        var pts = molecule.atoms.map(project);
        // 键：先画远的一侧
        var bonds = (molecule.bonds || []).slice().sort(function (b1, b2) {
            return ((pts[b1[0]].z + pts[b1[1]].z) / 2) - ((pts[b2[0]].z + pts[b2[1]].z) / 2);
        });
        for (var i = 0; i < bonds.length; i++) {
            var a = pts[bonds[i][0]], b = pts[bonds[i][1]];
            ctx.strokeStyle = '#94a3b8';
            ctx.lineWidth = 2 + (bonds[i][2] || 1) * 1.2;
            ctx.beginPath();
            ctx.moveTo(cx + a.x * scale, cy + a.y * scale);
            ctx.lineTo(cx + b.x * scale, cy + b.y * scale);
            ctx.stroke();
        }
        var order = pts.map(function (p, idx) { return idx; }).sort(function (i1, i2) { return pts[i1].z - pts[i2].z; });
        for (var k = 0; k < order.length; k++) {
            var idx = order[k];
            var atom = molecule.atoms[idx];
            var p = pts[idx];
            var r = elRadius(atom.el) * 0.75 * scale / 2.2;
            ctx.fillStyle = elColor(atom.el);
            ctx.beginPath();
            ctx.arc(cx + p.x * scale, cy + p.y * scale, Math.max(3, r), 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = 'rgba(0,0,0,.18)';
            ctx.lineWidth = 1;
            ctx.stroke();
        }
        if (!dragging) angle += 0.008;
        requestAnimationFrame(draw);
    }
    canvas.addEventListener('pointerdown', function (e) { dragging = true; lastX = e.clientX; });
    canvas.addEventListener('pointerup', function () { dragging = false; });
    canvas.addEventListener('pointermove', function (e) {
        if (!dragging) return;
        angle += (e.clientX - lastX) * 0.01;
        lastX = e.clientX;
    });
    draw();
    return {
        mode: 'canvas',
        destroy: function () { stopped = true; host.innerHTML = ''; }
    };
}
