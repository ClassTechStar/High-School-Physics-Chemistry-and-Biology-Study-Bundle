// recents.js — 最近使用与收藏（T4.2，借鉴 Rin-UI #22 recents/favorites 模型）
//
// 问题：首页 30+ 工具平铺，高频工具埋在列表里。
// 本模块提供纯函数模型：最近使用（去重置顶，上限 7）与收藏（无序集合），
// 持久化键走 HSPCBStore('nav.recent' / 'nav.favorite')；浏览器侧由
// main-nav.js 在 navigateToolPage 时写入（另见接线）。

export const RECENTS_MAX = 7;

/**
 * 记录一次使用：id 置顶、去重、截断到 RECENTS_MAX。
 * @param {string[]} list 现有列表
 * @param {string} id 工具页 id
 * @returns {string[]} 新列表
 */
export function pushRecent(list, id) {
    if (!id || typeof id !== 'string') return Array.isArray(list) ? list.slice() : [];
    const base = Array.isArray(list) ? list.filter((x) => x !== id) : [];
    return [id].concat(base).slice(0, RECENTS_MAX);
}

/** 收藏开关：已收藏则移除，否则追加（保持点击顺序）。返回 [新列表, 是否已收藏] */
export function toggleFavorite(list, id) {
    if (!id || typeof id !== 'string') return [Array.isArray(list) ? list.slice() : [], false];
    const base = Array.isArray(list) ? list.slice() : [];
    const idx = base.indexOf(id);
    if (idx >= 0) {
        base.splice(idx, 1);
        return [base, false];
    }
    base.push(id);
    return [base, true];
}

/** 合法性清洗：只保留已知 id、去重、限长（导入/恢复时的不可信输入防线） */
export function sanitize(list, knownIds) {
    const known = new Set(Array.isArray(knownIds) ? knownIds : []);
    const out = [];
    if (Array.isArray(list)) {
        for (const id of list) {
            if (typeof id === 'string' && (known.size === 0 || known.has(id)) && out.indexOf(id) === -1) {
                out.push(id);
            }
        }
    }
    return out;
}

/** 合并视图：收藏置顶 → 最近 → 其余（目录页排序用） */
export function orderedView(allIds, recents, favorites) {
    const seen = new Set();
    const out = [];
    const fav = Array.isArray(favorites) ? favorites : [];
    const rec = Array.isArray(recents) ? recents : [];
    // 收藏保持其内部顺序
    for (const id of fav) {
        if (typeof id === 'string' && !seen.has(id)) { seen.add(id); out.push({ id, tag: 'favorite' }); }
    }
    for (const id of rec) {
        if (typeof id === 'string' && !seen.has(id)) { seen.add(id); out.push({ id, tag: 'recent' }); }
    }
    for (const id of Array.isArray(allIds) ? allIds : []) {
        if (typeof id === 'string' && !seen.has(id)) { seen.add(id); out.push({ id, tag: null }); }
    }
    return out;
}
