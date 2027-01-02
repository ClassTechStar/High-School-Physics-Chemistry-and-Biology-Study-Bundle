// test-capabilities.mjs — T5.1 验收：能力注册表（方案 §6 T5.1 ≥12 组假 navigator）
// 覆盖：全量真环境 / 缺 API 环境 / 探测抛错 / 隐私模式 / 诊断导出
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detect, flatView, diagnosisLines } from '../1.12/js/modules/capabilities.js';

function fakeEnv(over = {}) {
    const win = {
        indexedDB: { open() {} },
        crypto: { subtle: { encrypt() {} } },
        speechSynthesis: { speak() {} },
        // GL stub：探测路径会调 getExtension('WEBGL_lose_context') 释放上下文
        document: { createElement: () => ({ getContext: () => ({ getExtension: () => ({ loseContext() {} }) }) }) },
        localStorage: {
            _m: new Map(),
            setItem(k, v) { this._m.set(k, String(v)); },
            getItem(k) { return this._m.has(k) ? this._m.get(k) : null; },
            removeItem(k) { this._m.delete(k); },
        },
        matchMedia: (q) => ({ matches: q.includes('reduced-motion') }),
        HTMLScriptElement: { supports: (t) => t === 'importmap' },
        Notification: function () {},
        ...over.win,
    };
    const nav = {
        serviceWorker: { register() {} },
        share: () => {},
        canShare: () => true,
        clipboard: { writeText: () => {} },
        connection: { saveData: true, effectiveType: '4g' },
        deviceMemory: 8,
        ...over.nav,
    };
    return { window: win, navigator: nav, location: {} };
}

test('T5.1-① 现代全量环境：核心能力全 true，saveData=true 透传', () => {
    const d = detect(fakeEnv());
    for (const k of ['indexedDB', 'serviceWorker', 'webShare', 'shareTarget', 'clipboardWrite', 'speechSynthesis', 'webgl', 'webcrypto', 'notification', 'importMaps']) {
        assert.equal(d[k].ok, true, `${k} 应为 true，实为 ${d[k].ok}（${d[k].reason || ''}）`);
    }
    assert.equal(d.saveData.ok, true);
    assert.equal(d.effectiveType.ok, '4g');
    assert.equal(d.deviceMemory.ok, 8);
});

test('T5.1-② 极简老环境（IE11 式）：缺失能力 false 带原因，不抛错', () => {
    const d = detect({ window: {}, navigator: {}, location: {} });
    assert.equal(d.serviceWorker.ok, false);
    assert.ok(d.serviceWorker.reason.length > 0, 'false 必须带原因');
    assert.equal(d.webShare.ok, false);
    assert.equal(d.clipboardWrite.ok, false);
    assert.equal(d.notification.ok, false);
    assert.equal(d.indexedDB.ok, false);
});

test('T5.1-③ 隐私模式：localStorage setItem 抛错 → false + 原因', () => {
    const d = detect(fakeEnv({ win: { localStorage: { setItem() { throw new Error('QuotaExceeded'); }, removeItem() {} } } }));
    assert.equal(d.localStorage.ok, false);
    assert.match(d.localStorage.reason, /抛错/);
});

test('T5.1-④ webgl 探测抛错 → unknown（不崩）', () => {
    const d = detect(fakeEnv({ win: { document: { createElement: () => { throw new Error('boom'); } } } }));
    assert.equal(d.webgl.ok, 'unknown');
});

test('T5.1-⑤ 无 matchMedia：偏好能力 unknown', () => {
    const d = detect(fakeEnv({ win: { matchMedia: undefined } }));
    assert.equal(d.reducedMotion.ok, 'unknown');
    assert.equal(d.reducedTransparency.ok, 'unknown');
});

test('T5.1-⑥ matchMedia 存在：reducedMotion 返回实际布尔', () => {
    const d = detect(fakeEnv());
    assert.equal(d.reducedMotion.ok, true); // fakeEnv 里 reduced-motion 命中
    assert.equal(d.reducedTransparency.ok, false);
});

test('T5.1-⑦ 无 connection API：网络信息 unknown', () => {
    const d = detect(fakeEnv({ nav: { connection: undefined } }));
    assert.equal(d.saveData.ok, 'unknown');
    assert.equal(d.effectiveType.ok, 'unknown');
});

test('T5.1-⑧ deviceMemory 非数字 → unknown', () => {
    const d = detect(fakeEnv({ nav: { deviceMemory: '8' } }));
    assert.equal(d.deviceMemory.ok, 'unknown');
});

test('T5.1-⑨ crypto.subtle 缺失（HTTP 非安全上下文）→ false', () => {
    const d = detect(fakeEnv({ win: { crypto: {} } }));
    assert.equal(d.webcrypto.ok, false);
    assert.match(d.webcrypto.reason, /安全上下文/);
});

test('T5.1-⑩ shareTarget 有 canShare 无 share → shareTarget true / webShare false', () => {
    const d = detect(fakeEnv({ nav: { share: undefined } }));
    assert.equal(d.shareTarget.ok, true);
    assert.equal(d.webShare.ok, false);
});

test('T5.1-⑪ flatView 扁平化 + diagnosisLines 输出诊断行', () => {
    const d = detect(fakeEnv({ nav: { serviceWorker: undefined } }));
    const f = flatView(d);
    assert.equal(typeof f.serviceWorker, 'boolean');
    const lines = diagnosisLines(d);
    assert.ok(lines.length >= 12, '诊断行 ≥12 条');
    assert.ok(lines[0].includes(':'), '行格式 name: value');
});

test('T5.1-⑫ 空/畸形输入不崩', () => {
    assert.doesNotThrow(() => detect(null));
    assert.doesNotThrow(() => detect({}));
    const f = flatView(null);
    assert.deepEqual(f, {});
});
