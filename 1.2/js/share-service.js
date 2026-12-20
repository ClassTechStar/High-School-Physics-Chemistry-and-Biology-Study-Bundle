// share-service.js — 分享出 / 分享入（v1.12 S4）
//
// 职责：
//   出：HSPCBShare.shareOut({ title, text, url })
//       优先 navigator.share()；浏览器不支持（或被拒绝）时降级复制到剪贴板，
//       并给用户可见提示「链接已复制」。任何异常都不外抛。
//   入：HSPCBShare.initShareTarget()
//       冷启动 = 启动 URL 携带的分享参数（?share_text= / ?text= / #... ）；
//       热启动 = window 的 'share' 事件（Web Share Target 规范）。
//       两条路径汇到同一个 handleIncoming()，统一广播
//       HSPCBBus.emit('share:received', { text, title, url, kind, source })。
//
// 参数归一化 / 长度裁剪 / URL 协议白名单放在 js/modules/share-params.js
// （ESM 纯函数，Node 单测与浏览器共用同一份），本文件只做浏览器侧接线。
//
// ── 安全 ─────────────────────────────────────────────────────
// 分享进来的文本是**不可信输入**：本文件不把收到的文本写进 innerHTML、
// 不 eval、不当脚本执行；收到的链接只接受 http/https 绝对 URL。
// 渲染方在插入 DOM 前必须用 window.CommonUtils.escapeHtml()
// （本文件另提供 HSPCBShare.escapeText 转发到该权威实现）。
//
// ── 与「我的题包」的契约 ─────────────────────────────────────
// 本模块只负责「收到 + 广播」，不认识题包业务：
//   HSPCBBus.on('share:received', function (payload) { ... })
// payload = { text, title, url, kind, source }
//   kind   : 'text' | 'url' | 'file'
//   source : 'share-target' | 'web-share' | 'android-intent' | 'url-query'
(function () {
    'use strict';

    var core = null;            // js/modules/share-params.js 的导出
    var ready = false;
    var readyFns = [];
    var inited = false;
    var lastReceived = null;
    var initialSources = null;  // 脚本执行时抓到的启动 URL 原文（早于任何 URL 改写）
    var rawInitial = null;      // 归一化前的启动参数（内核就绪后解析）

    /* ─────────────────── ESM 内核加载（与 judge-runtime.js 同模式） ─────────────────── */

    function flushReady() {
        var list = readyFns;
        readyFns = [];
        for (var i = 0; i < list.length; i++) {
            try { list[i](); } catch (e) { console.warn('[share] onReady 回调异常', e); }
        }
    }

    function bootCore() {
        try {
            import(new URL('js/modules/share-params.js', document.baseURI).href).then(function (m) {
                core = m;
                ready = true;
                flushReady();
            }).catch(function (e) {
                console.warn('[share] 参数归一化模块加载失败，分享入不可用：', e);
            });
        } catch (e) {
            console.warn('[share] 动态 import 不可用，分享入不可用：', e);
        }
    }

    function onReady(fn) {
        if (typeof fn !== 'function') return;
        if (ready) { fn(); return; }
        readyFns.push(fn);
    }

    /* ───────────────────────────── 工具 ───────────────────────────── */

    /** 转发到权威转义实现（common-utils.js），不另立一份转义逻辑；缺失时失败关闭。 */
    function escapeText(str) {
        try {
            if (window.CommonUtils && typeof window.CommonUtils.escapeHtml === 'function') {
                return window.CommonUtils.escapeHtml(str);
            }
        } catch (e) { /* ignore */ }
        return '';
    }

    /** 应用内提示：优先走通知中心（toast），不可用时退回 alert。 */
    function notify(message, level) {
        var text = String(message == null ? '' : message);
        try {
            if (window.HSPCBNotify && typeof window.HSPCBNotify.notify === 'function') {
                var r = window.HSPCBNotify.notify({
                    id: 'share.' + Date.now(),
                    level: level || 'info',
                    title: '分享',
                    message: text
                });
                if (r && r.ok) return true;
            }
        } catch (e) { /* ignore */ }
        try {
            if (typeof alert === 'function') { alert(text); return true; }
        } catch (e2) { /* ignore */ }
        return false;
    }

    /**
     * 链接白名单：内核就绪时用 share-params.js 的完整校验，
     * 未就绪时用协议白名单兜底（只放行 http/https 绝对 URL）。
     */
    function isShareableUrl(url) {
        var s = String(url == null ? '' : url).trim();
        if (!s) return false;
        if (core) return core.isValidUrl(s);
        return /^https?:\/\//i.test(s);
    }

    /** 组装可分享的载荷（去空白字段，链接过白名单）。 */
    function normalizeOutgoing(payload) {
        var p = payload && typeof payload === 'object' ? payload : {};
        var out = { title: '', text: '', url: '' };
        if (p.title != null) out.title = String(p.title);
        if (p.text != null) out.text = String(p.text);
        if (p.url != null) out.url = String(p.url).trim();
        if (out.url && !isShareableUrl(out.url)) out.url = '';
        return out;
    }

    /** 复制时写入剪贴板的完整文本。 */
    function composeShareText(data) {
        var parts = [];
        if (data.title) parts.push(data.title);
        if (data.text) parts.push(data.text);
        if (data.url) parts.push(data.url);
        return parts.join('\n');
    }

    /** 只保留非空字段的分享载荷（navigator.canShare 对空串字段敏感）。 */
    function buildShareData(data) {
        var out = {};
        if (data.title) out.title = data.title;
        if (data.text) out.text = data.text;
        if (data.url) out.url = data.url;
        return out;
    }

    /** 浏览器是否支持 Web Share。 */
    function canWebShare(shareData) {
        try {
            if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') return false;
            if (typeof navigator.canShare === 'function') {
                if (!navigator.canShare(shareData)) return false;
            }
            return true;
        } catch (e) {
            return false;
        }
    }

    /** execCommand 降级复制（老浏览器 / 非安全上下文）。 */
    function execCopy(text) {
        try {
            if (typeof document === 'undefined' || !document.body) return false;
            var ta = document.createElement('textarea');
            ta.value = text;
            ta.setAttribute('readonly', 'readonly');
            ta.style.setProperty('position', 'fixed');
            ta.style.setProperty('left', '-9999px');
            ta.style.setProperty('top', '0');
            document.body.appendChild(ta);
            ta.select();
            var ok = false;
            try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
            if (ta.parentNode) ta.parentNode.removeChild(ta);
            return !!ok;
        } catch (e) {
            return false;
        }
    }

    /** 剪贴板写入：Clipboard API 优先，失败再退 execCommand。 */
    function writeClipboard(text) {
        try {
            if (typeof navigator !== 'undefined' && navigator.clipboard
                && typeof navigator.clipboard.writeText === 'function') {
                return navigator.clipboard.writeText(text).then(function () {
                    return true;
                }).catch(function () {
                    return execCopy(text);
                });
            }
        } catch (e) { /* 落到 execCommand */ }
        return Promise.resolve(execCopy(text));
    }

    /** 复制降级：写入剪贴板并给用户可见提示。 */
    function copyFallback(data) {
        var text = composeShareText(data);
        var message = data.url ? '链接已复制' : '内容已复制';
        return writeClipboard(text).then(function (ok) {
            if (!ok) {
                notify('复制失败，请手动复制', 'error');
                return { ok: false, reason: 'copy-failed', method: 'copy', message: message };
            }
            var shown = notify(message, 'info');
            return { ok: true, reason: '', method: 'copy', message: message, notified: shown };
        });
    }

    /* ─────────────────────────── 分享出 ─────────────────────────── */

    /**
     * 分享出。payload = { title, text, url }。
     * 返回 Promise<{ ok, method, message?, reason?, notified? }>，永不 reject、永不抛错。
     * method: 'share'（系统分享面板）/ 'copy'（剪贴板降级）/ 'none'（无内容可分享）
     */
    function shareOut(payload) {
        try {
            var data = normalizeOutgoing(payload);
            if (!data.text && !data.url) {
                notify('没有可分享的内容', 'warn');
                return Promise.resolve({ ok: false, reason: 'empty', method: 'none', message: '没有可分享的内容' });
            }
            var shareData = buildShareData(data);
            if (!canWebShare(shareData)) return copyFallback(data);
            return navigator.share(shareData).then(function () {
                return { ok: true, reason: '', method: 'share', message: '已呼出系统分享' };
            }).catch(function (err) {
                // 用户主动取消不做复制降级；其余错误（如无权限）走复制
                if (err && err.name === 'AbortError') {
                    return { ok: false, reason: 'cancelled', method: 'share', message: '已取消分享' };
                }
                return copyFallback(data);
            });
        } catch (e) {
            return copyFallback(normalizeOutgoing(payload));
        }
    }

    /** 分享当前页面（深链 / 讲义 / 挑战结算的通用入口）。 */
    function shareCurrent(extra) {
        var p = extra && typeof extra === 'object' ? extra : {};
        var payload = {
            title: p.title || (typeof document !== 'undefined' ? document.title : ''),
            text: p.text || '',
            url: p.url || (typeof location !== 'undefined' ? location.href : '')
        };
        return shareOut(payload);
    }

    /* ─────────────────────────── 分享入 ─────────────────────────── */

    /**
     * 抓取启动 URL 原文（脚本执行时调用，早于任何脚本改写 URL）。
     * 只存字符串，不在此处解析 —— 归一化内核是异步加载的，解析要等 onReady。
     */
    function captureLocationSources() {
        try {
            if (typeof location === 'undefined') return null;
            return { search: location.search || '', hash: location.hash || '' };
        } catch (e) {
            return null;
        }
    }

    /** 解析启动 URL 原文为 { raw, source }；无分享参数时返回 null。 */
    function parseLocationSources(sources) {
        if (!core || !sources) return null;
        var out = {};
        var found = false;

        if (sources.search) {
            var raw = core.parseQuery(sources.search);
            var keys = Object.keys(raw);
            for (var i = 0; i < keys.length; i++) {
                out[keys[i]] = raw[keys[i]];
                found = true;
            }
        }

        // hash 形态：#text=... / #/path?text=...
        if (sources.hash) {
            var h = sources.hash.charAt(0) === '#' ? sources.hash.slice(1) : sources.hash;
            var qAt = h.indexOf('?');
            var hashQuery = qAt >= 0 ? h.slice(qAt + 1) : h;
            if (hashQuery.indexOf('=') >= 0) {
                var rawHash = core.parseQuery(hashQuery);
                var hkeys = Object.keys(rawHash);
                for (var j = 0; j < hkeys.length; j++) {
                    if (out[hkeys[j]] === undefined) out[hkeys[j]] = rawHash[hkeys[j]];
                    found = true;
                }
            }
        }

        if (!found) return null;
        return { raw: out, source: detectSource(out) };
    }

    /**
     * 来源判定：出现 manifest share_target.params 声明的标准参数名 → 'share-target'；
     * 只出现别名（share_text / msg / content / subject / u 等）→ 'url-query'
     * （安卓壳「分享 → 打开网页 URL 带参」走这条）。
     */
    function detectSource(raw) {
        var standard = core ? core.STANDARD_PARAMS : ['title', 'text', 'url'];
        for (var i = 0; i < standard.length; i++) {
            var v = raw[standard[i]];
            if (v != null && String(v).trim()) return 'share-target';
        }
        return 'url-query';
    }

    /**
     * 统一入口：两条路径（冷启动 URL 参数 / 热启动 share 事件）都走这里。
     * shareData = { title, text, url, files? }；source 见文件头契约。
     * 返回广播出去的 payload；无有效内容时返回 null（不发事件）。
     * 依赖参数归一化内核：调用前请确认 HSPCBShare.ready（可用 onReady 等待）。
     */
    function handleIncoming(shareData, source) {
        if (!core) return null;
        var raw = shareData && typeof shareData === 'object' ? shareData : {};
        var normalized = core.normalizeParams(raw);
        var clamped = core.clampPayload(normalized);
        var files = raw.files || null;

        if (!core.hasContent({ text: clamped.text, url: clamped.url, files: files })) return null;

        var payload = {
            text: clamped.text,
            title: clamped.title,
            url: clamped.url,
            kind: core.detectKind({ title: clamped.title, text: clamped.text, url: clamped.url, files: files }),
            source: source || 'url-query'
        };

        if (clamped.truncated.text) {
            console.warn('[share] 分享文本超过 ' + core.MAX_TEXT_LENGTH + ' 字符，已截断');
        }

        lastReceived = payload;
        try {
            if (window.HSPCBBus && typeof window.HSPCBBus.emit === 'function') {
                window.HSPCBBus.emit('share:received', payload);
            }
        } catch (e) {
            console.warn('[share] 广播 share:received 失败：', e);
        }
        return payload;
    }

    /** 从 share 事件对象里抽出 ShareData（不同浏览器给的形状不完全一样）。 */
    function extractShareData(ev) {
        if (!ev || typeof ev !== 'object') return {};
        var d = ev.data || ev.detail || ev.target || ev;
        if (!d || typeof d !== 'object') return {};
        var out = {};
        if (d.title != null) out.title = d.title;
        if (d.text != null) out.text = d.text;
        if (d.url != null) out.url = d.url;
        if (d.files != null) out.files = d.files;
        return out;
    }

    /** 跳到站内工具页（父会话接线后即可用；navigateToolPage 不在时不报错）。 */
    function gotoTool(tool) {
        if (!tool) return;
        var attempt = function () {
            try {
                if (typeof window.navigateToolPage === 'function') {
                    window.navigateToolPage(tool);
                    return true;
                }
            } catch (e) { /* ignore */ }
            return false;
        };
        if (attempt()) return;
        setTimeout(function () {
            if (!attempt()) setTimeout(attempt, 400);
        }, 120);
    }

    /** 分享落地后跳到 ?tool= 指定的工具页（分享目标 action = index.html?tool=user-pack）。 */
    function gotoToolFromLocation() {
        try {
            if (typeof location === 'undefined' || !core) return;
            var raw = core.parseQuery(location.search || '');
            var tool = raw.tool || raw.goto_tool;
            if (tool) gotoTool(String(tool));
        } catch (e) { /* ignore */ }
    }

    /**
     * 初始化分享入（冷/热双路径）。幂等，重复调用只生效一次。
     * 页面加载时自动调用一次，父会话也可手动调用。
     */
    function initShareTarget() {
        if (inited) return false;
        inited = true;

        // 热启动：应用已打开时收到分享（Web Share Target 规范）
        try {
            if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
                window.addEventListener('share', function (ev) {
                    var data = extractShareData(ev);
                    var payload = handleIncoming(data, 'web-share');
                    if (payload) gotoToolFromLocation();
                });
            }
        } catch (e) { /* ignore */ }

        // 冷启动：启动 URL 携带的分享参数（等内核就绪后解析）
        onReady(function () {
            rawInitial = parseLocationSources(initialSources);
            if (rawInitial) {
                var payload = handleIncoming(rawInitial.raw, rawInitial.source);
                if (payload) gotoToolFromLocation();
            }
        });

        return true;
    }

    /* ─────────────────────────── 启动 ─────────────────────────── */

    // 先把启动 URL 原文抓下来（此时 ESM 内核还没加载完，解析推迟到 onReady）
    initialSources = captureLocationSources();

    bootCore();

    // 冷启动必须在 DOMContentLoaded 之后再广播：订阅方（我的题包）也是 defer 脚本，
    // 先跑完才能保证订阅已就位。
    function boot() {
        initShareTarget();
    }
    if (typeof document !== 'undefined') {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', boot);
        } else {
            boot();
        }
    }

    window.HSPCBShare = {
        get ready() { return ready; },
        onReady: onReady,
        shareOut: shareOut,
        shareCurrent: shareCurrent,
        initShareTarget: initShareTarget,
        handleIncoming: handleIncoming,
        escapeText: escapeText,
        aliasNames: function () { return core ? core.aliasNames() : []; },
        get lastReceived() { return lastReceived; },
        version: '1.0'
    };
})();
