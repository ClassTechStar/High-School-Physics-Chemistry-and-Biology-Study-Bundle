// capabilities.js — 能力探测单一注册表（T5.1，借鉴 Rin-UI #12 能力矩阵）
//
// 问题：能力探测散落在 share-service.js(43 处)、user-pack.js(23 处)、
// sw-register.js、liquid-glass.js、chem3d.js、speech-service.js——
// 同一能力（如 indexedDB）各写各的 `in`/`typeof` 判断，口径漂移无法审计。
//
// 设计：纯函数核心接收 env（window/navigator 注入），Node 单测可喂假环境；
// 浏览器侧由 capabilities-runtime.js 桥接（与 judge-runtime 同模式）。
// 每项能力返回 true / false / 'unknown'，false 时带原因。
//
// 用法：const caps = await window.HSPCBCaps.get();  // 首次探测后缓存

/**
 * @param {{ window?: object, navigator?: object, location?: object }} env
 * @returns {Record<string, {ok: boolean|'unknown', reason?: string}>}
 */
export function detect(env) {
    const win = (env && env.window) || {};
    const nav = (env && env.navigator) || {};
    const loc = (env && env.location) || {};
    const out = {};

    const has = (obj, key) => obj != null && key in obj;
    const fnOrUndef = (obj, key) => (obj && typeof obj[key] === 'function' ? true : false);

    // 存储
    out.indexedDB = has(win, 'indexedDB')
        ? { ok: true }
        : { ok: false, reason: 'no indexedDB in window' };
    out.serviceWorker = ('serviceWorker' in nav)
        ? { ok: true }
        : { ok: false, reason: 'no serviceWorker in navigator（非安全上下文或老浏览器）' };
    out.localStorage = (() => {
        try {
            if (!has(win, 'localStorage')) return { ok: false, reason: 'no localStorage' };
            const t = '__hspcb_probe__';
            win.localStorage.setItem(t, '1');
            win.localStorage.removeItem(t);
            return { ok: true };
        } catch (e) {
            return { ok: false, reason: 'localStorage 抛错（隐私模式/配额）' };
        }
    })();

    // 分享与外部
    out.webShare = fnOrUndef(nav, 'share')
        ? { ok: true }
        : { ok: false, reason: 'navigator.share 不存在' };
    out.shareTarget = has(nav, 'canShare') && typeof nav.canShare === 'function'
        ? { ok: true }
        : { ok: false, reason: 'navigator.canShare 不存在' };
    out.clipboardWrite = has(nav, 'clipboard') && nav.clipboard && typeof nav.clipboard.writeText === 'function'
        ? { ok: true }
        : { ok: false, reason: 'Clipboard API 不可用' };

    // 多媒体与 3D
    out.speechSynthesis = has(win, 'speechSynthesis')
        ? { ok: true }
        : { ok: false, reason: 'speechSynthesis 不存在' };
    out.webgl = (() => {
        try {
            const c = win.document && win.document.createElement('canvas');
            if (!c || typeof c.getContext !== 'function') return { ok: 'unknown', reason: '无 canvas 探测面' };
            const gl = c.getContext('webgl');
            if (!gl) return { ok: false, reason: 'webgl 上下文获取失败' };
            // 探测上下文必须立即释放：webkit 上 GL 上下文数有限（约 16），
            // 占位会让后续真正渲染（chem3d 分子 3D）建上下文失败——
            // lab.spec.js webkit E2E 真实翻车案例
            const ext = gl.getExtension('WEBGL_lose_context');
            if (ext && typeof ext.loseContext === 'function') ext.loseContext();
            return { ok: true };
        } catch (e) {
            return { ok: 'unknown', reason: String(e && e.message || e).slice(0, 80) };
        }
    })();

    // 加密
    out.webcrypto = (() => {
        try {
            const c = win.crypto || nav.crypto;
            if (c && c.subtle && typeof c.subtle.encrypt === 'function') return { ok: true };
            return { ok: false, reason: 'crypto.subtle 不可用（需安全上下文）' };
        } catch (e) {
            return { ok: false, reason: 'crypto 探测抛错' };
        }
    })();

    // 用户偏好（emulateMedia 可测）
    const mq = (q) => {
        try {
            return win.matchMedia && typeof win.matchMedia === 'function' && win.matchMedia(q).matches;
        } catch {
            return false;
        }
    };
    out.reducedMotion = win.matchMedia ? { ok: mq('(prefers-reduced-motion: reduce)') } : { ok: 'unknown', reason: '无 matchMedia' };
    out.reducedTransparency = win.matchMedia ? { ok: mq('(prefers-reduced-transparency: reduce)') } : { ok: 'unknown', reason: '无 matchMedia' };

    // 网络与设备（只读参考，不作为功能开关的硬依据）
    out.saveData = (() => {
        try {
            const c = nav.connection || nav.mozConnection || nav.webkitConnection;
            if (c && typeof c.saveData === 'boolean') return { ok: c.saveData };
            return { ok: 'unknown', reason: 'Network Information API 不可用' };
        } catch {
            return { ok: 'unknown' };
        }
    })();
    out.effectiveType = (() => {
        try {
            const c = nav.connection || nav.mozConnection || nav.webkitConnection;
            if (c && c.effectiveType) return { ok: c.effectiveType };
            return { ok: 'unknown', reason: 'Network Information API 不可用' };
        } catch {
            return { ok: 'unknown' };
        }
    })();
    out.deviceMemory = typeof nav.deviceMemory === 'number'
        ? { ok: nav.deviceMemory }
        : { ok: 'unknown', reason: 'deviceMemory 不存在' };

    // 其他
    out.notification = has(win, 'Notification') ? { ok: true } : { ok: false, reason: 'Notification 不存在' };
    out.importMaps = (() => {
        try {
            return win.HTMLScriptElement && 'supports' in win.HTMLScriptElement
                && win.HTMLScriptElement.supports('importmap')
                ? { ok: true }
                : { ok: false, reason: 'HTMLScriptElement.supports 无 importmap' };
        } catch {
            return { ok: false, reason: 'importmap 探测抛错' };
        }
    })();

    return out;
}

/** 扁平视图：能力名 → boolean|'unknown'|数值（设置页"能力矩阵"直接渲染用） */
export function flatView(det) {
    const out = {};
    for (const [k, v] of Object.entries(det || {})) out[k] = v && v.ok !== undefined ? v.ok : v;
    return out;
}

/** 诊断导出（T5.2 联动）：不含隐私，只含能力名与结果 */
export function diagnosisLines(det) {
    const out = [];
    for (const [k, v] of Object.entries(det || {})) {
        const val = v && v.ok !== undefined ? v.ok : v;
        const reason = v && v.reason ? ' (' + v.reason + ')' : '';
        out.push(k + ': ' + val + reason);
    }
    return out;
}
