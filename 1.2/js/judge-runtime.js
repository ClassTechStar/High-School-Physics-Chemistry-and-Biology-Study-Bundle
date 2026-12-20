// judge-runtime.js — 判题内核浏览器桥（v1.12 S0）
//
// 与 Node 端共用同一份实现：动态 import js/modules/judge.js，
// 挂到 window.HSPCBJudge。加载失败（极旧浏览器不支持动态 import）时
// ready 恒为 false、failed 为 true，调用方退回原有自评/字母比对路径，不阻塞页面。
//
// 用法:
//   if (window.HSPCBJudge && HSPCBJudge.ready) {
//       var r = HSPCBJudge.judgeQuestion(q, response);
//   }
//   HSPCBJudge.onReady(function () { /* 模块就绪 */ });
(function () {
    'use strict';

    var core = null;
    var ready = false;
    var failed = false;
    var loading = true;
    var readyFns = [];

    function onReady(fn) {
        if (typeof fn !== 'function') return;
        if (ready || failed) { fn(); return; }
        readyFns.push(fn);
    }

    function flush() {
        loading = false;
        var list = readyFns;
        readyFns = [];
        for (var i = 0; i < list.length; i++) {
            try { list[i](); } catch (e) { console.warn('[judge] onReady 回调异常', e); }
        }
    }

    function boot() {
        try {
            import(new URL('js/modules/judge.js', document.baseURI).href).then(function (m) {
                core = m;
                ready = true;
                flush();
            }).catch(function (e) {
                failed = true;
                console.warn('[judge] 判题内核加载失败，回退到自评路径', e);
                flush();
            });
        } catch (e) {
            failed = true;
            console.warn('[judge] 动态 import 不可用，回退到自评路径', e);
            flush();
        }
    }

    // 立即启动（不等 DOMContentLoaded）：判题发生在用户点击时，模块早已就绪
    boot();

    window.HSPCBJudge = {
        get ready() { return ready; },
        get failed() { return failed; },
        get loading() { return loading; },
        onReady: onReady,
        classifyQuestion: function (q) { return core ? core.classifyQuestion(q) : 'subjective'; },
        isAutoGradable: function (q, kind) { return core ? core.isAutoGradable(q, kind) : false; },
        judgeQuestion: function (q, response) {
            if (!core) return { correct: false, reason: 'not_ready', kind: 'subjective', auto: false };
            return core.judgeQuestion(q, response);
        },
        normalizeAnswer: function (t) { return core ? core.normalizeAnswer(t) : ''; },
        countBlanks: function (t) { return core ? core.countBlanks(t) : 0; },
        describeType: function (k) { return core ? core.describeType(k) : '题目'; },
        QUESTION_TYPES: ['single_choice', 'multiple_choice', 'true_false', 'matching', 'ordering', 'fill', 'subjective']
    };
})();
