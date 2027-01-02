// test-deprecation.mjs — T5.4 验收：一次性弃用警告
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { warnOnce } from '../1.12/js/modules/deprecation.js';

function fakeStorage() {
    const m = new Map();
    return {
        getItem: (k) => (m.has(k) ? m.get(k) : null),
        setItem: (k, v) => m.set(k, String(v)),
        _dump: () => m,
    };
}

test('T5.4-① 同 key 只警告一次', () => {
    const store = fakeStorage();
    const logs = [];
    const log = (msg) => logs.push(msg);
    assert.equal(warnOnce('api.old', 'old() 已弃用，用 new()', { storage: store, log }), true);
    assert.equal(warnOnce('api.old', 'old() 已弃用，用 new()', { storage: store, log }), false);
    assert.equal(warnOnce('api.old', 'again', { storage: store, log }), false);
    assert.equal(logs.length, 1);
    assert.match(logs[0], /deprecated.*old\(\) 已弃用/);
});

test('T5.4-② 不同 key 各警告一次', () => {
    const store = fakeStorage();
    const logs = [];
    assert.equal(warnOnce('a', 'A弃用', { storage: store, log: (m) => logs.push(m) }), true);
    assert.equal(warnOnce('b', 'B弃用', { storage: store, log: (m) => logs.push(m) }), true);
    assert.equal(logs.length, 2);
});

test('T5.4-③ 标记持久化（storage 里有 deprecation.warned.<key>）', () => {
    const store = fakeStorage();
    warnOnce('x', 'X', { storage: store, log: () => {} });
    assert.ok(store._dump().has('deprecation.warned.x'), '标记键存在');
    assert.match(store._dump().get('deprecation.warned.x'), /^\d{4}-\d{2}-\d{2}T/);
});

test('T5.4-④ storage 抛错不崩（读按未警告、写静默）', () => {
    const bad = { getItem() { throw new Error('boom'); }, setItem() { throw new Error('boom'); } };
    const logs = [];
    assert.doesNotThrow(() => {
        warnOnce('k1', 'msg', { storage: bad, log: (m) => logs.push(m) });
        warnOnce('k1', 'msg', { storage: bad, log: (m) => logs.push(m) });
    });
    assert.equal(logs.length, 2, '读失败视为未警告 → 警告两次（可接受）');
});

test('T5.4-⑤ storage 为 null：每次都警告但不崩', () => {
    const logs = [];
    assert.equal(warnOnce('n1', 'm1', { storage: null, log: (m) => logs.push(m) }), true);
    assert.equal(warnOnce('n1', 'm1', { storage: null, log: (m) => logs.push(m) }), true);
    assert.equal(logs.length, 2);
});
