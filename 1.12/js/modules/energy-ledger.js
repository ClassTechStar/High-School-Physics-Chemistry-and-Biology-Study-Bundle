// energy-ledger.js — 能量账本（v1.13，方案 §11.1 第 2 条）
//
// 一次实验的每一帧都记一行：动能 KE、重力势能 PE、弹性势能 EE、非保守力做功 Wnc。
// 机械能 E = KE + PE + EE；账本恒等式：E₀ − Wnc = E。
// drift = E₀ − Wnc − E，|drift| / max(1, E₀) > 1% 就标红（方案 §11.1 第 5 条「能量漂移 < 1%」）。
//
// 纯计算，不碰 DOM：界面只负责把 rows 画成表格与「E − W」水平线。

export var DRIFT_LIMIT = 0.01;

/** 新建账本。 */
export function createLedger(initial) {
    var i = initial || {};
    var ke = Number(i.ke) || 0;
    var pe = Number(i.pe) || 0;
    var ee = Number(i.ee) || 0;
    return {
        e0: ke + pe + ee,
        wnc: Number(i.wnc) || 0,
        rows: [],
        worstDrift: 0
    };
}

/**
 * 记一帧。
 * @param {object} ledger
 * @param {{t?:number, ke:number, pe?:number, ee?:number, wnc?:number, note?:string}} frame
 */
export function pushFrame(ledger, frame) {
    var f = frame || {};
    var ke = Number(f.ke) || 0;
    var pe = Number(f.pe) || 0;
    var ee = Number(f.ee) || 0;
    var wnc = Number(f.wnc) || 0;
    var e = ke + pe + ee;
    var drift = ledger.e0 - wnc - e;
    var scale = Math.max(1, Math.abs(ledger.e0));
    var rel = Math.abs(drift) / scale;
    if (rel > ledger.worstDrift) ledger.worstDrift = rel;
    var row = {
        t: Number(f.t) || 0,
        ke: ke,
        pe: pe,
        ee: ee,
        e: e,
        wnc: wnc,
        drift: drift,
        driftRatio: rel,
        note: String(f.note || '')
    };
    ledger.rows.push(row);
    return row;
}

/** 账本汇总（界面表头 + 断言用）。 */
export function summarizeLedger(ledger) {
    var last = ledger.rows[ledger.rows.length - 1] || null;
    return {
        e0: ledger.e0,
        frames: ledger.rows.length,
        lastEnergy: last ? last.e : ledger.e0,
        wnc: last ? last.wnc : 0,
        worstDrift: ledger.worstDrift,
        withinLimit: ledger.worstDrift <= DRIFT_LIMIT
    };
}

/** 「只剩保守力」判定：整个过程没有非保守力做功。 */
export function isConservative(ledger) {
    return Math.abs(ledger.wnc) < 1e-9 && ledger.rows.every(function (r) { return Math.abs(r.wnc) < 1e-9; });
}

/** 表格行（界面用；不做任何物理计算）。 */
export function ledgerRows(ledger, digits) {
    var d = Number(digits) || 2;
    return ledger.rows.map(function (r) {
        return {
            t: r.t.toFixed(2),
            ke: r.ke.toFixed(d),
            pe: r.pe.toFixed(d),
            ee: r.ee.toFixed(d),
            e: r.e.toFixed(d),
            wnc: r.wnc.toFixed(d),
            drift: r.drift.toFixed(d)
        };
    });
}
