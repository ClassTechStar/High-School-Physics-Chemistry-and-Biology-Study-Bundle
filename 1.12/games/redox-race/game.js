// 配平闯关：限时配平 6 个方程式（v1.13，方案 §11.6）
(function () {
  'use strict';
  var LEVELS = [
    { left: ['Fe', 'O2'], right: ['Fe3O4'], answer: [3, 2, 1], tip: '四氧化三铁里 Fe 与 O 的原子数比 3:4。' },
    { left: ['H2', 'O2'], right: ['H2O'], answer: [2, 1, 2], tip: '先配 O，再配 H。' },
    { left: ['KMnO4', 'HCl'], right: ['KCl', 'MnCl2', 'Cl2', 'H2O'], answer: [2, 16, 2, 2, 5, 8], tip: 'Mn 从 +7 降到 +2，Cl 部分从 −1 升到 0。' },
    { left: ['Cu', 'HNO3'], right: ['Cu(NO3)2', 'NO', 'H2O'], answer: [3, 8, 3, 2, 4], tip: 'Cu 失 2e，N 得 3e，最小公倍数 6。' },
    { left: ['C', 'O2'], right: ['CO2'], answer: [1, 1, 1], tip: '最简单的一关，确认输入方式。' },
    { left: ['Fe2O3', 'CO'], right: ['Fe', 'CO2'], answer: [1, 3, 2, 3], tip: 'CO 夺氧，每 1 个 O 需要 1 个 CO。' }
  ];
  var idx = 0;
  var timeLeft = 120;
  var timer = null;
  var box = document.getElementById('game-eq');
  var msg = document.getElementById('game-msg');
  var score = document.getElementById('game-score');

  function parseAtoms(formula) {
    var pos = 0;
    function readGroup() {
      var counts = {};
      while (pos < formula.length && formula[pos] !== ')') {
        var m = /^([A-Z][a-z]?)(\d*)/.exec(formula.slice(pos));
        if (!m) { pos += 1; continue; }
        pos += m[0].length;
        var el = m[1];
        var n = m[2] ? Number(m[2]) : 1;
        if (formula[pos] === '(') {
          pos += 1;
          var inner = readGroup();
          var mult = 1;
          var mm = /^(\d+)/.exec(formula.slice(pos));
          if (mm) { mult = Number(mm[1]); pos += mm[1].length; }
          pos += 1;
          for (var k in inner) counts[k] = (counts[k] || 0) + inner[k] * mult * n;
        } else {
          counts[el] = (counts[el] || 0) + n;
        }
      }
      return counts;
    }
    return readGroup();
  }

  function render() {
    var L = LEVELS[idx];
    var html = '<div class="eq">';
    L.left.forEach(function (f, i) { html += '<input id="c' + i + '" type="text" inputmode="numeric" value=""> ' + f + (i < L.left.length - 1 ? ' + ' : ''); });
    html += ' → ';
    L.right.forEach(function (f, i) { html += '<input id="c' + (L.left.length + i) + '" type="text" inputmode="numeric" value=""> ' + f + (i < L.right.length - 1 ? ' + ' : ''); });
    html += '</div>';
    box.innerHTML = html;
    msg.className = 'game-msg';
    msg.textContent = '提示：' + L.tip;
    score.textContent = '第 ' + (idx + 1) + ' / ' + LEVELS.length + ' 关 · 剩余 ' + timeLeft + ' 秒';
  }

  function check() {
    var L = LEVELS[idx];
    var coefs = [];
    for (var i = 0; i < L.left.length + L.right.length; i++) {
      var v = Number((document.getElementById('c' + i) || {}).value);
      if (!Number.isInteger(v) || v <= 0) { msg.className = 'game-msg game-bad'; msg.textContent = '系数必须是正整数。'; return; }
      coefs.push(v);
    }
    var leftAtoms = {};
    L.left.forEach(function (f, i) {
      var a = parseAtoms(f);
      for (var k in a) leftAtoms[k] = (leftAtoms[k] || 0) + a[k] * coefs[i];
    });
    var rightAtoms = {};
    L.right.forEach(function (f, i) {
      var a = parseAtoms(f);
      for (var k in a) rightAtoms[k] = (rightAtoms[k] || 0) + a[k] * coefs[L.left.length + i];
    });
    var bad = [];
    var keys = Object.keys(leftAtoms).concat(Object.keys(rightAtoms));
    keys.forEach(function (k) { if ((leftAtoms[k] || 0) !== (rightAtoms[k] || 0)) bad.push(k); });
    if (bad.length) {
      msg.className = 'game-msg game-bad';
      msg.textContent = '还没平：' + bad.join('、') + ' 原子数不对。';
      return;
    }
    msg.className = 'game-msg game-ok';
    msg.textContent = '✅ 配平正确：' + coefs.join(' : ');
    if (idx < LEVELS.length - 1) { idx += 1; setTimeout(render, 700); }
    else { clearInterval(timer); msg.textContent += ' 全部完成！'; }
  }

  document.getElementById('game-check').addEventListener('click', check);
  document.getElementById('game-skip').addEventListener('click', function () { idx = Math.min(LEVELS.length - 1, idx + 1); render(); });
  timer = setInterval(function () {
    timeLeft -= 1;
    score.textContent = '第 ' + (idx + 1) + ' / ' + LEVELS.length + ' 关 · 剩余 ' + Math.max(0, timeLeft) + ' 秒';
    if (timeLeft <= 0) { clearInterval(timer); msg.className = 'game-msg game-bad'; msg.textContent = '时间到，重新来过。'; }
  }, 1000);
  render();
})();
