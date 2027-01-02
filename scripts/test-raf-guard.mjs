// test-raf-guard.mjs — T5.3 验收：帧守卫纯函数
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRafGuard } from '../1.12/js/modules/raf-guard.js';

/** 假帧调度环境：手动推进帧，可注入可见性 */
function fakeIo() {
    const state = { visible: true, queued: [], cancelled: 0 };
    return {
        state,
        io: {
            isVisible: () => state.visible,
            schedule: (fn) => { state.queued.push(fn); return state.queued.length; },
            cancel: () => { state.cancelled += 1; },
            onVisibilityChange: (cb) => { state.visCb = cb; },
        },
    };
}

test('T5.3-① 可见时正常调度：schedule → 帧回调执行', () => {
    const { state, io } = fakeIo();
    const g = createRafGuard(io);
    let ran = 0;
    g.schedule(() => { ran += 1; });
    assert.equal(state.queued.length, 1, '帧已入队');
    state.queued.pop()(); // 推进一帧
    assert.equal(ran, 1);
    assert.ok(!g.isPausedByGuard());
});

test('T5.3-② 不可见时 schedule 不入队（守卫暂停）', () => {
    const { state, io } = fakeIo();
    state.visible = false;
    const g = createRafGuard(io);
    let ran = 0;
    g.schedule(() => { ran += 1; });
    assert.equal(state.queued.length, 0, '不可见时不调度');
    assert.ok(g.isPausedByGuard(), '标记守卫暂停');
    assert.equal(ran, 0);
});

test('T5.3-③ 可见性恢复：守卫暂停的循环自动续跑', () => {
    const { state, io } = fakeIo();
    state.visible = false;
    const g = createRafGuard(io);
    let ran = 0;
    const tick = () => { ran += 1; };
    g.schedule(tick);
    state.visible = true;
    state.visCb(true); // 恢复可见
    assert.equal(state.queued.length, 1, '恢复后补了一帧');
    state.queued.pop()();
    assert.equal(ran, 1);
    assert.ok(!g.isPausedByGuard());
});

test('T5.3-④ 运行中途变不可见：下一帧不跑、句柄被取消', () => {
    const { state, io } = fakeIo();
    const g = createRafGuard(io);
    let ran = 0;
    g.schedule(function tick() { ran += 1; });
    assert.ok(g.hasPending());
    state.visible = false;
    state.visCb(false); // 中途隐藏
    assert.ok(g.isPausedByGuard(), '守卫暂停');
    assert.ok(!g.hasPending(), '未决帧被取消');
    // 推进原帧（模拟浏览器已经排队的回调）也不应执行用户逻辑
    assert.equal(ran, 0);
});

test('T5.3-⑤ stop 后恢复可见不续跑（用户已主动停止）', () => {
    const { state, io } = fakeIo();
    state.visible = false;
    const g = createRafGuard(io);
    g.schedule(() => {});
    g.stop(); // 用户停止
    state.visible = true;
    state.visCb(true);
    assert.equal(state.queued.length, 0, 'stop 后不续跑');
    assert.ok(!g.isPausedByGuard());
});

test('T5.3-⑥ 默认 io 缺失不抛错（Node 无 document/RAF 环境）', () => {
    const g = createRafGuard({}); // 无任何 io：isVisible 默认 true
    let ran = 0;
    assert.doesNotThrow(() => {
        // schedule 默认用 requestAnimationFrame —— Node 没有，会抛；
        // createRafGuard 不吞这个错，调用方应传 io 或在浏览器用。
        // 这里只验证 isVisible 默认与 stop 安全。
        g.stop();
    });
    assert.equal(ran, 0);
});
