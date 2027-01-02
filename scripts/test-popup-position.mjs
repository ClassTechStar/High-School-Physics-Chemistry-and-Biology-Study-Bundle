// test-popup-position.mjs — T2.3 验收（方案 §6 T2.3 四组用例）
// ① 锚点在视口顶部：Bottom 放不下 → 翻到 Top
// ② 两边都放不下 → 选可见面积大者
// ③ AlignCenter 优先居中，放不下回退 Bottom/Top
// ④ 永不越过 bounds ± margin
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve, fits, visibleArea, boundsFromViewport, Position } from '../1.12/js/modules/popup-position.js';

const VW = 800, VH = 600;
const bounds = boundsFromViewport(VW, VH);

test('T2.3-① 顶部锚点请求 Top 放不下 → 翻到 Bottom', () => {
    const anchor = { x: 360, y: 20, width: 80, height: 32 };
    const r = resolve(anchor, 200, 100, bounds, Position.Top);
    assert.equal(r.position, Position.Bottom, `实际方位 ${r.position}`);
    assert.ok(r.y >= anchor.y + anchor.height, '弹层应在锚点下方');
});

test('T2.3-①b 底部锚点请求 Bottom 放不下 → 翻到 Top', () => {
    const anchor = { x: 360, y: 540, width: 80, height: 32 };
    const r = resolve(anchor, 200, 100, bounds, Position.Bottom);
    assert.equal(r.position, Position.Top);
    assert.ok(r.y + 100 <= anchor.y);
});

test('T2.3-② 两边都放不下 → 可见面积大者获胜', () => {
    // 锚点在视口中部偏下：Bottom 空间 80px、Top 空间 420px——Top 面积大
    const anchor = { x: 360, y: 460, width: 80, height: 32 };
    const r = resolve(anchor, 200, 300, bounds, Position.Bottom);
    assert.equal(r.position, Position.Top, `两侧均放不下时选可见面积大者，实际 ${r.position}`);
});

test('T2.3-②b 上下对称时保留请求方向', () => {
    const anchor = { x: 360, y: 134, width: 80, height: 32 }; // 上 126 / 下 402？构造对称
    // y=134：上方空间 134-8=126，下方 600-166-8=426 → 不对称。
    // 真对称：视口 600，锚点 32 高，弹层 200 高 + gap8 + margin8
    // 上空间 = y - 8；下空间 = 600 - y - 32 - 8。相等 → y = (600-32)/2 = 284
    const a2 = { x: 360, y: 284, width: 80, height: 32 };
    const r2 = resolve(a2, 200, 300, bounds, Position.Bottom);
    // 两侧都放不下（300 > 276/276 可用高度），面积相等 → 先到先得（requested 优先）
    assert.equal(r2.position, Position.Bottom);
});

test('T2.3-③ AlignCenter 优先居中，放不下回退', () => {
    const anchor = { x: 360, y: 284, width: 80, height: 32 };
    const r = resolve(anchor, 100, 100, bounds, Position.AlignCenter);
    assert.equal(r.position, Position.AlignCenter);
    assert.ok(Math.abs((r.x + 50) - (anchor.x + 40)) < 1, '居中重合');
    assert.ok(Math.abs((r.y + 50) - (anchor.y + 16)) < 1);

    // 覆盖物大于视口：回退 Bottom/Top
    const tiny = { x: 390, y: 10, width: 20, height: 10 };
    const r2 = resolve(tiny, 700, 500, bounds, Position.AlignCenter);
    assert.notEqual(r2.position, Position.AlignCenter, '放不下必须回退');
});

test('T2.3-④ 永不越过 bounds ± margin', () => {
    const anchor = { x: 10, y: 10, width: 40, height: 20 };
    // 左边弹层放不下（x=10-8-200 越界）翻到右边；右边界 800 也够 → fits
    const r = resolve(anchor, 200, 100, bounds, Position.Left);
    assert.ok(r.x >= bounds.x + 8, `x=${r.x} 越过左 margin`);
    assert.ok(r.y >= bounds.y + 8);
    assert.ok(r.x + 200 <= bounds.x + VW - 8);
    assert.ok(r.y + 100 <= bounds.y + VH - 8);
});

test('T2.3-④b 极端越界场景仍被 clamp', () => {
    const anchor = { x: 0, y: 0, width: 760, height: 560 }; // 占满视口
    const r = resolve(anchor, 400, 200, bounds, Position.Center, 8, 8);
    assert.ok(r.x >= 8 && r.x + 400 <= 792, `x=${r.x}`);
    assert.ok(r.y >= 8 && r.y + 200 <= 592, `y=${r.y}`);
});

test('T2.3-辅助 fits / visibleArea 边界正确', () => {
    assert.ok(fits({ x: 10, y: 10 }, 50, 50, bounds, 8), '界内 fits');
    assert.ok(!fits({ x: 4, y: 10 }, 50, 50, bounds, 8), '越 margin 不 fits');
    assert.equal(visibleArea({ x: -50, y: 0 }, 100, 50, bounds, 0), 50 * 50, '半出界的可见面积');
    assert.equal(visibleArea({ x: -100, y: 0 }, 100, 50, bounds, 0), 0, '全出界面积为 0');
});

test('T2.3-requested=Top 且上下都放得下时不翻转', () => {
    const anchor = { x: 360, y: 300, width: 80, height: 32 };
    const r = resolve(anchor, 120, 60, bounds, Position.Top);
    assert.equal(r.position, Position.Top);
    assert.ok(r.y + 60 <= anchor.y - 8);
});
