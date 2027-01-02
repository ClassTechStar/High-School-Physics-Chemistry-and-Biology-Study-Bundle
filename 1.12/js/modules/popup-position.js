// popup-position.js — 弹层定位纯函数（T2.3，转译 Rin-UI PopupPositioner.js）
//
// Rin-UI 的算法：place（按请求锚点摆位）→ fits（放得下？）→ 不行翻到对面 →
// 还不行按 visibleArea 择优 → 最后 clamp 到边界内。无状态纯函数，
// rect 用 {x,y,width,height} 纯对象，浏览器侧由调用方 getBoundingClientRect 转换。
//
// 与 Rin-UI 的差异（Web 转译口径）：
// - AlignCenter 是"覆盖式"对齐（优先与锚点中心重合，放不下回退 Bottom/Top）
//   —— 颜色选择器这类覆盖式弹层的专用策略；
// - Center 表示"锚点居中 + 覆盖"，tooltip 一律用 Top/Bottom/Left/Right。

export const Position = Object.freeze({
    Top: 'top',
    Bottom: 'bottom',
    Left: 'left',
    Right: 'right',
    Center: 'center',
    AlignCenter: 'align-center',
    None: 'none',
});

const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, Math.max(lo, hi)));

/** 按方位摆出弹层矩形（不越界检查，交给 fits/resolve） */
function place(anchor, w, h, pos, gap) {
    const cx = anchor.x + anchor.width / 2;
    const cy = anchor.y + anchor.height / 2;
    switch (pos) {
        case Position.Top: return { x: cx - w / 2, y: anchor.y - gap - h };
        case Position.Bottom: return { x: cx - w / 2, y: anchor.y + anchor.height + gap };
        case Position.Left: return { x: anchor.x - gap - w, y: cy - h / 2 };
        case Position.Right: return { x: anchor.x + anchor.width + gap, y: cy - h / 2 };
        case Position.Center: return { x: cx - w / 2, y: cy - h / 2 };
        case Position.AlignCenter: return { x: cx - w / 2, y: cy - h / 2 };
        default: return { x: anchor.x, y: anchor.y };
    }
}

/** 矩形 r 完全落在边界 b（含 margin）内？ */
export function fits(r, w, h, b, m) {
    return r.x >= b.x + m
        && r.y >= b.y + m
        && r.x + w <= b.x + b.width - m
        && r.y + h <= b.y + b.height - m;
}

/** r 与边界内可视区的相交面积（clamp 到 ≥0） */
export function visibleArea(r, w, h, b, m) {
    const L = Math.max(r.x, b.x + m);
    const T = Math.max(r.y, b.y + m);
    const R = Math.min(r.x + w, b.x + b.width - m);
    const B = Math.min(r.y + h, b.y + b.height - m);
    return Math.max(0, R - L) * Math.max(0, B - T);
}

/**
 * 解析弹层最终位置。
 * @param anchor   锚点矩形 {x,y,width,height}
 * @param w,h      弹层尺寸
 * @param bounds   视口/容器边界 {x,y,width,height}
 * @param requested 期望方位（Position 枚举）
 * @param spacing  弹层与锚点的间距（默认 8）
 * @param margin   距边界最小留白（默认 8）
 * @returns {x, y, position} 最终坐标与实际方位
 */
export function resolve(anchor, w, h, bounds, requested, spacing = 8, margin = 8) {
    const opposite = {
        [Position.Top]: Position.Bottom,
        [Position.Bottom]: Position.Top,
        [Position.Left]: Position.Right,
        [Position.Right]: Position.Left,
    };

    // AlignCenter：优先居中覆盖；放不下回退 Bottom/Top（再按面积择优）
    if (requested === Position.AlignCenter) {
        const c = place(anchor, w, h, Position.Center, spacing);
        if (fits(c, w, h, bounds, margin)) return { ...c, position: Position.AlignCenter };
        return resolve(anchor, w, h, bounds, Position.Bottom, spacing, margin);
    }

    if (requested === Position.Center || requested === Position.None) {
        const c = place(anchor, w, h, Position.Center, spacing);
        // 覆盖式：clamp 进边界即可（居中弹层不翻转）
        return {
            x: clamp(c.x, bounds.x + margin, bounds.x + bounds.width - margin - w),
            y: clamp(c.y, bounds.y + margin, bounds.y + bounds.height - margin - h),
            position: requested,
        };
    }

    const first = place(anchor, w, h, requested, spacing);
    if (fits(first, w, h, bounds, margin)) return { ...first, position: requested };

    // 翻转到对面
    const opp = opposite[requested];
    if (opp) {
        const second = place(anchor, w, h, opp, spacing);
        if (fits(second, w, h, bounds, margin)) return { ...second, position: opp };
    }

    // 两边都放不下：候选集（含原方向与对面）里选可见面积最大者，最后 clamp
    const candidates = [requested, opposite[requested]].filter(Boolean);
    let best = null;
    let bestPos = requested;
    let bestArea = -1;
    for (const pos of candidates) {
        const r = place(anchor, w, h, pos, spacing);
        const area = visibleArea(r, w, h, bounds, margin);
        if (area > bestArea) { bestArea = area; best = r; bestPos = pos; }
    }
    if (!best) best = place(anchor, w, h, requested, spacing); // 理论不可达，防御

    return {
        x: clamp(best.x, bounds.x + margin, bounds.x + bounds.width - margin - w),
        y: clamp(best.y, bounds.y + margin, bounds.y + bounds.height - margin - h),
        position: bestPos,
    };
}

/** 视口边界便捷构造 */
export function boundsFromViewport(vw, vh) {
    return { x: 0, y: 0, width: vw, height: vh };
}
