// deprecation.js — 旧 API 一次性弃用警告（T5.4，借鉴 Rin-UI #31 deprecated() 日志）
//
// 问题：rename API 后旧调用点无法全量清除（外部书签脚本、安卓桥），
// 报 warning 又会每次调用都刷屏。
//
// 纯函数：warnOnce(key, message, { storage, log, now })——
// 同一 key 只警告第一次（标记写 storage）；Node 单测可注入假 storage/log。

/**
 * @param {string} key    去重键（如 'toggleTheme.global'）
 * @param {string} message 警告文本
 * @param {object} opts
 *   storage: { getItem(k): string|null, setItem(k, v): void }  默认探 window.HSPCBStore
 *   log:     (msg) => void                                    默认 console.warn
 *   prefix:  警告前缀（默认 '[HSPCB][deprecated]'）
 * @returns {boolean} 本次是否真的发出警告（测试断言用）
 */
export function warnOnce(key, message, opts) {
    const o = opts || {};
    const log = o.log || (typeof console !== 'undefined' && console.warn ? console.warn : () => {});
    const storage = o.storage || defaultStorage();
    const namespaced = 'deprecation.warned.' + key;
    try {
        if (storage && typeof storage.getItem === 'function' && storage.getItem(namespaced)) {
            return false; // 已警告过
        }
    } catch (e) { /* 存储异常按未警告处理（多警告一次无害） */ }

    log((o.prefix || '[HSPCB][deprecated] ') + message);

    try {
        if (storage && typeof storage.setItem === 'function') {
            storage.setItem(namespaced, o.now ? String(o.now) : new Date().toISOString());
        }
    } catch (e) { /* 标记写失败：下次会再警告一次，可接受 */ }
    return true;
}

/** 默认存储：window.HSPCBStore 的 localStorage 通道；不可用返回 null（跳过持久化） */
function defaultStorage() {
    try {
        if (typeof window !== 'undefined' && window.HSPCBStore && typeof window.HSPCBStore.get === 'function') {
            // HSPCBStore 接口适配：get(key) / set(key, value)
            return {
                getItem: (k) => {
                    try { return window.HSPCBStore.get(k); } catch (e) { return null; }
                },
                setItem: (k, v) => {
                    try { window.HSPCBStore.set(k, v); } catch (e) { /* ignore */ }
                },
            };
        }
        if (typeof window !== 'undefined' && window.localStorage) {
            return {
                getItem: (k) => window.localStorage.getItem('hspcb.' + k),
                setItem: (k, v) => { try { window.localStorage.setItem('hspcb.' + k, v); } catch (e) { /* ignore */ } },
            };
        }
    } catch (e) { /* ignore */ }
    return null;
}
