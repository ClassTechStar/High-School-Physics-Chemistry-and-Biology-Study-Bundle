// lab.js — 实验台页面脚本（v1.13，方案 §11.1/§11.2）
// 页面：1.12/lab.html。物理面板用 physics-models + energy-ledger + physics-traps；
// 分子面板用 chem3d（3Dmol 优先，Canvas 回退）。

import { MODELS, modelById, simulate } from './modules/physics-models.js';
import { createLedger, pushFrame, summarizeLedger, ledgerRows } from './modules/energy-ledger.js';
import { diagnose, qualitative } from './modules/physics-traps.js';
import { render, renderPdb, NOTICE } from './modules/chem3d.js';
import { play } from './modules/physics-anim.js';
import { fetchPdb } from './modules/pdb.js';

function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
        return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
}

function paramInputs(model) {
    return model.paramsMeta.map(function (meta) {
        var val = model.params[meta.key];
        return '<label class="lab-param" data-param="' + meta.key + '">' + esc(meta.label)
            + '<input type="number" step="' + meta.step + '" min="' + meta.min + '" max="' + meta.max + '" value="' + val + '" data-key="' + meta.key + '"></label>';
    }).join('');
}

function physicsRun(modelId, params) {
    var model = modelById(modelId);
    var sim = simulate(modelId, params, { duration: 5, dt: 1 / 240 });
    var ledger = createLedger({ ke: sim.rows[0].ke, pe: sim.rows[0].pe, ee: sim.rows[0].ee });
    sim.rows.forEach(function (r) { pushFrame(ledger, r); });
    var sum = summarizeLedger(ledger);
    var rows = ledgerRows(ledger, 2);
    var showRows = rows.filter(function (_, i) { return i % Math.max(1, Math.round(rows.length / 8)) === 0; }).slice(0, 10);
    var table = '<table class="lab-table"><thead><tr><th>t (s)</th><th>Ek</th><th>Ep</th><th>Ep弹</th><th>E</th><th>Wnc</th><th>漂移</th></tr></thead><tbody>'
        + showRows.map(function (r) {
            return '<tr><td>' + r.t + '</td><td>' + r.ke + '</td><td>' + r.pe + '</td><td>' + r.ee + '</td><td><strong>' + r.e + '</strong></td><td>' + r.wnc + '</td><td>' + r.drift + '</td></tr>';
        }).join('') + '</tbody></table>';
    var expectations = '<ul class="lab-list">' + sim.expectations.map(function (e) {
        return '<li>' + esc(e.label) + '：<strong>' + e.value.toFixed(3) + '</strong>（容差 ±' + e.tol + '）</li>';
    }).join('') + '</ul>';
    var drifts = sum.withinLimit
        ? '<p class="lab-ok">能量漂移 ' + (sum.worstDrift * 100).toFixed(3) + '% ≤ 1%（只剩保守力时 E − Wnc 应为水平线）</p>'
        : '<p class="lab-warn">能量漂移 ' + (sum.worstDrift * 100).toFixed(2) + '% > 1%，检查摩擦/能量损失项</p>';
    var traps = qualitative(modelId).map(function (t) { return '<li><strong>' + esc(t.name) + '</strong>：' + esc(t.advice) + '</li>'; }).join('');
    return '<div class="lab-result">' + drifts + expectations + table
        + '<h4>常见陷阱（该模型）</h4><ul class="lab-list">' + (traps || '<li>本题材暂无定性陷阱</li>') + '</ul>'
        + '<p class="lab-note">参数方程由解析解给出；表格是定步长（dt=1/240 s）模拟值，与帧率无关。</p></div>';
}

var state = { model: 'free-fall', molecule: 'h2o', style: 'stick', viewer: null };

function initPhysics() {
    var sel = document.getElementById('lab-model');
    var box = document.getElementById('lab-params');
    var out = document.getElementById('lab-out');
    if (!sel || !box || !out) return;
    sel.innerHTML = MODELS.map(function (m) { return '<option value="' + m.id + '">' + esc(m.name) + '</option>'; }).join('');
    function refresh() {
        var model = modelById(state.model);
        box.innerHTML = paramInputs(model);
        run();
    }
    function run() {
        var model = modelById(state.model);
        var params = {};
        box.querySelectorAll('input[data-key]').forEach(function (i) { params[i.getAttribute('data-key')] = Number(i.value); });
        if (state.anim) { state.anim.stop(); state.anim = null; }
        var animHost = document.getElementById('lab-anim');
        if (animHost) state.anim = play(animHost, state.model, { params: params, duration: 6 });
        out.innerHTML = physicsRun(state.model, params);
    }
    sel.addEventListener('change', function () { state.model = sel.value; refresh(); });
    document.getElementById('lab-run').addEventListener('click', run);
    refresh();
}

/** 分子信息用 DOM 组装：数据来自 JSON，但渲染路径不经 innerHTML（check:render-safety 硬约束）。 */
function setMolInfo(mol, modeText) {
    var out = document.getElementById('lab-mol-out');
    if (!out) return;
    out.textContent = '';
    var p1 = document.createElement('p');
    p1.className = 'lab-note';
    var strong = document.createElement('strong');
    strong.textContent = mol.name;
    p1.appendChild(strong);
    p1.appendChild(document.createTextNode('（' + mol.formula + '）· ' + mol.note));
    var p2 = document.createElement('p');
    p2.className = 'lab-note';
    p2.textContent = '渲染方式：' + modeText + '。' + NOTICE;
    out.appendChild(p1);
    out.appendChild(p2);
}

function initMolecules() {
    var sel = document.getElementById('lab-molecule');
    var host = document.getElementById('lab-mol-view');
    var out = document.getElementById('lab-mol-out');
    if (!sel || !host || !out) return;
    fetch('data/chemistry/molecules.json').then(function (r) { return r.json(); }).then(function (data) {
        var list = data.molecules || [];
        sel.textContent = '';
        list.forEach(function (m) {
            var opt = document.createElement('option');
            opt.value = m.id;
            opt.textContent = m.name;
            sel.appendChild(opt);
        });
        function draw() {
            var mol = list.filter(function (m) { return m.id === state.molecule; })[0] || list[0];
            if (!mol) return;
            if (state.viewer) state.viewer.destroy();
            state.viewer = render(host, mol, { style: state.style, surface: state.style === 'surface' });
            var modeText = (state.viewer && state.viewer.mode === 'webgl') ? '3Dmol.js / WebGL' : 'Canvas 2D 回退';
            setMolInfo(mol, modeText);
        }
        sel.addEventListener('change', function () { state.molecule = sel.value; draw(); });
        document.querySelectorAll('[data-mol-style]').forEach(function (b) {
            b.addEventListener('click', function () { state.style = b.getAttribute('data-mol-style'); draw(); });
        });
        draw();
    }).catch(function () {
        out.textContent = '';
        var warn = document.createElement('p');
        warn.className = 'lab-warn';
        warn.textContent = '分子库加载失败（data/chemistry/molecules.json）。';
        out.appendChild(warn);
    });
}

function initPdb() {
    var idInput = document.getElementById('lab-pdb-id');
    var btn = document.getElementById('lab-pdb-load');
    var note = document.getElementById('lab-pdb-note');
    var view = document.getElementById('lab-pdb-view');
    if (!idInput || !btn || !note || !view) return;
    var viewer = null;

    function setNote(text, isError) {
        note.textContent = text;
        note.className = isError ? 'lab-warn' : 'lab-note';
    }

    btn.addEventListener('click', function () {
        var id = idInput.value.trim();
        setNote('正在从 RCSB 拉取结构…', false);
        fetchPdb(id).then(function (r) {
            if (viewer) viewer.destroy();
            viewer = renderPdb(view, r.text, { style: 'cartoon', spin: true });
            if (!viewer || viewer.mode !== 'webgl') {
                setNote('结构已取回（' + r.id + '，' + r.atoms + ' 个原子），但当前环境不支持 WebGL，无法渲染 3D。', true);
                return;
            }
            setNote('已加载 ' + r.id + '：' + r.atoms + ' 个原子，' + Math.round(r.bytes / 1024) + ' KB（未缓存，刷新后需重新加载）。', false);
        }).catch(function (e) {
            setNote(e && e.message ? e.message : '加载失败。', true);
        });
    });
}

function initTabs() {
    document.querySelectorAll('[data-lab-tab]').forEach(function (b) {
        b.addEventListener('click', function () {
            var target = b.getAttribute('data-lab-tab');
            document.querySelectorAll('[data-lab-tab]').forEach(function (x) { x.classList.toggle('is-active', x === b); });
            document.querySelectorAll('[data-lab-panel]').forEach(function (p) {
                p.hidden = p.getAttribute('data-lab-panel') !== target;
            });
        });
    });
}

document.addEventListener('DOMContentLoaded', function () {
    initTabs();
    initPhysics();
    initMolecules();
    initPdb();
    // 深链接：?tab=molecules 直接打开分子标签（配平页「3D 看一眼」用）
    try {
        var want = new URLSearchParams(location.search).get('tab');
        var btn = want ? document.querySelector('[data-lab-tab="' + want + '"]') : null;
        if (btn) btn.click();
    } catch (e) { /* ignore */ }
});
