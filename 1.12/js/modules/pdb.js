// pdb.js — PDB 在线加载（v1.13 第四轮）
//
// 只在用户主动输入 4 位 PDB ID 时联网（默认离线：不预取、不探测）。
// 数据来源：RCSB PDB（https://files.rcsb.org/download/<ID>.pdb，公开无鉴权）。
// 失败一律给出可读原因，不编造结构；不缓存到 localStorage（体积大且含结构版权信息）。

var ID_RE = /^[0-9][0-9A-Za-z]{3}$/;

/** 4 位 PDB ID：首位数字 + 3 位字母数字（RCSB 现行编号规则）。 */
export function validatePdbId(raw) {
    var id = String(raw == null ? '' : raw).trim().toUpperCase();
    if (!ID_RE.test(id)) return { ok: false, error: 'bad-id', id: id };
    return { ok: true, id: id };
}

export function pdbUrl(id) {
    return 'https://files.rcsb.org/download/' + encodeURIComponent(String(id).toUpperCase()) + '.pdb';
}

/** 统计 ATOM/HETATM 行数（用于展示与单测，不解析坐标）。 */
export function countAtoms(text) {
    var lines = String(text || '').split('\n');
    var n = 0;
    for (var i = 0; i < lines.length; i++) {
        var head = lines[i].slice(0, 6);
        if (head === 'ATOM  ' || head === 'HETATM') n++;
    }
    return n;
}

/**
 * 拉取 PDB 文本。返回 { id, text, atoms, bytes }，失败 throw Error(message)，message 为中文可读原因。
 * opts: { fetch, timeoutMs, maxBytes }
 */
export async function fetchPdb(rawId, opts) {
    var o = opts || {};
    var f = o.fetch || (typeof fetch === 'function' ? fetch : null);
    var v = validatePdbId(rawId);
    if (!v.ok) throw new Error('PDB ID 需为 4 位（首位数字），例如 1CRN。');
    if (!f) throw new Error('当前环境不支持 fetch，无法在线加载。');
    var timeoutMs = Number(o.timeoutMs) > 0 ? Number(o.timeoutMs) : 12000;
    var maxBytes = Number(o.maxBytes) > 0 ? Number(o.maxBytes) : 8 * 1024 * 1024;
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, timeoutMs) : null;
    var res;
    try {
        res = await f(pdbUrl(v.id), { signal: ctrl ? ctrl.signal : undefined });
    } catch (e) {
        if (e && e.name === 'AbortError') throw new Error('请求超时（' + Math.round(timeoutMs / 1000) + ' s），请检查网络后重试。');
        throw new Error('网络不可用或请求被拦截，无法连接 RCSB。');
    } finally {
        if (timer) clearTimeout(timer);
    }
    if (!res || !res.ok) throw new Error('RCSB 未找到该结构（ID ' + v.id + '），请核对编号。');
    var text = await res.text();
    var bytes = text.length;
    if (bytes > maxBytes) throw new Error('结构文件过大（' + Math.round(bytes / 1024) + ' KB），已停止加载。');
    var atoms = countAtoms(text);
    if (!atoms) throw new Error('返回内容不含原子记录，可能不是 PDB 文件。');
    return { id: v.id, text: text, atoms: atoms, bytes: bytes };
}
