// share-params.js — 分享参数归一化与安全裁剪（v1.12 S4，ESM 纯函数）
//
// 单一来源：浏览器端 js/share-service.js 动态 import 本模块；Node 端
// scripts/test-share-service.mjs 与 scripts/check-share-target.mjs 直接 import
// 同一份文件，避免「manifest 声明的参数名」与「运行时认识的参数名」两套实现漂移。
// 本文件不碰 DOM、不碰存储，可在 Node 下直接单测。
//
// ── 为什么需要归一化 ─────────────────────────────────────────
// 分享参数名各家不统一：
//   Web Share Target（manifest share_target.params）→ title / text / url
//   安卓壳「分享 → 打开网页 URL 带参」               → share_title / share_text / share_url
//   聊天软件「复制链接」习惯                         → subject / msg / content / u
// 统一折算成 { title, text, url }，优先级 = 规范名排最前。
//
// ── 安全边界 ─────────────────────────────────────────────────
// 分享进来的文本是**不可信输入**：本模块只做长度裁剪与 URL 协议白名单，
// 不解析 HTML、不执行任何代码；进 DOM 前的转义由渲染方用
// window.CommonUtils.escapeHtml() 完成（js/share-service.js 另提供 escapeText 转发）。

/** 分享文本长度上限（超出截断）。 */
export var MAX_TEXT_LENGTH = 20000;

/** 分享标题长度上限。 */
export var MAX_TITLE_LENGTH = 200;

/** 分享链接长度上限。 */
export var MAX_URL_LENGTH = 2048;

/** 字段 → 参数名别名（数组顺序即优先级：规范名排最前）。 */
export var PARAM_ALIASES = {
    title: ['title', 'share_title', 'subject', 't'],
    text: ['text', 'share_text', 'msg', 'content'],
    url: ['url', 'share_url', 'u']
};

/** Web Share Target 的标准参数名（= manifest share_target.params 的键）。 */
export var STANDARD_PARAMS = ['title', 'text', 'url'];

/** 参数名 → 字段名；不认识返回空串。 */
export function fieldOfParam(name) {
    var key = String(name == null ? '' : name).trim().toLowerCase();
    if (!key) return '';
    var fields = Object.keys(PARAM_ALIASES);
    for (var i = 0; i < fields.length; i++) {
        if (PARAM_ALIASES[fields[i]].indexOf(key) !== -1) return fields[i];
    }
    return '';
}

/** 全部受识别的参数名（去重、保持声明顺序）。 */
export function aliasNames() {
    var out = [];
    var fields = Object.keys(PARAM_ALIASES);
    for (var i = 0; i < fields.length; i++) {
        var aliases = PARAM_ALIASES[fields[i]];
        for (var j = 0; j < aliases.length; j++) {
            if (out.indexOf(aliases[j]) === -1) out.push(aliases[j]);
        }
    }
    return out;
}

/** 解码一个 query 值：'+' 还原成空格；非法百分号编码不抛异常，原样返回。 */
function decodeValue(raw) {
    var s = String(raw == null ? '' : raw).replace(/\+/g, ' ');
    try {
        return decodeURIComponent(s);
    } catch (e) {
        return s;
    }
}

/**
 * 解析 query 串（'?a=1&b=2' 或 'a=1&b=2'）为普通对象。
 * 同名参数取第一个；不抛异常（畸形编码只影响该值）。
 */
export function parseQuery(query) {
    var out = {};
    if (query == null) return out;
    var q = String(query);
    var hashAt = q.indexOf('#');
    if (hashAt >= 0) q = q.slice(0, hashAt);
    if (q.charAt(0) === '?') q = q.slice(1);
    if (!q) return out;
    var parts = q.split('&');
    for (var i = 0; i < parts.length; i++) {
        var part = parts[i];
        if (!part) continue;
        var eq = part.indexOf('=');
        var key = decodeValue(eq < 0 ? part : part.slice(0, eq));
        if (!key) continue;
        var val = eq < 0 ? '' : decodeValue(part.slice(eq + 1));
        if (!Object.prototype.hasOwnProperty.call(out, key)) out[key] = val;
    }
    return out;
}

/**
 * 参数名归一化：把多别名折算成 { title, text, url }。
 * raw 可以是普通对象、query 串或 URLSearchParams（按键取值）。
 * 空值（null / undefined / 全空白）视为未提供。
 */
export function normalizeParams(raw) {
    var src = raw;
    if (typeof src === 'string') src = parseQuery(src);
    if (!src || typeof src !== 'object') src = {};
    var out = { title: '', text: '', url: '' };
    var fields = Object.keys(PARAM_ALIASES);
    for (var f = 0; f < fields.length; f++) {
        var field = fields[f];
        var aliases = PARAM_ALIASES[field];
        var value = '';
        for (var a = 0; a < aliases.length; a++) {
            var v = src[aliases[a]];
            if (v == null) continue;
            if (Array.isArray(v)) v = v.length ? v[0] : null;
            if (v == null) continue;
            var s = String(v);
            if (!s.trim()) continue;
            value = s;
            break;
        }
        out[field] = value;
    }
    return out;
}

/** 截断到上限；返回 { value, truncated }。 */
export function truncate(str, max) {
    var s = str == null ? '' : String(str);
    var limit = Number(max);
    if (!isFinite(limit) || limit <= 0) return { value: s, truncated: false };
    limit = Math.floor(limit);
    if (s.length <= limit) return { value: s, truncated: false };
    return { value: s.slice(0, limit), truncated: true };
}

/**
 * URL 白名单：只接受 http/https 绝对 URL。
 * 挡掉 javascript: / data: / vbscript: 等可执行协议（分享链接是不可信输入）。
 */
export function isValidUrl(url) {
    var s = url == null ? '' : String(url).trim();
    if (!s) return false;
    if (!/^https?:\/\//i.test(s)) return false;
    try {
        var u = new URL(s);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
        return !!u.hostname;
    } catch (e) {
        return false;
    }
}

/** 通过白名单则原样返回，否则返回空串（丢弃而非报错）。 */
export function sanitizeUrl(url) {
    var s = url == null ? '' : String(url).trim();
    return isValidUrl(s) ? s : '';
}

/**
 * 长度裁剪 + URL 白名单。返回
 * { title, text, url, truncated: { title, text, url } }。
 */
export function clampPayload(payload) {
    var p = payload && typeof payload === 'object' ? payload : {};
    var title = truncate(p.title, MAX_TITLE_LENGTH);
    var text = truncate(p.text, MAX_TEXT_LENGTH);
    var url = truncate(sanitizeUrl(p.url), MAX_URL_LENGTH);
    return {
        title: title.value,
        text: text.value,
        url: url.value,
        truncated: { title: title.truncated, text: text.truncated, url: url.truncated }
    };
}

/**
 * 载荷类型判定：'text' | 'url' | 'file'。
 * 文件优先；有文本即按文本导入（链接只是附带）；只有链接时判 'url'。
 */
export function detectKind(payload) {
    var p = payload && typeof payload === 'object' ? payload : {};
    var files = p.files;
    if (files && (Array.isArray(files) ? files.length > 0 : typeof files.length === 'number' && files.length > 0)) {
        return 'file';
    }
    if (String(p.text == null ? '' : p.text).trim()) return 'text';
    if (String(p.url == null ? '' : p.url).trim()) return 'url';
    return 'text';
}

/** 载荷是否含有可导入内容（文本 / 链接 / 文件；仅有标题不算）。 */
export function hasContent(payload) {
    var p = payload && typeof payload === 'object' ? payload : {};
    var files = p.files;
    if (files && (Array.isArray(files) ? files.length > 0 : typeof files.length === 'number' && files.length > 0)) {
        return true;
    }
    if (String(p.text == null ? '' : p.text).trim()) return true;
    if (String(p.url == null ? '' : p.url).trim()) return true;
    return false;
}
