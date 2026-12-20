// daily-goal.js — 每日目标与进度条（v1.12 S2）
//
// 优化方案 §8.4：设置里设定「每日 N 题或 N 分钟」；仪表盘顶部显示进度条（clamp 到 100%）；
// 达成后走通知中心既有提醒类型，不新增惩罚性激励。
//
// 统计口径：订阅 exam:answered 计「今日题数」；每题之间的时间累加为「今日分钟数」，
// 单题间隔上限 5 分钟（防止挂着页面不动把时长刷上去）。

(function () {
    'use strict';

    var GOAL_KEY = 'daily.goal';
    var PROGRESS_KEY = 'daily.goal.progress';
    var NOTIFY_ID_PREFIX = 'daily-goal-';
    var DEFAULT_GOAL = { questions: 20, minutes: 30 };
    var MAX_MINUTES_PER_ANSWER = 5;

    function esc(s) {
        if (window.CommonUtils && CommonUtils.escapeHtml) return CommonUtils.escapeHtml(s);
        return String(s == null ? '' : s);
    }

    function store() { return window.HSPCBStore || null; }

    // 存储一律走 HSPCBStore（命名空间 hspcb.st.），不直接碰 localStorage。
    // 存储抽象尚未就绪时退回进程内存，保证不抛错、不丢功能。
    var memory = {};

    function readJSON(key, fallback) {
        try {
            var raw = store() ? store().get(key) : (Object.prototype.hasOwnProperty.call(memory, key) ? memory[key] : null);
            if (!raw) return fallback;
            var v = JSON.parse(raw);
            return v == null ? fallback : v;
        } catch (e) { return fallback; }
    }

    function writeJSON(key, value) {
        try {
            var s = JSON.stringify(value);
            if (store()) return store().set(key, s);
            memory[key] = s;
            return true;
        } catch (e) { return false; }
    }

    function todayKey() {
        var d = new Date();
        var m = String(d.getMonth() + 1).padStart(2, '0');
        var day = String(d.getDate()).padStart(2, '0');
        return d.getFullYear() + '-' + m + '-' + day;
    }

    /** 读取每日目标（未设置时给默认值）。 */
    function getGoal() {
        var g = readJSON(GOAL_KEY, null);
        if (!g || typeof g !== 'object') return { questions: DEFAULT_GOAL.questions, minutes: DEFAULT_GOAL.minutes };
        return {
            questions: Math.max(0, Number(g.questions) || 0),
            minutes: Math.max(0, Number(g.minutes) || 0)
        };
    }

    /** 设置每日目标（题数或分钟数，至少一项大于 0）。 */
    function setGoal(goal) {
        if (!goal || typeof goal !== 'object') return false;
        var g = {
            questions: Math.max(0, Number(goal.questions) || 0),
            minutes: Math.max(0, Number(goal.minutes) || 0)
        };
        if (!g.questions && !g.minutes) return false;
        writeJSON(GOAL_KEY, g);
        return true;
    }

    /** 今日进度（题数 / 分钟 / 目标 / 达成比）。 */
    function progress() {
        var all = readJSON(PROGRESS_KEY, {}) || {};
        var t = all[todayKey()] || { questions: 0, minutes: 0 };
        var goal = getGoal();
        var qRatio = goal.questions > 0 ? Math.min(1, t.questions / goal.questions) : 0;
        var mRatio = goal.minutes > 0 ? Math.min(1, t.minutes / goal.minutes) : 0;
        // 「题数或分钟数」达标即算达成（取两者的较大比例）
        var ratio = Math.max(qRatio, mRatio);
        return {
            questions: t.questions || 0,
            minutes: t.minutes || 0,
            goal: goal,
            ratio: ratio,
            percent: Math.round(ratio * 100),
            met: ratio >= 1
        };
    }

    function trackAnswer() {
        var all = readJSON(PROGRESS_KEY, {}) || {};
        var key = todayKey();
        var t = all[key] || { questions: 0, minutes: 0 };
        t.questions = (t.questions || 0) + 1;
        var now = Date.now();
        if (t.lastAt) {
            var gap = (now - t.lastAt) / 60000;
            if (gap > 0 && gap <= MAX_MINUTES_PER_ANSWER) {
                t.minutes = Math.round(((t.minutes || 0) + gap) * 10) / 10;
            }
        }
        t.lastAt = now;
        // 只保留最近 14 天
        var keys = Object.keys(all).sort();
        while (keys.length > 14) { delete all[keys.shift()]; }
        all[key] = t;
        writeJSON(PROGRESS_KEY, all);
        checkAchieved();
        return progress();
    }

    /** 达成提醒：每天只提醒一次，走通知中心既有通道。 */
    function checkAchieved() {
        var p = progress();
        if (!p.met) return false;
        var id = NOTIFY_ID_PREFIX + todayKey();
        if (window.HSPCBNotify && typeof HSPCBNotify.notify === 'function') {
            try {
                HSPCBNotify.notify({
                    id: id,
                    title: '今日目标达成',
                    message: '已完成 ' + p.questions + ' 题 / ' + p.minutes + ' 分钟，继续保持。',
                    level: 'info'
                });
            } catch (e) { /* ignore */ }
        }
        return true;
    }

    /** 进度条 HTML（仪表盘顶部用）。 */
    function barHtml() {
        var p = progress();
        var target = p.goal.questions || p.goal.minutes;
        var label = p.goal.questions
            ? '今日目标：' + p.questions + ' / ' + p.goal.questions + ' 题'
            : '今日目标：' + p.minutes + ' / ' + p.goal.minutes + ' 分钟';
        var extra = p.goal.questions && p.goal.minutes
            ? '（' + p.minutes + ' / ' + p.goal.minutes + ' 分钟）'
            : '';
        return '<div class="dg-bar" id="daily-goal-bar">' +
            '<div class="dg-bar-head"><span class="dg-label">' + esc(label) + extra + '</span>' +
            '<span class="dg-percent">' + p.percent + '%</span></div>' +
            '<div class="dg-track"><div class="dg-fill" data-style="width:' + p.percent + '%;"></div></div>' +
            '<div class="dg-settings">' +
            '<label class="dg-field">每日题数 <input type="number" min="0" max="200" id="dg-goal-questions" value="' + p.goal.questions + '"></label>' +
            '<label class="dg-field">分钟数 <input type="number" min="0" max="600" id="dg-goal-minutes" value="' + p.goal.minutes + '"></label>' +
            '<button type="button" class="dg-save" id="dg-goal-save">保存</button>' +
            '</div>' +
            '</div>';
    }

    /** 把进度条挂到仪表盘容器顶部（幂等）。 */
    function mount(container) {
        var host = container || document.getElementById('study-dashboard-app');
        if (!host) return null;
        var old = host.querySelector('#daily-goal-bar');
        if (old) old.remove();
        host.insertAdjacentHTML('afterbegin', barHtml());
        var bar = host.querySelector('#daily-goal-bar');
        var save = bar ? bar.querySelector('#dg-goal-save') : null;
        if (save) {
            save.addEventListener('click', function () {
                var q = bar.querySelector('#dg-goal-questions');
                var m = bar.querySelector('#dg-goal-minutes');
                var okGoal = setGoal({ questions: Number(q ? q.value : 0), minutes: Number(m ? m.value : 0) });
                if (!okGoal) { window.alert('每日目标至少要设置一项（题数或分钟数）'); return; }
                mount(host);
            });
        }
        return bar;
    }

    function bindBus() {
        if (!window.HSPCBBus || typeof HSPCBBus.on !== 'function') return;
        if (window.__hspcbDailyGoalBound) return;
        window.__hspcbDailyGoalBound = true;
        HSPCBBus.on('exam:answered', function () { trackAnswer(); });
    }

    bindBus();

    window.HSPCBDailyGoal = {
        getGoal: getGoal,
        setGoal: setGoal,
        progress: progress,
        trackAnswer: trackAnswer,
        barHtml: barHtml,
        mount: mount
    };
})();
