// 力学快递：调整发射角与初速，把包裹投进窗口（v1.13，方案 §11.6）
// 学习模式四步揭示：搭场景 → 设问 → 引导公式 → 揭晓结论（公式只在最后一步出现）。
(function () {
  'use strict';
  var G = 9.8;
  var LEVELS = [
    { x: 18, half: 1.2, h: 0 },
    { x: 26, half: 1.2, h: 2 },
    { x: 34, half: 1.0, h: 4 },
    { x: 42, half: 1.0, h: 6 },
    { x: 50, half: 0.9, h: 8 }
  ];
  var level = 0;
  var step = 0; // 0..3 四步
  var angle = 45;
  var speed = 20;
  var canvas = document.getElementById('game-canvas');
  var ctx = canvas.getContext('2d');
  var msg = document.getElementById('game-msg');
  var stepBox = document.getElementById('game-step');
  var lvName = document.getElementById('game-level');

  function trajectory() {
    var th = (angle * Math.PI) / 180;
    var pts = [];
    for (var x = 0; x <= 60; x += 0.5) {
      var y = x * Math.tan(th) - (G * x * x) / (2 * speed * speed * Math.cos(th) * Math.cos(th));
      pts.push({ x: x, y: y });
    }
    return pts;
  }

  function draw() {
    var W = canvas.width, H = canvas.height;
    var sx = W / 62, sy = H / 22;
    ctx.clearRect(0, 0, W, H);
    // 地面与网格
    ctx.strokeStyle = '#1f2a3d'; ctx.lineWidth = 1;
    for (var gx = 0; gx <= 60; gx += 10) { ctx.beginPath(); ctx.moveTo(gx * sx, H - 20); ctx.lineTo(gx * sx, 10); ctx.stroke(); }
    ctx.fillStyle = '#334155'; ctx.fillRect(0, H - 20, W, 20);
    // 目标窗口
    var L = LEVELS[level];
    ctx.fillStyle = 'rgba(52,211,153,.85)';
    var wx = (L.x - L.half) * sx, wy = H - 20 - (L.h - 0.6) * sy, wh = Math.max(6, 1.2 * sy);
    ctx.fillRect(wx, wy - wh, L.half * 2 * sx, wh);
    // 轨迹
    var pts = trajectory();
    ctx.strokeStyle = '#60a5fa'; ctx.lineWidth = 2; ctx.beginPath();
    pts.forEach(function (p, i) {
      var px = p.x * sx, py = H - 20 - p.y * sy;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    });
    ctx.stroke();
    // 落点
    var last = pts.filter(function (p) { return p.y >= 0; }).pop();
    if (last) {
      ctx.fillStyle = '#f87171';
      ctx.beginPath(); ctx.arc(last.x * sx, H - 20 - last.y * sy, 5, 0, Math.PI * 2); ctx.fill();
    }
    // 包裹
    ctx.fillStyle = '#fbbf24';
    ctx.fillRect(0, H - 20 - 8, 10, 8);
  }

  function reveal() {
    var L = LEVELS[level];
    var fourSteps = [
      { t: '① 搭场景', d: '你在 (0,0) 处，目标窗口中心在 x=' + L.x + ' m、高度 ' + L.h + ' m，窗口半宽 ' + L.half + ' m。' },
      { t: '② 设问', d: '给定初速度与抛射角，包裹能不能落到窗口里？先自己估一下：角度越大越远吗？' },
      { t: '③ 引导公式', d: '平抛/斜抛的轨迹方程：y = x·tanθ − g·x² / (2·v₀²·cos²θ)。注意 θ 与 v₀ 都在分母/分子里出现，不是单调关系。' },
      { t: '④ 揭晓结论', d: '当前 θ=' + angle + '°，v₀=' + speed + ' m/s 时，x=' + L.x + ' m 处的高度约 ' + yAt(L.x).toFixed(2) + ' m。' }
    ];
    var cur = fourSteps[step];
    stepBox.innerHTML = '<div class="game-msg"><strong>' + cur.t + '</strong>：' + cur.d + '</div>';
  }

  function yAt(x) {
    var th = (angle * Math.PI) / 180;
    return x * Math.tan(th) - (G * x * x) / (2 * speed * speed * Math.cos(th) * Math.cos(th));
  }

  function judge() {
    var L = LEVELS[level];
    var y = yAt(L.x);
    var ok = Math.abs(y - L.h) <= 0.9 && y > -0.5;
    if (ok) {
      msg.className = 'game-msg game-ok';
      msg.textContent = '✅ 进窗口了：x=' + L.x + ' m 处高度 ' + y.toFixed(2) + ' m。';
      if (level < LEVELS.length - 1) { level += 1; step = 0; lvName.textContent = String(level + 1); }
      else msg.textContent += ' 全部 5 关完成。';
    } else {
      msg.className = 'game-msg game-bad';
      msg.textContent = '❌ 没进窗口：x=' + L.x + ' m 处高度 ' + y.toFixed(2) + ' m（目标 ' + L.h + ' m ± 0.9）。调 θ 或 v₀ 再试。';
    }
    draw();
  }

  document.getElementById('game-angle').addEventListener('input', function (e) { angle = Number(e.target.value); draw(); reveal(); });
  document.getElementById('game-speed').addEventListener('input', function (e) { speed = Number(e.target.value); draw(); reveal(); });
  document.getElementById('game-next').addEventListener('click', function () { step = Math.min(3, step + 1); reveal(); });
  document.getElementById('game-fire').addEventListener('click', judge);
  document.getElementById('game-reset').addEventListener('click', function () { level = 0; step = 0; lvName.textContent = '1'; draw(); reveal(); });
  draw();
  reveal();
})();
