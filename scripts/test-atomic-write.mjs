// test-atomic-write.mjs — T7.1 验收
// ① rename 前抛错：原文件完好、临时文件被清理
// ② 坏 JSON：留档 .corrupt-* 且抛可读错误
// ③ writeManyAtomic 任一失败：已 rename 的保留、未 rename 的不出现

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync, renameSync as realRename } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAtomicWrite } from './lib/atomic-write.mjs';

function freshDir(tag) {
    return mkdtempSync(join(tmpdir(), `hspcb-atomic-${tag}-`));
}

test('T7.1-① rename 前抛错：原文件完好、临时文件被清理', () => {
    const dir = freshDir('1');
    try {
        const file = join(dir, 'data.json');
        writeFileSync(file, '{"old": true}\n');
        const boom = () => { throw new Error('模拟磁盘故障'); };
        const aw = createAtomicWrite(boom);

        assert.throws(() => aw.writeFileAtomic(file, '{"new": true}\n'), /模拟磁盘故障/);
        assert.equal(readFileSync(file, 'utf8'), '{"old": true}\n', '原文件必须原样保留');
        const leftovers = readdirSync(dir).filter((n) => n.endsWith('.tmp'));
        assert.deepEqual(leftovers, [], '临时文件必须被清理');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('T7.1-② 坏 JSON：留档 .corrupt-* 且抛可读错误', () => {
    const dir = freshDir('2');
    try {
        const file = join(dir, 'broken.json');
        writeFileSync(file, '{"truncated": '); // 半更新现场
        const aw = createAtomicWrite();
        assert.throws(() => aw.readJsonSafe(file), /JSON 解析失败.*broken\.json.*留档/);
        const archived = readdirSync(dir).find((n) => n.startsWith('broken.json.corrupt-'));
        assert.ok(archived, '坏文件必须留档为 .corrupt-*');
        assert.equal(readFileSync(join(dir, archived), 'utf8'), '{"truncated": ');
        assert.ok(!existsSync(file), '坏文件改名后原路径不再存在');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('T7.1-②b 好文件正常解析', () => {
    const dir = freshDir('2b');
    try {
        const file = join(dir, 'ok.json');
        writeFileSync(file, '{"ok": [1, 2, 3]}');
        assert.deepEqual(createAtomicWrite().readJsonSafe(file), { ok: [1, 2, 3] });
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('T7.1-③ writeManyAtomic 中途失败：已 rename 保留、未 rename 不出现', () => {
    const dir = freshDir('3');
    try {
        const a = join(dir, 'a.json');
        const b = join(dir, 'b.json');
        const c = join(dir, 'c.json');
        writeFileSync(a, 'A-old');
        writeFileSync(b, 'B-old');
        writeFileSync(c, 'C-old');
        mkdirSync(join(dir, '.bak'), { recursive: true });

        let calls = 0;
        const flaky = (from, to) => {
            calls += 1;
            if (calls === 2) throw new Error('第二次 rename 失败'); // a 成功、b 失败、c 不执行
            realRename(from, to);
        };
        const aw = createAtomicWrite(flaky);

        let caught = null;
        try {
            aw.writeManyAtomic([[a, 'A-new'], [b, 'B-new'], [c, 'C-new']]);
        } catch (e) {
            caught = e;
        }
        assert.ok(caught, '必须抛错');
        assert.deepEqual(caught.partialWrites, [a], '错误必须告知已完成的写入');
        assert.equal(readFileSync(a, 'utf8'), 'A-new', '已 rename 的保留新内容');
        assert.equal(readFileSync(b, 'utf8'), 'B-old', '未 rename 的保留旧内容');
        assert.equal(readFileSync(c, 'utf8'), 'C-old');
        const leftovers = readdirSync(dir).filter((n) => n.endsWith('.tmp'));
        assert.deepEqual(leftovers, [], '全部临时文件必须被清理');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('T7.1-④ writeManyAtomic 全部成功 + 覆盖备份存在', () => {
    const dir = freshDir('4');
    try {
        const a = join(dir, 'a.json');
        writeFileSync(a, 'A-old');
        const aw = createAtomicWrite();
        const { written } = aw.writeManyAtomic([[a, 'A-new'], [join(dir, 'b.json'), 'B-new']]);
        assert.deepEqual(written, [a, join(dir, 'b.json')].map((p) => p));
        assert.equal(readFileSync(a, 'utf8'), 'A-new');
        assert.ok(existsSync(join(dir, '.bak', 'a.json')), '覆盖前旧文件备份到 .bak/');
        assert.equal(readFileSync(join(dir, '.bak', 'a.json'), 'utf8'), 'A-old');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('T7.1-⑤ Windows EPERM 兜底：首次失败 unlink 后重试成功', () => {
    const dir = freshDir('5');
    try {
        const file = join(dir, 'ep.json');
        writeFileSync(file, 'old');
        let first = true;
        const epermThenOk = (from, to) => {
            if (first) { first = false; throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); }
            realRename(from, to);
        };
        createAtomicWrite(epermThenOk).writeFileAtomic(file, 'new');
        assert.equal(readFileSync(file, 'utf8'), 'new');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
