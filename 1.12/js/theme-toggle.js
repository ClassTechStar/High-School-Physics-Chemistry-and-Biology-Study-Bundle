/* 统一主题切换 · 外置自 index.html 内联脚本（e）；defer，置于 app.js 之前保持执行序 */
/* ---- 统一主题切换（全站唯一入口，浅色 / 深色 / 跟随系统） ----
   T1.1 三态：localStorage 存「模式」（light/dark/auto），data-theme 存「解析值」。
   auto 下系统明暗变化实时跟随（matchMedia change），且不回写模式——
   用户手动 toggle 即脱离 auto（写入解析后的实际值）。 */
(function () {
    'use strict';
    var KEY = 'hspcb_theme', LEGACY = 'hspcb_dark_mode';
    var mql = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

    function systemPrefersDark() { return !!(mql && mql.matches); }

    /* 存储中的模式；非法值一律按 auto（首装跟随系统） */
    function storedMode() {
        var m = null;
        try { m = localStorage.getItem(KEY); } catch (e) { /* 隐私模式 */ }
        return (m === 'light' || m === 'dark' || m === 'auto') ? m : 'auto';
    }

    /* 模式 → 解析值 */
    function resolvedOf(mode) {
        return mode === 'auto' ? (systemPrefersDark() ? 'dark' : 'light') : mode;
    }

    /* 当前生效的实际值（读 DOM，bootstrap 已在渲染前写好） */
    function current() {
        return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    }

    /* 主题按钮 / meta theme-color 同步（DOM 壳更新，两条路径共用） */
    function updateChrome(resolved) {
        var btn = document.getElementById('themeToggle');
        if (btn) {
            btn.textContent = resolved === 'dark' ? '☀️' : '🌙';
            btn.title = resolved === 'dark' ? '切换到亮色模式' : '切换到暗色模式';
            btn.setAttribute('aria-label', btn.title);
            btn.setAttribute('aria-pressed', resolved === 'dark' ? 'true' : 'false');
        }
        var meta = document.querySelector('meta[name="theme-color"]');
        if (meta) meta.setAttribute('content', resolved === 'dark' ? '#0f172a' : '#4f6ef6');
    }

    function emitResolved(resolved) {
        try {
            if (window.HSPCBBus && typeof HSPCBBus.emit === 'function') {
                HSPCBBus.emit('theme:resolved', resolved);
            }
        } catch (e) { /* 总线缺失不阻断主题 */ }
    }

    /* T1.3：切换瞬间挂 .theme-transitioning，颜色属性在 --anim-surface 内
       平滑过渡而不是闪变。300ms 后摘除（transitionend 在隐藏元素上不可靠，
       固定窗口更稳）；prefers-reduced-motion 下 CSS 层直接禁用，挂类无害。 */
    var TRANSITION_CLASS = 'theme-transitioning';
    var transitionTimer = null;
    function withTransition(fn) {
        var root = document.documentElement;
        try { root.classList.add(TRANSITION_CLASS); } catch (e) { /* ignore */ }
        if (transitionTimer) clearTimeout(transitionTimer);
        try { fn(); } finally {
            transitionTimer = setTimeout(function () {
                root.classList.remove(TRANSITION_CLASS);
                transitionTimer = null;
            }, 300);
        }
    }

    /* setTheme 入口：写模式（含 auto）+ 存储同步 + settings 同步。
       animate=false 用于初始化路径（无切换语义，不挂过渡类）。 */
    function apply(mode, animate) {
        var dom = function () {
            var resolved = resolvedOf(mode);
            var root = document.documentElement;
            root.setAttribute('data-theme', resolved);
            root.style.colorScheme = resolved;
            updateChrome(resolved);

            try {
                localStorage.setItem(KEY, mode); /* 存模式本身；auto 就是 auto */
                localStorage.setItem(LEGACY, resolved === 'dark' ? '1' : '0'); /* 旧 key 存解析值 */
            } catch (e) { /* ignore */ }

            // v1.5：同步设置中心的主题偏好，避免 🌙 切换后设置下拉显示旧值
            try {
                if (window.HSPCBProgress && typeof HSPCBProgress.updateSettings === 'function'
                    && HSPCBProgress.getSettings().theme !== mode) {
                    HSPCBProgress.updateSettings(function (s) { s.theme = mode; });
                }
            } catch (e) { /* ignore */ }

            emitResolved(resolved);
        };
        if (animate === false) dom();
        else withTransition(dom);
    }

    /* auto 跟随：只刷 DOM 与 legacy 标记，不回写模式（保持 auto） */
    function applyResolvedOnly() {
        withTransition(function () {
            var resolved = resolvedOf('auto');
            var root = document.documentElement;
            root.setAttribute('data-theme', resolved);
            root.style.colorScheme = resolved;
            updateChrome(resolved);
            try { localStorage.setItem(LEGACY, resolved === 'dark' ? '1' : '0'); } catch (e) { /* ignore */ }
            emitResolved(resolved);
        });
    }

    function onSystemChange() {
        if (storedMode() !== 'auto') return;
        applyResolvedOnly();
    }

    /* 系统主题监听：新 API addEventListener，旧浏览器回退 addListener */
    if (mql) {
        if (typeof mql.addEventListener === 'function') mql.addEventListener('change', onSystemChange);
        else if (typeof mql.addListener === 'function') mql.addListener(onSystemChange);
    }

    /* 安卓壳桥（T10.1）：onConfigurationChanged → evaluateJavascript 调用 */
    window.__hspcbSystemThemeChanged = onSystemChange;

    /* 手动 toggle：写「解析值取反」作为明确选择，脱离 auto */
    window.toggleTheme = function () { apply(current() === 'dark' ? 'light' : 'dark'); };
    window.setTheme = function (mode) { return apply(mode); };
    window.getTheme = current;
    /* T1.1：暴露当前模式（设置中心显示用） */
    window.getThemeMode = storedMode;

    // c / T12：主题切换按钮的内联事件属性改事件委托
    // 原：<button onclick=…toggleTheme…>（内联事件属性，CSP script-src 去掉
    // 'unsafe-inline' 后会被浏览器拦截）。现改为 data-action="toggle-theme" + 文档级委托。
    // window.toggleTheme 保留：外部调用方可能还在用它。
    document.addEventListener('click', function (e) {
        var t = e.target && e.target.closest ? e.target.closest('[data-action="toggle-theme"]') : null;
        if (!t) return;
        window.toggleTheme();
    });

    apply(storedMode(), false); /* 初始化：不挂过渡类 */
})();
