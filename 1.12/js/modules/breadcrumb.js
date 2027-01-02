// breadcrumb.js — 面包屑纯函数（T4.3）
//
// 首页 → 学科 → 工具页 三级路径。deep-link（#tool=xxx）与导航点击共用
// 一条 trail 逻辑，避免两处各拼各的字符串。

/**
 * 构造面包屑数组。
 * @param {string} toolId    工具页 id（如 'physics-wave'）
 * @param {object} registry  { [toolId]: { name, subject } }，subject ∈ 六科 key
 * @param {object} subjects  { [subjectKey]: { name } }
 * @returns {Array<{label, href|null}>} 最后一项无 href（当前页）
 */
export function buildTrail(toolId, registry, subjects) {
    if (!toolId || typeof toolId !== 'string') return [];
    const info = (registry && registry[toolId]) || {};
    const subjectKey = info.subject;
    const subjectName = subjectKey && subjects && subjects[subjectKey] && subjects[subjectKey].name;
    const trail = [];
    trail.push({ label: '首页', href: '#' });
    if (subjectName) {
        trail.push({ label: subjectName, href: '#subject=' + subjectKey });
    }
    trail.push({ label: info.name || toolId, href: null });
    return trail;
}

/** 渲染为 DOM 安全的文本节点序列（不经 innerHTML，用户数据零注入面）。
 *  返回 DocumentFragment；分隔符 '›' 用 span.trail-sep。 */
export function renderTrail(trail, doc) {
    const d = doc || (typeof document !== 'undefined' ? document : null);
    const frag = d ? d.createDocumentFragment() : null;
    if (!frag || !Array.isArray(trail)) return frag;
    trail.forEach((item, i) => {
        if (i > 0) {
            const sep = d.createElement('span');
            sep.className = 'trail-sep';
            sep.textContent = '›';
            frag.appendChild(sep);
        }
        if (item.href) {
            const a = d.createElement('a');
            a.href = item.href;
            a.textContent = item.label;
            frag.appendChild(a);
        } else {
            const span = d.createElement('span');
            span.className = 'trail-current';
            span.textContent = item.label;
            frag.appendChild(span);
        }
    });
    return frag;
}
