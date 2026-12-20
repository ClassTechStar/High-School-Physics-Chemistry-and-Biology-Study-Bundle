// random-challenge.js — 随机挑战（v1.12 S2）
//
// 优化方案 §6.1：一局 10 题，跨科或限科目，离线可用；
// 结算页给出正确率、错的知识点与「一键加入错题本」（错题本由 exam:answered 事件自动收集，
// 这里提供直达入口）。答题区复用 app-exam.js 的渲染（同一套题型 UI），
// 判题走 js/modules/judge.js（与练习页同一份实现）。
//
// 曝光控制：每题在一局内最多出现 DEFAULT_EXPOSURE_CAP 次，
// 跨局按 challenge.exposures 计数，避免同一题反复曝光污染掌握度。

(function () {
    'use strict';

    var EXPOSURE_KEY = 'challenge.exposures';
    var STATS_KEY = 'challenge.stats';
    var DEFAULT_COUNT = 10;

    var state = {
        questions: [],
        index: 0,
        results: [],
        answered: false,
        subject: 'all',
        started: false
    };

    // 抽题内核是 ESM 纯函数（js/modules/challenge-picker.js），动态 import 一份共用
    var picker = null;
    function ensurePicker() {
        if (picker) return Promise.resolve(picker);
        try {
            return import(new URL('js/modules/challenge-picker.js', document.baseURI).href)
                .then(function (m) { picker = m; window.HSPCBPicker = m; return m; })
                .catch(function (e) { console.warn('[challenge] 抽题内核加载失败', e); return null; });
        } catch (e) { return Promise.resolve(null); }
    }

    function esc(s) {
        if (window.CommonUtils && CommonUtils.escapeHtml) return CommonUtils.escapeHtml(s);
        return String(s == null ? '' : s);
    }

    function store() {
        return window.HSPCBStore || null;
    }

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

    function exposures() {
        var o = readJSON(EXPOSURE_KEY, {});
        return (o && typeof o === 'object') ? o : {};
    }

    function bumpExposure(id) {
        var o = exposures();
        o[id] = (o[id] || 0) + 1;
        // 只保留最近 200 条，避免存储无限增长
        var keys = Object.keys(o);
        if (keys.length > 200) {
            keys.sort(function (a, b) { return o[b] - o[a]; });
            for (var i = 200; i < keys.length; i++) delete o[keys[i]];
        }
        writeJSON(EXPOSURE_KEY, o);
    }

    function masteryRecords() {
        return readJSON('mastery.records', {}) || {};
    }

    // 抽题：跨科或限科目，只抽可自动判分的题型，按薄弱知识点加权
    function buildRound(subject, count) {
        return ensurePicker().then(function (pk) {
            if (!pk) return [];
            return buildRoundWith(pk, subject, count);
        });
    }

    function buildRoundWith(pk, subject, count) {
        if (!window.examPracticeSystem) return [];
        var all = examPracticeSystem.getAllExams(subject || 'all');
        var kinds = [];
        var core = (window.HSPCBJudge && HSPCBJudge.ready) ? HSPCBJudge : null;
        var candidates = all.map(function (q) {
            var kind = core ? core.classifyQuestion(q) : (Array.isArray(q.options) && q.options.length >= 2 ? 'single_choice' : 'subjective');
            kinds.push(kind);
            return {
                id: q.id,
                kind: kind,
                subject: q.subject,
                knowledgePoints: q.knowledgePoints || [],
                ref: q
            };
        });
        var picked = pk.pickChallenge(candidates, {
            count: count || DEFAULT_COUNT,
            weights: pk.weaknessWeights(masteryRecords()),
            exposures: exposures()
        });
        return picked.map(function (p) { return p.ref; });
    }

    function render(container) {
        var host = container || document.getElementById('random-challenge-app');
        if (!host) return;
        if (!state.started) {
            host.innerHTML = startHtml();
            bindStart(host);
            return;
        }
        if (state.index >= state.questions.length) {
            host.innerHTML = summaryHtml();
            bindSummary(host);
            return;
        }
        host.innerHTML = questionHtml();
        bindQuestion(host);
    }

    function startHtml() {
        return '<div class="rc-panel">' +
            '<h3>🎯 随机挑战</h3>' +
            '<p class="rc-hint">一局 10 题，只抽能自动判分的题型（选择 / 多选 / 判断 / 匹配 / 排序），' +
            '并按你的薄弱知识点加权。离线也能玩。</p>' +
            '<div class="rc-actions">' +
            '<label class="rc-field">范围 ' +
            '<select id="rc-subject" aria-label="随机挑战范围">' +
            '<option value="all">跨科</option>' +
            '<option value="physics">物理</option>' +
            '<option value="chemistry">化学</option>' +
            '<option value="biology">生物</option>' +
            '<option value="math">数学</option>' +
            '<option value="chinese">语文</option>' +
            '<option value="english">英语</option>' +
            '</select></label>' +
            '<label class="rc-field">题量 ' +
            '<select id="rc-count" aria-label="随机挑战题量">' +
            '<option value="5">5 题</option>' +
            '<option value="10" selected>10 题</option>' +
            '<option value="15">15 题</option>' +
            '</select></label>' +
            '<button type="button" class="btn-start-exam" id="rc-start">开始挑战</button>' +
            '</div>' +
            '<div class="rc-summary" id="rc-hist"></div>' +
            '</div>';
    }

    function questionHtml() {
        var exam = state.questions[state.index];
        var total = state.questions.length;
        var pct = total ? Math.round((state.index / total) * 100) : 0;
        var passage = exam.passage
            ? '<div class="question-passage-box"><h4>📄 阅读材料</h4><div class="passage-content">' +
              esc(exam.passage).replace(/\n/g, '<br>') + '</div></div>'
            : '';
        return '<div class="rc-panel">' +
            '<div class="rc-head">' +
            '<div class="rc-progress" data-style="width:100%;height:6px;background:#e2e8f0;border-radius:4px;overflow:hidden;">' +
            '<div class="rc-progress-bar" data-style="width:' + pct + '%;height:100%;background:#4f6ef6;transition:width .3s;"></div></div>' +
            '<span class="rc-count">第 ' + (state.index + 1) + ' / ' + total + ' 题</span>' +
            '</div>' +
            '<div class="question-box"><h4>📋 题目内容</h4>' +
            '<p class="question-text">' + esc(exam.question).replace(/\n/g, '<br>') + '</p></div>' +
            passage +
            '<div id="rc-answer-area">' + answerAreaHtml(exam) + '</div>' +
            '<div class="rc-actions"><button type="button" class="btn-submit-answer" id="rc-submit">✅ 提交答案</button></div>' +
            '<div id="rc-result"></div>' +
            '</div>';
    }

    function answerAreaHtml(exam) {
        if (!window.examPracticeSystem) return '';
        var kind = (window.HSPCBJudge && HSPCBJudge.ready)
            ? HSPCBJudge.classifyQuestion(exam)
            : (examPracticeSystem._choices(exam).length >= 2 ? 'single_choice' : 'subjective');
        var subjKind = examPracticeSystem._subjectiveKind(exam);
        var ctx = {
            choices: examPracticeSystem._choices(exam),
            subjKind: subjKind,
            KIND_LABEL: { essay: '写作作答', correct: '改写作答', multi_blank: '多空填写', fill: '填空作答' },
            KIND_HINT: {
                essay: '本题为主观写作题，提交后对照参考答案自行复盘评分。',
                correct: '本题需找出并改正错误，请逐条写出修改结果。',
                multi_blank: '本题含多个得分点，可用分号或换行分隔作答。',
                fill: '请直接填写答案。'
            },
            ANSWER_PLACEHOLDER: {
                essay: '在此输入你的作文（支持多行）…',
                correct: '例如：them -> it；that -> what',
                multi_blank: '多个答案请用分号分隔，如：H2O；2H2+O2',
                fill: '在此输入答案…'
            }
        };
        return examPracticeSystem._answerAreaHtml(exam, kind, ctx);
    }

    function summaryHtml() {
        var total = state.results.length;
        var correct = 0;
        var wrongKp = {};
        for (var i = 0; i < state.results.length; i++) {
            var r = state.results[i];
            if (r.correct) correct += 1;
            else {
                var kps = r.knowledgePoints || [];
                for (var j = 0; j < kps.length; j++) wrongKp[kps[j]] = (wrongKp[kps[j]] || 0) + 1;
            }
        }
        var rate = total ? Math.round((correct / total) * 100) : 0;
        var kpNames = Object.keys(wrongKp).sort(function (a, b) { return wrongKp[b] - wrongKp[a]; });
        var kpHtml = kpNames.length
            ? '<div class="rc-kp-list">' + kpNames.slice(0, 12).map(function (k) {
                return '<span class="rc-kp">' + esc(k) + ' ×' + wrongKp[k] + '</span>';
            }).join('') + '</div>'
            : '<p class="rc-hint">本局没有错题，全部答对！</p>';
        return '<div class="rc-panel rc-summary-panel">' +
            '<h3>🎯 本局结算</h3>' +
            '<div class="rc-scores">' +
            '<div class="rc-score"><b>' + rate + '%</b><span>正确率</span></div>' +
            '<div class="rc-score"><b>' + correct + ' / ' + total + '</b><span>答对题数</span></div>' +
            '</div>' +
            '<h4>本局错题涉及的知识点</h4>' + kpHtml +
            '<p class="rc-hint">📥 答错的题已自动进入错题本（按考点归类，SM-2 排期复习）。</p>' +
            '<div class="rc-actions">' +
            '<button type="button" class="btn-start-exam" id="rc-again">再来一局</button>' +
            '<button type="button" class="btn-goto-notebook" data-call="examPracticeSystem.openErrorNotebook">查看错题本</button>' +
            '</div>' +
            '</div>';
    }

    function bindStart(host) {
        var btn = host.querySelector('#rc-start');
        if (!btn) return;
        btn.addEventListener('click', function () {
            var subjectEl = host.querySelector('#rc-subject');
            var countEl = host.querySelector('#rc-count');
            state.subject = subjectEl ? subjectEl.value : 'all';
            var count = countEl ? Number(countEl.value) : DEFAULT_COUNT;
            var prepare = window.examPracticeSystem && examPracticeSystem.ensureLoaded
                ? examPracticeSystem.ensureLoaded()
                : Promise.resolve();
            prepare.then(function () {
                return buildRound(state.subject, count);
            }).then(function (questions) {
                state.questions = questions;
                state.index = 0;
                state.results = [];
                state.answered = false;
                state.started = true;
                render(host);
            });
        });
        var hist = host.querySelector('#rc-hist');
        var st = readJSON(STATS_KEY, null);
        if (hist && st && st.rounds) {
            hist.innerHTML = '<p class="rc-hint">已挑战 ' + st.rounds + ' 局，累计答对 ' +
                (st.correct || 0) + ' / ' + (st.total || 0) + ' 题。</p>';
        }
    }

    function bindQuestion(host) {
        var exam = state.questions[state.index];
        if (window.examPracticeSystem && examPracticeSystem._wireAnswerInteractions) {
            examPracticeSystem._wireAnswerInteractions(exam, (window.HSPCBJudge && HSPCBJudge.ready)
                ? HSPCBJudge.classifyQuestion(exam)
                : 'single_choice');
        }
        var submit = host.querySelector('#rc-submit');
        if (submit) submit.addEventListener('click', function () { doSubmit(host); });
    }

    function collectResponse(exam, kind) {
        var area = document.getElementById('rc-answer-area');
        if (!area) return null;
        if (kind === 'single_choice') {
            var sel = area.querySelector('input[name="exam-answer"]:checked');
            return sel ? sel.value : null;
        }
        if (kind === 'multiple_choice') {
            return Array.prototype.slice.call(
                area.querySelectorAll('input[name="exam-answer-multi"]:checked')
            ).map(function (el) { return el.value; });
        }
        if (kind === 'true_false') {
            var box = area.querySelector('.hspcb-tf-options');
            return box && box.dataset.picked ? (box.dataset.picked === 'true') : null;
        }
        if (kind === 'matching') {
            var st = window.examPracticeSystem ? examPracticeSystem._matchState : null;
            if (!st || !st.pairs) return null;
            var selects = area.querySelectorAll('.hspcb-match-select');
            var resp = [];
            for (var i = 0; i < st.pairs.length; i++) {
                var s = selects[i];
                if (!s || s.value === '') return null;
                resp.push([st.pairs[i][0], st.rights[Number(s.value)]]);
            }
            return resp;
        }
        if (kind === 'ordering') {
            var list = area.querySelector('.hspcb-order-list');
            if (!list) return null;
            var items = list.querySelectorAll('.hspcb-order-item');
            var seq = [];
            for (var j = 0; j < items.length; j++) seq.push(Number(items[j].dataset.itemIndex));
            return seq;
        }
        return null;
    }

    function doSubmit(host) {
        if (state.answered) return;
        var exam = state.questions[state.index];
        var core = (window.HSPCBJudge && HSPCBJudge.ready) ? HSPCBJudge : null;
        var kind = core ? core.classifyQuestion(exam) : 'single_choice';
        var response = collectResponse(exam, kind);
        var empty = response === null || response === '' ||
            (Array.isArray(response) && !response.length);
        if (empty) {
            window.alert('请先作答！');
            return;
        }
        state.answered = true;
        var judged = core
            ? core.judgeQuestion(exam, response)
            : { correct: false, expected: exam.answer, received: response };

        // 走 app-exam 的记账路径：统计 + exam:answered 事件（掌握度 / 错题本）
        if (window.examPracticeSystem) {
            examPracticeSystem.submitAnswer(exam.id, Array.isArray(response) ? response.join(',') : String(response), {
                isCorrect: judged.correct,
                pending: false,
                source: 'random-challenge'
            });
        }
        bumpExposure(exam.id);
        state.results.push({
            id: exam.id,
            correct: !!judged.correct,
            knowledgePoints: exam.knowledgePoints || []
        });

        var out = host.querySelector('#rc-result');
        if (out) {
            out.innerHTML = feedbackHtml(exam, judged, response);
            out.style.display = 'block';
            var next = out.querySelector('#rc-next');
            if (next) {
                next.addEventListener('click', function () {
                    state.index += 1;
                    state.answered = false;
                    render(host);
                });
            }
        }
        var submit = host.querySelector('#rc-submit');
        if (submit) submit.disabled = true;
        saveStats();
    }

    function feedbackHtml(exam, judged, response) {
        var isCorrect = !!judged.correct;
        var received = Array.isArray(response)
            ? response.map(function (r) { return Array.isArray(r) ? r.join('→') : r; }).join('；')
            : String(response);
        var expected = judged.expected;
        if (Array.isArray(expected)) {
            expected = expected.map(function (r) { return Array.isArray(r) ? r.join('→') : r; }).join('；');
        }
        return '<div class="result-box ' + (isCorrect ? 'correct' : 'wrong') + '">' +
            '<div class="result-icon">' + (isCorrect ? '🎉 回答正确！' : '❌ 回答错误') + '</div>' +
            '<div class="result-details">' +
            '<p>你的答案：<strong>' + esc(received) + '</strong></p>' +
            '<p>正确答案：<strong>' + esc(expected == null ? exam.answer : expected) + '</strong></p>' +
            '</div>' +
            '<div class="rc-analysis"><b>解析：</b>' + esc(exam.analysis || '').replace(/\n/g, '<br>') + '</div>' +
            '<button type="button" class="btn-submit-answer btn-hard" id="rc-next">继续 →</button>' +
            '</div>';
    }

    function saveStats() {
        var st = readJSON(STATS_KEY, { rounds: 0, total: 0, correct: 0 });
        st.rounds = (st.rounds || 0) + 1;
        st.total = (st.total || 0) + state.results.length;
        for (var i = 0; i < state.results.length; i++) {
            if (state.results[i].correct) st.correct = (st.correct || 0) + 1;
        }
        writeJSON(STATS_KEY, st);
    }

    function bindSummary(host) {
        var again = host.querySelector('#rc-again');
        if (!again) return;
        again.addEventListener('click', function () {
            state.started = false;
            state.questions = [];
            state.results = [];
            state.index = 0;
            render(host);
        });
    }

    /** 对外入口：由导航路由调用。 */
    function open(subject) {
        state.subject = subject || 'all';
        state.started = false;
        state.questions = [];
        state.results = [];
        state.index = 0;
        var host = document.getElementById('random-challenge-app');
        if (host) {
            host.innerHTML = '';
            render(host);
        }
        return host;
    }

    window.HSPCBRandomChallenge = {
        open: open,
        render: render,
        start: function (subject, count) {
            state.subject = subject || 'all';
            var prepare = window.examPracticeSystem && examPracticeSystem.ensureLoaded
                ? examPracticeSystem.ensureLoaded()
                : Promise.resolve();
            return prepare.then(function () {
                return buildRound(state.subject, count || DEFAULT_COUNT);
            }).then(function (questions) {
                state.questions = questions;
                state.index = 0;
                state.results = [];
                state.answered = false;
                state.started = true;
                render();
                return state.questions.length;
            });
        },
        state: state
    };
})();
