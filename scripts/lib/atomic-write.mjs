// atomic-write.mjs — JSON/文本原子写（T7.1，借鉴 Rin-UI ConfigManager.save_config）
//
// 问题：merge-contrib.mjs 曾连写 7 个 JSON，balance-answers 等脚本直写目标文件。
// 写到一半被 Ctrl-C / 断电 / 杀进程，就留下半更新的正式文件——题库这种硬契约
// 数据半更新比不更新更危险（check:data 直接红，且没人知道坏在哪一步）。
//
// 模式（与 Rin-UI core/config.py 同源）：
//   写 <path>.<pid>.tmp → fsync → rename 覆盖。
//   中断只会留下被 .gitignore 忽略的 *.tmp，正式文件要么是旧的、要么是新的。
//
// 附带：
//   - 覆盖前把上一份备份到 <dir>/.bak/<name>（保留最近 1 份，便于人工找回）。
//   - Windows 上 rename 到已存在目标偶发 EPERM：unlink 后重试一次。
//   - readJsonSafe：坏 JSON 改名留档为 <name>.corrupt-<ts>.json 再抛错，
//     不再静默回退默认值（调用方必须知道数据坏了）。
//
// renameSync 做成可注入依赖（createAtomicWrite），供 test-atomic-write.mjs
// 注入"rename 前抛错"的故障模拟；生产代码用默认导出的实例即可。

import {
    openSync, writeSync, fsyncSync, closeSync,
    readFileSync, existsSync, renameSync, unlinkSync, copyFileSync, mkdirSync,
} from 'node:fs';
import { dirname, join, basename } from 'node:path';

/** 把 tmp rename 到目标。仅当错误码是 EPERM（Windows 目标被占用）才走
 *  "unlink 目标后重试一次"的兜底；其他错误（如磁盘故障）原样抛出——
 *  否则故障注入测试会被兜底掩盖，且非占用错误也不该碰原文件。
 *  兜底重试仍失败时：从 .bak 恢复原文件，保证"要么旧的、要么新的"。 */
function renameOver(tmp, path, fsRename) {
    try {
        fsRename(tmp, path);
    } catch (e) {
        if (e.code !== 'EPERM' || !existsSync(path)) throw e;
        const bak = backupExisting(path); // unlink 前再备一次（幂等）
        try {
            unlinkSync(path);
        } catch {
            throw e; // unlink 都失败，原文件还在，抛原错误
        }
        try {
            fsRename(tmp, path);
        } catch (e2) {
            if (bak && existsSync(bak)) {
                try { copyFileSync(bak, path); } catch { /* 恢复失败不掩盖原错误 */ }
            }
            throw e2;
        }
    }
}

/** 备份当前正式文件到 <dir>/.bak/<name>。返回备份路径或 null。 */
function backupExisting(path) {
    if (!existsSync(path)) return null;
    const backupDir = join(dirname(path), '.bak');
    mkdirSync(backupDir, { recursive: true });
    const backupPath = join(backupDir, basename(path));
    copyFileSync(path, backupPath);
    return backupPath;
}

function cleanupTmp(tmp) {
    if (existsSync(tmp)) {
        try { unlinkSync(tmp); } catch { /* 清理失败不掩盖原错误 */ }
    }
}

/**
 * 单文件原子写。opts:
 *   - noBackup: 跳过 .bak 备份
 *   - _reuseTmp: 已落盘的临时文件路径（writeManyAtomic 内部复用，外部勿传）
 * 返回 { tmp, backup|null }。
 */
function writeFileAtomicWith(fsRename, path, data, opts = {}) {
    const tmp = opts._reuseTmp || `${path}.${process.pid}.tmp`;
    try {
        if (!opts._reuseTmp) {
            const fd = openSync(tmp, 'w');
            try {
                writeSync(fd, data);
                fsyncSync(fd); // 落盘后才 rename，避免"rename 了但内容还在页缓存"
            } finally {
                closeSync(fd);
            }
        }
        const backup = opts.noBackup ? null : backupExisting(path);
        renameOver(tmp, path, fsRename);
        return { tmp, backup };
    } catch (e) {
        cleanupTmp(tmp);
        throw e;
    }
}

/**
 * 多文件原子写：先全部落临时文件（各自 fsync），再逐个 rename。
 * 把"写到第 4 个文件时崩溃"的窗口从 N 次完整写压缩到 N 次 rename（后者快几个量级）。
 * 任一 rename 失败：已 rename 的保留（新内容），未 rename 的清理临时文件并抛错，
 * 错误对象带 partialWrites 数组告知调用方哪些已成功。
 */
function writeManyAtomicWith(fsRename, entries, opts = {}) {
    const tmps = [];
    try {
        for (const [path, data] of entries) {
            const tmp = `${path}.${process.pid}.tmp`;
            const fd = openSync(tmp, 'w');
            try {
                writeSync(fd, data);
                fsyncSync(fd);
            } finally {
                closeSync(fd);
            }
            tmps.push({ path, tmp });
        }
    } catch (e) {
        for (const { tmp } of tmps) cleanupTmp(tmp);
        throw e;
    }
    const done = [];
    try {
        for (const { path, tmp } of tmps) {
            writeFileAtomicWith(fsRename, path, undefined, { ...opts, _reuseTmp: tmp });
            done.push(path);
        }
    } catch (e) {
        for (const { tmp } of tmps) cleanupTmp(tmp);
        e.partialWrites = [...done]; // 告知调用方哪些已成功
        throw e;
    }
    return { written: done };
}

/** 安全读 JSON：坏文件改名留档 <name>.corrupt-<ts>.json 后抛可读错误。
 *  与"解析失败静默回退 []"划清界限——静默回退会让上游以为数据是空的。 */
function readJsonSafeWith(fsRename, path) {
    let raw;
    try {
        raw = readFileSync(path, 'utf8');
    } catch (e) {
        throw new Error(`读取失败：${path}（${e.code || e.message}）`);
    }
    try {
        return JSON.parse(raw);
    } catch (e) {
        const corrupt = `${path}.corrupt-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
        try { fsRename(path, corrupt); } catch { /* 留档失败不掩盖解析错误 */ }
        throw new Error(`JSON 解析失败：${path}（坏文件已留档为 ${basename(corrupt)}）：${e.message}`);
    }
}

/** 工厂：注入 rename 实现，供故障注入测试。 */
export function createAtomicWrite(fsRename = renameSync) {
    return {
        writeFileAtomic: (path, data, opts) => writeFileAtomicWith(fsRename, path, data, opts),
        writeManyAtomic: (entries, opts) => writeManyAtomicWith(fsRename, entries, opts),
        readJsonSafe: (path) => readJsonSafeWith(fsRename, path),
        /** JSON 便捷封装：两空格缩进 + 末尾换行（与仓库现有 JSON 口径一致）。 */
        writeJsonAtomic: (path, value, opts) =>
            writeFileAtomicWith(fsRename, path, JSON.stringify(value, opts?.indent ?? 2) + '\n', opts),
    };
}

/** 生产实例（真实 rename）。 */
export const atomicWrite = createAtomicWrite();
export const { writeFileAtomic, writeManyAtomic, readJsonSafe, writeJsonAtomic } = atomicWrite;
