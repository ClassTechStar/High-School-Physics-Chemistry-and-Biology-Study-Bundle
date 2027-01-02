// log-ring.js — 环形日志缓冲（T5.2，借鉴 Rin-UI #39 QML 警告环形缓冲）
//
// 问题：错误只进 console.error，打包窗口（安卓 WebView 无控制台）现场不可诊断。
// 本模块提供纯函数环形缓冲：只保留最近 N 条，按时间序，脱敏后导出。
// 浏览器侧由 error-fallback.js / ai-pipeline.js 等调用方接线。

export const LEVELS = Object.freeze({ DEBUG: 'debug', INFO: 'info', WARN: 'warn', ERROR: 'error' });

/** 创建环形缓冲。max 上限（默认 100）；返回独立对象，互不共享。 */
export function createRing(max) {
    return { max: max > 0 ? max : 100, entries: [] };
}

/** 脱敏：URL query 里的 key=/password=/token=/secret= 值打码（保留等号两侧空格） */
export function sanitizeMessage(s) {
    return s
        .replace(/(key|password|token|secret|secretkey|access[_-]?token)(\s*=\s*)[^&\s"']+/gi, '$1$2***')
        .replace(/(Bearer\s+)[A-Za-z0-9._\-]{8,}/g, '$1***');
}

/**
 * 推入一条日志。entry = { level, message, source?, time? }
 * 超限时淘汰最旧（头部）。返回 ring 本身（便于链式）。
 */
export function push(ring, entry) {
    if (!ring || !entry) return ring;
    const e = {
        level: String(entry.level || LEVELS.INFO),
        message: sanitizeMessage(String(entry.message == null ? '' : entry.message)).slice(0, 500),
        source: entry.source ? String(entry.source).slice(0, 120) : undefined,
        time: entry.time instanceof Date
            ? entry.time.toISOString()
            : (typeof entry.time === 'string' ? entry.time : new Date().toISOString()),
    };
    ring.entries.push(e);
    while (ring.entries.length > ring.max) ring.entries.shift();
    return ring;
}

/** 便捷级别封装 */
export function pushError(ring, message, source, time) {
    return push(ring, { level: LEVELS.ERROR, message, source, time });
}
export function pushWarn(ring, message, source, time) {
    return push(ring, { level: LEVELS.WARN, message, source, time });
}

/** 按级别过滤（含该级别及以上：debug<info<warn<error） */
const LEVEL_ORDER = { debug: 0, info: 1, warn: 2, error: 3 };
export function filterLevel(ring, minLevel) {
    const min = LEVEL_ORDER[minLevel] != null ? LEVEL_ORDER[minLevel] : 0;
    return (ring ? ring.entries : []).filter((e) => (LEVEL_ORDER[e.level] != null ? LEVEL_ORDER[e.level] : 0) >= min);
}

/** 导出为多行文本（诊断用）：时间 级别 [源] 消息 */
export function exportText(ring, minLevel) {
    return filterLevel(ring, minLevel)
        .map((e) => e.time + ' ' + e.level.toUpperCase().padEnd(5) + (e.source ? ' [' + e.source + ']' : '') + ' ' + e.message)
        .join('\n');
}

/** 导出为 JSON 安全结构（设置页"诊断导出"下载用） */
export function exportJSON(ring, minLevel) {
    return JSON.stringify({ exported: new Date().toISOString(), max: ring ? ring.max : 0, entries: filterLevel(ring, minLevel) }, null, 2);
}

/** 清空 */
export function clear(ring) {
    if (ring) ring.entries = [];
    return ring;
}
