// test-recents-breadcrumb.mjs — T4.2 / T4.3 验收
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pushRecent, toggleFavorite, sanitize, orderedView, RECENTS_MAX } from '../1.12/js/modules/recents.js';
import { buildTrail, renderTrail } from '../1.12/js/modules/breadcrumb.js';

test('T4.2-① pushRecent：置顶、去重、上限 7', () => {
    assert.deepEqual(pushRecent([], 'a'), ['a']);
    assert.deepEqual(pushRecent(['a', 'b'], 'a'), ['a', 'b'], '重复 id 置顶不重复');
    let l = [];
    for (let i = 0; i < 10; i++) l = pushRecent(l, 't' + i);
    assert.equal(l.length, RECENTS_MAX, '截断到 7');
    assert.deepEqual(l, ['t9', 't8', 't7', 't6', 't5', 't4', 't3']);
    // 畸形输入
    assert.deepEqual(pushRecent(null, 'x'), ['x']);
    assert.deepEqual(pushRecent(['a'], null), ['a'], '无效 id 原样返回');
});

test('T4.2-② toggleFavorite：开/关往返', () => {
    let [l, fav] = toggleFavorite([], 'x');
    assert.deepEqual(l, ['x']);
    assert.equal(fav, true);
    [l, fav] = toggleFavorite(l, 'x');
    assert.deepEqual(l, []);
    assert.equal(fav, false);
});

test('T4.2-③ sanitize：未知 id 剔除、去重保序', () => {
    assert.deepEqual(sanitize(['a', 'z', 'b', 'a', 42], ['a', 'b']), ['a', 'b']);
    assert.deepEqual(sanitize('not-array', ['a']), [], '非数组 → 空');
    assert.deepEqual(sanitize(['a', 'unknown'], []), ['a', 'unknown'], 'knownIds 为空 = 不校验（注册表缺失时宽容）');
});

test('T4.2-④ orderedView：收藏 → 最近 → 其余，tag 正确', () => {
    const view = orderedView(['p', 'q', 'r', 's'], ['q', 's'], ['r']);
    assert.deepEqual(view.map((x) => x.id + ':' + x.tag), ['r:favorite', 'q:recent', 's:recent', 'p:null']);
});

test('T4.3-① buildTrail：三级路径 + 末项无 href', () => {
    const registry = { 'physics-wave': { name: '波动光学', subject: 'physics' } };
    const subjects = { physics: { name: '物理' } };
    const t = buildTrail('physics-wave', registry, subjects);
    assert.deepEqual(t.map((x) => x.label), ['首页', '物理', '波动光学']);
    assert.equal(t[0].href, '#');
    assert.equal(t[1].href, '#subject=physics');
    assert.equal(t[2].href, null, '当前页无链接');
});

test('T4.3-①b 未知工具 id：降级为两级', () => {
    const t = buildTrail('nope-tool', {}, {});
    assert.deepEqual(t.map((x) => x.label), ['首页', 'nope-tool']);
});

test('T4.3-② renderTrail：textContent 注入安全（用户名进 label 不执行）', () => {
    // Node 无 document —— 用最小桩验证不走 innerHTML
    const created = [];
    const doc = {
        createDocumentFragment: () => ({ children: created, appendChild: (n) => created.push(n) }),
        createElement: (tag) => ({ tag, _text: null, set textContent(v) { this._text = v; }, get textContent() { return this._text; } }),
    };
    const frag = renderTrail([
        { label: '首页', href: '#' },
        { label: '<img src=x onerror=alert(1)>', href: null },
    ], doc);
    assert.ok(frag);
    const texts = created.map((n) => n.textContent);
    assert.ok(texts.includes('<img src=x onerror=alert(1)>'), 'HTML 原样作为文本，不被解析');
    assert.equal(created.every((n) => n._innerHTML === undefined), true, '零 innerHTML 赋值');
});
