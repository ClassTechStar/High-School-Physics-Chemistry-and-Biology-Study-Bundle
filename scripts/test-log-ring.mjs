// test-log-ring.mjs — T5.2 验收：环形日志（方案 §6 T5.2）
// 覆盖：FIFO 淘汰 / 脱敏 / 级别过滤 / 导出 / 互不共享
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRing, push, pushError, pushWarn, filterLevel, exportText, exportJSON, clear, sanitizeMessage } from '../1.12/js/modules/log-ring.js';

test('T5.2-① FIFO：超限淘汰最旧', () => {
    const r = createRing(3);
    for (let i = 0; i < 5; i++) push(r, { level: 'info', message: 'msg-' + i });
    assert.equal(r.entries.length, 3);
    assert.deepEqual(r.entries.map((e) => e.message), ['msg-2', 'msg-3', 'msg-4']);
});

test('T5.2-② 脱敏：key=/password=/Bearer 打码', () => {
    assert.equal(sanitizeMessage('请求失败 api?api_key=sk-abc123&x=1'), '请求失败 api?api_key=***&x=1');
    assert.equal(sanitizeMessage('Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.secret'), 'Authorization: Bearer ***');
    assert.equal(sanitizeMessage('password = hunter2!'), 'password = ***');
    assert.equal(sanitizeMessage('TOKEN=abcdef&next'), 'TOKEN=***&next');
    // 无敏感串不动
    assert.equal(sanitizeMessage('普通错误消息'), '普通错误消息');
});

test('T5.2-③ pushError/pushWarn 级别封装 + 消息截断 500', () => {
    const r = createRing(10);
    pushError(r, 'E'.repeat(900), 'ai-pipeline');
    pushWarn(r, 'warn-msg');
    assert.equal(r.entries[0].level, 'error');
    assert.equal(r.entries[0].message.length, 500, '超长消息截断到 500');
    assert.equal(r.entries[0].source, 'ai-pipeline');
});

test('T5.2-④ filterLevel：warn 起含 warn+error', () => {
    const r = createRing(10);
    push(r, { level: 'debug', message: 'd' });
    push(r, { level: 'info', message: 'i' });
    pushWarn(r, 'w');
    pushError(r, 'e');
    const got = filterLevel(r, 'warn');
    assert.deepEqual(got.map((e) => e.level), ['warn', 'error']);
});

test('T5.2-⑤ exportText / exportJSON 格式', () => {
    const r = createRing(10);
    pushError(r, 'boom', 'chem3d', new Date('2026-11-23T08:00:00Z'));
    const text = exportText(r);
    assert.match(text, /ERROR \[chem3d\] boom/);
    assert.match(text, /2026-11-23T08:00:00/);
    const j = JSON.parse(exportJSON(r, 'error'));
    assert.equal(j.max, 10);
    assert.equal(j.entries.length, 1);
    assert.equal(j.entries[0].message, 'boom');
});

test('T5.2-⑥ 两个 ring 互不共享（无模块级单例状态）', () => {
    const a = createRing(5);
    const b = createRing(5);
    pushError(a, 'only-a');
    assert.equal(b.entries.length, 0);
    clear(a);
    assert.equal(a.entries.length, 0);
});

test('T5.2-⑦ 畸形输入不崩', () => {
    const r = createRing(0); // 非法 max → 回退 100
    assert.equal(r.max, 100);
    push(null, { level: 'info', message: 'x' }); // ring null 不崩
    push(r, null); // entry null 不崩
    push(r, { message: 12345 }); // message 非字符串 → String 化
    assert.equal(r.entries[0].message, '12345');
});
