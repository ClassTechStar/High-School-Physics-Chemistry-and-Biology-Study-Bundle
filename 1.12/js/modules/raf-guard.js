// raf-guard.js — 动画帧循环守卫（T5.3，借鉴 Rin-UI #43 页面不可见暂停动画）
//
// 问题：细胞分裂 / 波动光学 / 3D 分子等动画用 requestAnimationFrame 自转，
// 用户切到别的 section 或锁屏时仍然烧 CPU/GPU（移动端掉电快）。
// RAF 在 tab 隐藏时浏览器本来会节流，但「同 tab 内切 section」不会——
// 这是本守卫的主要目标场景。
//
// 纯函数核心：createRafGuard({ isVisible, schedule, cancel })，Node 可单测；
// 浏览器侧 createDomRafGuard() 给默认实现（document.visibilityState +
// document.addEventListener('visibilitychange') + HSPCBBus 'section:hidden'）。
//
// 用法（接入现有动画循环）：
//   var guard = HSPCBRafGuard.create();
//   guard.start(function tick() { draw(); if (playing) guard.schedule(tick); });
//   // 页面不可见时 tick 不再被调度；恢复可见自动续跑（loop 内 playing 仍为真时）

/**
 * 创建帧守卫。
 * @param {object} io
 *   isVisible(): boolean        当前是否应跑动画
 *   schedule(fn): handle        请求下一帧（默认 requestAnimationFrame）
 *   cancel(handle): void        取消未决帧
 *   onVisibilityChange(cb): void 订阅可见性变化（cb(isVisible)）
 */
export function createRafGuard(io) {
    const schedule = io.schedule || ((fn) => requestAnimationFrame(fn));
    const cancel = io.cancel || ((h) => cancelAnimationFrame(h));
    const isVisible = io.isVisible || (() => true);
    const onVisibilityChange = io.onVisibilityChange || (() => {});

    let handle = null;      // 未决帧句柄
    let tick = null;        // 用户的帧回调
    let pausedByGuard = false; // 守卫主动暂停（恢复时需要续跑）

    function fire() {
        handle = null;
        if (!isVisible()) { pausedByGuard = true; return; } // 中途变不可见：本轮止于本帧
        if (tick) tick();
    }

    /** 请求下一帧。不可见时不调度（记为守卫暂停）。 */
    function scheduleNext(fn) {
        tick = fn;
        if (!isVisible()) { pausedByGuard = true; cancelPending(); return; }
        pausedByGuard = false;
        handle = schedule(fire);
    }

    function cancelPending() {
        if (handle != null) { try { cancel(handle); } catch (e) { /* ignore */ } handle = null; }
    }

    /** 可见性恢复：此前被守卫暂停且用户仍在跑 → 续跑下一帧 */
    function onResume() {
        if (pausedByGuard && tick) {
            pausedByGuard = false;
            if (handle == null) handle = schedule(fire);
        }
    }

    onVisibilityChange(function (vis) {
        if (vis) onResume();
        else { if (handle != null) { cancelPending(); pausedByGuard = true; } }
    });

    return {
        /** 同义 scheduleNext（贴 RAF 使用习惯） */
        schedule: scheduleNext,
        /** 主动停掉：不再续跑（用户点了暂停/离开工具页时调用） */
        stop: function () { tick = null; pausedByGuard = false; cancelPending(); },
        /** 当前是否有未决帧 */
        hasPending: function () { return handle != null; },
        /** 是否被守卫暂停 */
        isPausedByGuard: function () { return pausedByGuard; },
    };
}

/**
 * 浏览器默认实现：visibilitychange + HSPCBBus 'section:hidden' 双订阅。
 * 只做订阅，不做取消（页面生命周期等同）。
 */
export function createDomRafGuard(doc, bus) {
    const d = doc || (typeof document !== 'undefined' ? document : null);
    return createRafGuard({
        isVisible: function () { return !d || d.visibilityState !== 'hidden'; },
        onVisibilityChange: function (cb) {
            if (!d) return;
            d.addEventListener('visibilitychange', function () {
                cb(d.visibilityState !== 'hidden');
            });
        },
        schedule: function (fn) { return typeof requestAnimationFrame === 'function' ? requestAnimationFrame(fn) : setTimeout(fn, 16); },
        cancel: function (h) { cancelAnimationFrame(h); },
    });
}

/**
 * section 感知守卫：额外订阅 bus 的 'section:hidden'（离开工具页时暂停）。
 * 与 createDomRafGuard 的差别：同一 tab 内切 section 也触发。
 */
export function createSectionAwareRafGuard(doc, bus) {
    const guard = createDomRafGuard(doc, bus);
    if (bus && typeof bus.on === 'function') {
        try {
            bus.on('section:hidden', function () {
                // 直接复用可见性恢复路径的对称操作：视为不可见一拍
                guard.stop(); // 离开 section 即用户意图停止（恢复由工具页重新 render 发起）
            });
        } catch (e) { /* bus 缺失不阻断 */ }
    }
    return guard;
}
