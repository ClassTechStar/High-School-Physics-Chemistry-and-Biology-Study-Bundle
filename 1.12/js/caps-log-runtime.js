// caps-log-runtime.js — capabilities / log-ring 浏览器桥（T5.1 / T5.2）
//
// 与 judge-runtime 同模式：动态 import js/modules/ 纯函数实现，
// 挂 window.HSPCBCaps / window.HSPCBLog。加载失败时 ready=false、
// failed=true，调用方走无日志降级（诊断导出为空），不阻塞页面。
//
// 用法：
//   window.HSPCBCaps.get(function (caps) { ... });        // 异步探测（缓存）
//   window.HSPCBLog.error('msg', 'source');               // 环形日志
//   window.HSPCBLog.exportText();                          // 诊断导出
(function () {
    'use strict';

    /* ── HSPCBCaps：能力探测 ── */
    var capsCore = null;
    var capsCache = null;
    var capsPending = [];
    var capsFailed = false;

    function flushCaps() {
        var fns = capsPending.slice();
        capsPending = [];
        for (var i = 0; i < fns.length; i++) {
            try { fns[i](capsCache); } catch (e) { /* 回调异常不影响其他 */ }
        }
    }

    window.HSPCBCaps = {
        ready: false,
        failed: false,
        /** 异步探测（结果缓存）。cb 接收 detect 结果或 null（加载失败）。 */
        get: function (cb) {
            if (capsCache) { try { cb(capsCache); } catch (e) {} return; }
            if (cb) capsPending.push(cb);
            if (capsFailed) flushCaps();
            if (!capsCore && !capsFailed) {
                try {
                    import('./modules/capabilities.js').then(function (m) {
                        capsCore = m;
                        capsCache = m.detect({
                            window: window,
                            navigator: navigator,
                            location: window.location || {},
                        });
                        window.HSPCBCaps.ready = true;
                        flushCaps();
                    }).catch(function () {
                        capsFailed = true;
                        window.HSPCBCaps.failed = true;
                        flushCaps();
                    });
                } catch (e) {
                    capsFailed = true;
                    window.HSPCBCaps.failed = true;
                    flushCaps();
                }
            }
        },
    };

    /* 能力矩阵 → 诊断行（设置页导出用；模块加载失败时返回占位） */
    window.__hspcbCapsDiagLines = function (caps) {
        if (capsCore && caps) return capsCore.diagnosisLines(caps);
        return ['（能力模块未加载，无法枚举）'];
    };

    /* ── HSPCBLog：环形日志（100 条上限，脱敏导出） ── */
    var logCore = null;
    var ring = null; // 本地兜底环形（logCore 未加载时也保底记录）
    var LOG_MAX = 100;
    function fallbackPush(level, message, source) {
        if (!ring) ring = { max: LOG_MAX, entries: [] };
        var e = {
            level: level,
            message: String(message == null ? '' : message).slice(0, 500),
            source: source ? String(source).slice(0, 120) : undefined,
            time: new Date().toISOString(),
        };
        ring.entries.push(e);
        while (ring.entries.length > LOG_MAX) ring.entries.shift();
    }

    window.HSPCBLog = {
        ready: false,
        failed: false,
        MAX: LOG_MAX,
        error: function (msg, src) {
            if (logCore) logCore.pushError(ring, msg, src);
            else fallbackPush('error', msg, src);
            try { console.error('[HSPCB]', msg); } catch (e) {}
        },
        warn: function (msg, src) {
            if (logCore) logCore.pushWarn(ring, msg, src);
            else fallbackPush('warn', msg, src);
        },
        info: function (msg, src) {
            if (logCore) logCore.push(ring, { level: 'info', message: msg, source: src });
            else fallbackPush('info', msg, src);
        },
        exportText: function () {
            if (logCore && ring) return logCore.exportText(ring, 'info');
            // 兜底导出（未脱敏风险：fallbackPush 不做脱敏，导出前手动跑一遍关键打码）
            return (ring ? ring.entries : []).map(function (e) {
                var m = String(e.message || '')
                    .replace(/(key|password|token|secret)(\s*=\s*)[^&\s"']+/gi, '$1$2***');
                return e.time + ' ' + e.level.toUpperCase() + (e.source ? ' [' + e.source + ']' : '') + ' ' + m;
            }).join('\n');
        },
        exportJSON: function () {
            if (logCore && ring) return logCore.exportJSON(ring, 'info');
            return JSON.stringify({ exported: new Date().toISOString(), max: LOG_MAX, entries: (ring ? ring.entries : []) }, null, 2);
        },
    };

    /* ── HSPCBRafGuard：动画帧守卫（T5.3）——
       visibilitychange 与 section:hidden 时暂停动画循环，恢复自动续跑。
       加载失败时 window.HSPCBRafGuard 为 null，接入点回退原生 RAF（已兜底）。 */
    var guardCore = null;
    try {
        import('./modules/raf-guard.js').then(function (m) {
            guardCore = m;
            var domGuard = m.createSectionAwareRafGuard(document, window.HSPCBBus);
            window.HSPCBRafGuard = {
                ready: true,
                schedule: function (fn) { return domGuard.schedule(fn); },
                stop: function () { domGuard.stop(); },
                hasPending: function () { return domGuard.hasPending(); },
                isPausedByGuard: function () { return domGuard.isPausedByGuard(); },
            };
        }).catch(function () { /* 接入点已兜底回退原生 RAF */ });
    } catch (e) { /* 接入点已兜底回退原生 RAF */ }

    try {
        import('./modules/log-ring.js').then(function (m) {
            logCore = m;
            // 已有兜底记录迁移到核心实现（保持时间序）
            if (ring && ring.entries.length) {
                var old = ring.entries;
                ring = m.createRing(LOG_MAX);
                for (var i = 0; i < old.length; i++) m.push(ring, old[i]);
            } else {
                ring = m.createRing(LOG_MAX);
            }
            window.HSPCBLog.ready = true;
        }).catch(function () {
            window.HSPCBLog.failed = true; // 兜底环形继续工作
        });
    } catch (e) {
        window.HSPCBLog.failed = true;
    }
})();
