// storage-migration.js — 既有学习数据 localStorage → IndexedDB 迁移层（v1.12 T5.1）
//
// 背景（优化方案 §9.1）：19 个模块把错题本、SM-2 闪卡队列、3500 词词汇进度全塞在
// localStorage，长期逼近 5MB 配额。IndexedDB 是正解，但既有读写方
// （error-notebook.js / spaced-repetition.js / english-vocabulary.js）本轮没有改动权限，
// 因此本文件采取「**只搬不删**」的非破坏式迁移：
//
//   1. DOMContentLoaded 后把三类既有数据复制进 IndexedDB（库 hspcb-migration）；
//   2. **保留 localStorage 原数据不动** —— 既有模块照常读写，回退零成本；
//   3. 同时在 IndexedDB 的 migration_snapshot 仓库存一份原始字符串快照，供回退；
//   4. 迁移幂等：按主键 put，重复执行不产生重复数据；源数据未变化时直接跳过。
//
// 迁移的三类数据与键名（详见最终报告）：
//   · 错题本        hspcb_error_notebook      → { errors: [...], redoStats: {...} }
//   · SM-2 闪卡队列 hspcb_spaced_repetition    → { [cardId]: { lastReview, reviewCount, nextReview, mastery } }
//   · 词汇进度      hspcb_english_vocabulary  → { known: {word:true}, reviewLater: {word:true}, masteredCount }
//
// 目标对象仓库：
//   error_notebook / error_notebook_meta / sm2_cards / vocab_progress / migration_snapshot
window.HSPCBMigration = (function () {
    'use strict';

    var DB_NAME = 'hspcb-migration';
    var DB_VERSION = 1;
    var STORES = ['error_notebook', 'error_notebook_meta', 'sm2_cards', 'vocab_progress', 'migration_snapshot'];
    var MARKER_KEY = 'migration.v1';

    /** 三类迁移源：localStorage 键 → 目标仓 / 解析方式。 */
    var SOURCES = [
        { key: 'hspcb_error_notebook', store: 'error_notebook', kind: 'errorNotebook', label: '错题本' },
        { key: 'hspcb_spaced_repetition', store: 'sm2_cards', kind: 'sm2', label: 'SM-2 闪卡队列' },
        { key: 'hspcb_english_vocabulary', store: 'vocab_progress', kind: 'vocabulary', label: '词汇进度' }
    ];

    var dbPromise = null;
    var lastResult = null;

    /* ---------------- 存储读取（HSPCBStore 优先，裸 key 兜底） ---------------- */

    function readSource(key) {
        var raw = null;
        try {
            if (window.HSPCBStore && typeof window.HSPCBStore.get === 'function') {
                raw = window.HSPCBStore.get(key);
            }
        } catch (e) { raw = null; }
        if (raw == null) {
            try {
                // HSPCBStore 不可用时的兜底：直接读旧裸 key
                raw = window.localStorage[key];
            } catch (e) { raw = null; }
        }
        return raw;
    }

    function readMarker() {
        var raw = null;
        try {
            if (window.HSPCBStore && typeof window.HSPCBStore.get === 'function') {
                raw = window.HSPCBStore.get(MARKER_KEY);
            }
        } catch (e) { raw = null; }
        if (!raw) return {};
        try {
            var obj = JSON.parse(raw);
            return (obj && typeof obj === 'object') ? obj : {};
        } catch (e) {
            return {};
        }
    }

    function writeMarker(obj) {
        try {
            if (window.HSPCBStore && typeof window.HSPCBStore.set === 'function') {
                window.HSPCBStore.set(MARKER_KEY, JSON.stringify(obj));
            }
        } catch (e) { /* 配额满：忽略，迁移本身已落到 IndexedDB */ }
    }

    /** 稳定短哈希：用来判断源数据是否变化（变化了才需要重搬）。 */
    function hashText(text) {
        var h = 5381;
        var s = String(text == null ? '' : text);
        for (var i = 0; i < s.length; i++) {
            h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
        }
        return h.toString(36);
    }

    /* ---------------- IndexedDB ---------------- */

    function idbFactory() {
        return (window.indexedDB || window.mozIndexedDB || window.webkitIndexedDB || null);
    }

    function openDb() {
        if (dbPromise) return dbPromise;
        dbPromise = new Promise(function (resolve) {
            var idb = idbFactory();
            if (!idb) { resolve(null); return; }
            var req;
            try {
                req = idb.open(DB_NAME, DB_VERSION);
            } catch (e) {
                resolve(null);
                return;
            }
            req.onupgradeneeded = function (ev) {
                var db = ev.target.result;
                for (var i = 0; i < STORES.length; i++) {
                    var name = STORES[i];
                    if (db.objectStoreNames.contains(name)) continue;
                    db.createObjectStore(name, { keyPath: name === 'error_notebook_meta' || name === 'migration_snapshot' ? 'key' : 'id' });
                }
            };
            req.onsuccess = function () { resolve(req.result); };
            req.onerror = function () { resolve(null); };
            req.onblocked = function () { resolve(null); };
        });
        return dbPromise;
    }

    /** 在指定仓库里批量 put（幂等：同主键覆盖）。 */
    function putMany(storeName, records) {
        if (!records.length) return Promise.resolve(0);
        return openDb().then(function (db) {
            if (!db) throw new Error('IndexedDB 不可用');
            return new Promise(function (resolve, reject) {
                var tx;
                try {
                    tx = db.transaction(storeName, 'readwrite');
                } catch (e) {
                    reject(e);
                    return;
                }
                var store = tx.objectStore(storeName);
                for (var i = 0; i < records.length; i++) store.put(records[i]);
                tx.oncomplete = function () { resolve(records.length); };
                tx.onerror = function () { reject(tx.error); };
                tx.onabort = function () { reject(tx.error); };
            });
        });
    }

    /** 读取一个仓库的全部记录。 */
    function getStore(storeName) {
        return openDb().then(function (db) {
            if (!db) return [];
            return new Promise(function (resolve) {
                var tx;
                try {
                    tx = db.transaction(storeName, 'readonly');
                } catch (e) {
                    resolve([]);
                    return;
                }
                var req = tx.objectStore(storeName).getAll();
                req.onsuccess = function () { resolve(req.result || []); };
                req.onerror = function () { resolve([]); };
            });
        });
    }

    /* ---------------- 数据形状解析 ---------------- */

    /** 错题本：{ errors: [...], redoStats: {...} } → 逐条错误记录 + redoStats 元记录。 */
    function parseErrorNotebook(raw) {
        var data;
        try {
            data = JSON.parse(raw);
        } catch (e) {
            return { records: [], meta: [], error: 'JSON 解析失败：' + e.message };
        }
        if (!data || typeof data !== 'object') {
            return { records: [], meta: [], error: '数据不是对象' };
        }
        var errors = Array.isArray(data.errors) ? data.errors : (Array.isArray(data) ? data : []);
        var records = [];
        for (var i = 0; i < errors.length; i++) {
            var e = errors[i];
            if (!e || typeof e !== 'object') continue;
            var rec = {};
            for (var k in e) {
                if (Object.prototype.hasOwnProperty.call(e, k)) rec[k] = e[k];
            }
            if (!rec.id) rec.id = 'err_' + String(rec.questionId || 'unknown') + '_' + i;
            records.push(rec);
        }
        var meta = [];
        if (data.redoStats && typeof data.redoStats === 'object') {
            meta.push({ key: 'redoStats', value: data.redoStats });
        }
        return { records: records, meta: meta, error: '' };
    }

    /** SM-2 闪卡队列：{ [cardId]: { lastReview, reviewCount, nextReview, mastery } } → 逐卡记录。 */
    function parseSm2(raw) {
        var data;
        try {
            data = JSON.parse(raw);
        } catch (e) {
            return { records: [], error: 'JSON 解析失败：' + e.message };
        }
        if (!data || typeof data !== 'object') {
            return { records: [], error: '数据不是对象' };
        }
        var records = [];
        if (Array.isArray(data)) {
            for (var i = 0; i < data.length; i++) {
                var item = data[i];
                if (!item || typeof item !== 'object') continue;
                var rec = { id: String(item.id || ('sr_' + i)) };
                for (var k in item) {
                    if (Object.prototype.hasOwnProperty.call(item, k) && k !== 'id') rec[k] = item[k];
                }
                records.push(rec);
            }
            return { records: records, error: '' };
        }
        for (var key in data) {
            if (!Object.prototype.hasOwnProperty.call(data, key)) continue;
            var card = data[key];
            if (!card || typeof card !== 'object') continue;
            var out = { id: String(key) };
            for (var ck in card) {
                if (Object.prototype.hasOwnProperty.call(card, ck)) out[ck] = card[ck];
            }
            records.push(out);
        }
        return { records: records, error: '' };
    }

    /** 词汇进度：{ known: {word:true}, reviewLater: {word:true}, masteredCount } → 逐词记录。 */
    function parseVocabulary(raw) {
        var data;
        try {
            data = JSON.parse(raw);
        } catch (e) {
            return { records: [], error: 'JSON 解析失败：' + e.message };
        }
        if (!data || typeof data !== 'object') {
            return { records: [], error: '数据不是对象' };
        }
        var known = (data.known && typeof data.known === 'object') ? data.known : {};
        var later = (data.reviewLater && typeof data.reviewLater === 'object') ? data.reviewLater : {};
        var words = {};
        var k;
        for (k in known) {
            if (Object.prototype.hasOwnProperty.call(known, k)) words[k] = true;
        }
        for (k in later) {
            if (Object.prototype.hasOwnProperty.call(later, k)) words[k] = true;
        }
        var records = [];
        for (var w in words) {
            if (!Object.prototype.hasOwnProperty.call(words, w)) continue;
            records.push({
                id: String(w),
                known: known[w] === true,
                reviewLater: later[w] === true
            });
        }
        return { records: records, error: '' };
    }

    /* ---------------- 迁移主流程 ---------------- */

    /**
     * 执行迁移（幂等）。
     * @returns {Promise<{ok: boolean, backend: string, migrated: object, skipped: object[]}>}
     */
    function migrate(options) {
        var opts = options || {};
        var force = !!opts.force;
        return openDb().then(function (db) {
            if (!db) {
                lastResult = {
                    ok: false,
                    backend: 'none',
                    reason: 'IndexedDB 不可用，迁移未执行（localStorage 原数据不受影响）',
                    migrated: {},
                    skipped: SOURCES.map(function (s) { return { key: s.key, reason: 'IndexedDB 不可用' }; })
                };
                return lastResult;
            }
            var marker = force ? {} : readMarker();
            var migrated = {};
            var skipped = [];
            var jobs = [];

            for (var i = 0; i < SOURCES.length; i++) {
                (function (source) {
                    var raw = readSource(source.key);
                    if (raw == null || raw === '') {
                        skipped.push({ key: source.key, reason: 'localStorage 中没有该键' });
                        migrated[source.kind] = 0;
                        return;
                    }
                    var digest = hashText(raw);
                    var prev = marker[source.key];
                    if (!force && prev && prev.digest === digest && prev.done) {
                        // 源数据没变：跳过搬运（仍然保证 IDB 里有数据）
                        migrated[source.kind] = prev.count || 0;
                        skipped.push({ key: source.key, reason: '已迁移且源数据未变化' });
                        return;
                    }
                    var parsed;
                    if (source.kind === 'errorNotebook') parsed = parseErrorNotebook(raw);
                    else if (source.kind === 'sm2') parsed = parseSm2(raw);
                    else parsed = parseVocabulary(raw);

                    if (parsed.error) {
                        skipped.push({ key: source.key, reason: parsed.error });
                        migrated[source.kind] = 0;
                        return;
                    }
                    var records = parsed.records || [];
                    jobs.push(putMany(source.store, records).then(function (n) {
                        migrated[source.kind] = n;
                        marker[source.key] = { digest: digest, count: n, done: true, at: new Date().toISOString() };
                        // 回退快照：原始字符串原样存进 IndexedDB
                        return putMany('migration_snapshot', [{
                            key: source.key,
                            raw: raw,
                            at: new Date().toISOString(),
                            store: source.store
                        }]);
                    }).catch(function (err) {
                        skipped.push({ key: source.key, reason: '写入 IndexedDB 失败：' + (err && err.message ? err.message : '未知错误') });
                        migrated[source.kind] = 0;
                    }));

                    if (parsed.meta && parsed.meta.length) {
                        jobs.push(putMany('error_notebook_meta', parsed.meta).catch(function () { }));
                    }
                })(SOURCES[i]);
            }

            return Promise.all(jobs).then(function () {
                marker.migratedAt = new Date().toISOString();
                writeMarker(marker);
                lastResult = {
                    ok: true,
                    backend: 'indexeddb',
                    migrated: migrated,
                    skipped: skipped,
                    marker: marker
                };
                return lastResult;
            });
        }).catch(function (err) {
            lastResult = {
                ok: false,
                backend: 'indexeddb',
                reason: err && err.message ? err.message : '未知错误',
                migrated: {},
                skipped: []
            };
            return lastResult;
        });
    }

    /** 读回迁移结果（给 e2e / 调试用）。 */
    function readAll() {
        return Promise.all([
            getStore('error_notebook'),
            getStore('error_notebook_meta'),
            getStore('sm2_cards'),
            getStore('vocab_progress')
        ]).then(function (r) {
            return {
                errorNotebook: r[0],
                errorNotebookMeta: r[1],
                sm2Cards: r[2],
                vocabulary: r[3]
            };
        });
    }

    /**
     * 回退：把 IndexedDB 里保存的 localStorage 快照写回 localStorage。
     * @param {string} key 源键名（如 hspcb_error_notebook）；留空则回退全部
     */
    function restoreSnapshot(key) {
        return getStore('migration_snapshot').then(function (rows) {
            var done = [];
            for (var i = 0; i < rows.length; i++) {
                if (key && rows[i].key !== key) continue;
                try {
                    if (window.HSPCBStore && typeof window.HSPCBStore.set === 'function') {
                        window.HSPCBStore.set(rows[i].key, rows[i].raw);
                    } else {
                        window.localStorage[rows[i].key] = rows[i].raw;
                    }
                    done.push(rows[i].key);
                } catch (e) { /* 配额满：跳过 */ }
            }
            return done;
        });
    }

    function autoMigrate() {
        if (!window.indexedDB && !window.mozIndexedDB && !window.webkitIndexedDB) return;
        migrate().then(function (res) {
            if (res && res.ok) {
                var total = 0;
                for (var k in res.migrated) {
                    if (Object.prototype.hasOwnProperty.call(res.migrated, k)) total += res.migrated[k] || 0;
                }
                if (total > 0) {
                    console.info('[HSPCBMigration] 已迁移 ' + total + ' 条既有学习数据到 IndexedDB（localStorage 原数据保留，可回退）');
                }
            }
        }).catch(function (e) {
            console.warn('[HSPCBMigration] 迁移失败（不影响原有功能）', e);
        });
    }

    if (typeof document !== 'undefined') {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', autoMigrate);
        } else {
            autoMigrate();
        }
    }

    return {
        DB_NAME: DB_NAME,
        STORES: STORES,
        SOURCES: SOURCES,
        MARKER_KEY: MARKER_KEY,
        migrate: migrate,
        readAll: readAll,
        getStore: getStore,
        restoreSnapshot: restoreSnapshot,
        get lastResult() { return lastResult; }
    };
})();
