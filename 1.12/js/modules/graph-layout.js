// graph-layout.js — 图谱节点布局持久化（第三轮 S6，ESM 纯函数 + 可注入存储）
//
// 借鉴 CogniBlock Card「内容引用 + 坐标」模型：
//   图数据本体（knowledge.json）保持只读不变，拖拽产生的坐标按
//   { graphId, nodeId, x, y, scale } 独立存入 localStorage（经 HSPCBStore 门面）。
//   删题包时提供 deletePackLayouts(store, packId) 级联清理孤儿布局（cascade）。

export var LAYOUT_PREFIX = 'graph.layout.';
export var LAYOUT_INDEX_KEY = 'graph.layout.index';

function readJson(store, key, fallback) {
    if (!store || typeof store.get !== 'function') return fallback;
    try {
        var raw = store.get(key);
        return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
        return fallback;
    }
}

function writeJson(store, key, val) {
    if (!store || typeof store.set !== 'function') return false;
    try {
        return !!store.set(key, JSON.stringify(val));
    } catch (e) {
        return false;
    }
}

function layoutKey(graphId) {
    return LAYOUT_PREFIX + String(graphId || 'default');
}

function trackIndex(store, graphId, add) {
    var id = String(graphId || '');
    if (!id) return;
    var idx = readJson(store, LAYOUT_INDEX_KEY, []);
    if (!Array.isArray(idx)) idx = [];
    var pos = idx.indexOf(id);
    if (add && pos === -1) {
        idx.push(id);
        writeJson(store, LAYOUT_INDEX_KEY, idx);
    } else if (!add && pos !== -1) {
        idx.splice(pos, 1);
        writeJson(store, LAYOUT_INDEX_KEY, idx);
    }
}

/** 读取指定图谱的布局；不存在时返回空布局对象。 */
export function loadLayout(store, graphId) {
    var id = String(graphId || 'default');
    var data = readJson(store, layoutKey(id), null);
    if (!data || typeof data !== 'object') {
        return { graphId: id, scale: 1, nodes: {}, updatedAt: '' };
    }
    return {
        graphId: id,
        scale: (typeof data.scale === 'number' && isFinite(data.scale) && data.scale > 0) ? data.scale : 1,
        nodes: (data.nodes && typeof data.nodes === 'object' && !Array.isArray(data.nodes)) ? data.nodes : {},
        updatedAt: String(data.updatedAt || '')
    };
}

/** 保存整份布局。 */
export function saveLayout(store, graphId, layout) {
    var id = String(graphId || 'default');
    var src = layout && typeof layout === 'object' ? layout : {};
    var cleanNodes = {};
    var rawNodes = (src.nodes && typeof src.nodes === 'object') ? src.nodes : {};
    var keys = Object.keys(rawNodes);
    for (var i = 0; i < keys.length; i++) {
        var nk = keys[i];
        var pt = rawNodes[nk];
        if (pt && typeof pt.x === 'number' && typeof pt.y === 'number' && isFinite(pt.x) && isFinite(pt.y)) {
            cleanNodes[nk] = { x: Math.round(pt.x * 10) / 10, y: Math.round(pt.y * 10) / 10 };
        }
    }
    var payload = {
        graphId: id,
        scale: (typeof src.scale === 'number' && isFinite(src.scale) && src.scale > 0) ? src.scale : 1,
        nodes: cleanNodes,
        updatedAt: new Date().toISOString()
    };
    var ok = writeJson(store, layoutKey(id), payload);
    if (ok) trackIndex(store, id, true);
    return ok ? payload : null;
}

/** 更新单个节点坐标（其余节点保留，图数据本体不动）。 */
export function saveNodePosition(store, graphId, nodeId, x, y, scale) {
    var nid = String(nodeId || '').trim();
    if (!nid || !isFinite(x) || !isFinite(y)) return null;
    var cur = loadLayout(store, graphId);
    cur.nodes[nid] = { x: Math.round(Number(x) * 10) / 10, y: Math.round(Number(y) * 10) / 10 };
    if (typeof scale === 'number' && isFinite(scale) && scale > 0) cur.scale = scale;
    return saveLayout(store, graphId, cur);
}

/** 重置某图谱的持久化布局（回到自动布局）。 */
export function resetLayout(store, graphId) {
    var id = String(graphId || 'default');
    if (!store) return false;
    if (typeof store.remove === 'function') store.remove(layoutKey(id));
    else if (typeof store.set === 'function') store.set(layoutKey(id), '');
    trackIndex(store, id, false);
    return true;
}

/** 级联删除某题包相关的全部布局（cascade delete-orphan）。 */
export function deletePackLayouts(store, packId) {
    if (!store || !packId) return 0;
    var prefix = 'pack:' + String(packId);
    var idx = readJson(store, LAYOUT_INDEX_KEY, []);
    if (!Array.isArray(idx)) return 0;
    var removed = 0;
    for (var i = idx.length - 1; i >= 0; i--) {
        var gid = String(idx[i] || '');
        if (gid === prefix || gid.indexOf(prefix + ':') === 0) {
            resetLayout(store, gid);
            removed += 1;
        }
    }
    return removed;
}

/** 列出当前已存的图谱布局 id 列表。 */
export function listLayoutIds(store) {
    var idx = readJson(store, LAYOUT_INDEX_KEY, []);
    return Array.isArray(idx) ? idx.slice() : [];
}

/** 导出图谱 JSON 时附加可选 layout 块（浅拷贝，不改写原始图数据）。 */
export function attachLayoutToExport(graphData, layout) {
    var base = (graphData && typeof graphData === 'object') ? Object.assign({}, graphData) : {};
    if (layout && typeof layout === 'object' && layout.nodes && Object.keys(layout.nodes).length > 0) {
        base.layout = {
            graphId: layout.graphId || 'default',
            scale: typeof layout.scale === 'number' ? layout.scale : 1,
            nodes: Object.assign({}, layout.nodes)
        };
    }
    return base;
}
