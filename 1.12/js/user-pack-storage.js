// user-pack-storage.js — 「我的题包」IndexedDB 存储层（v1.12 S3 / T5.1）
//
// 目标：
//   1. 题包走 IndexedDB（库 hspcb-packs / 对象仓库 user_questions，索引 by_subject、by_source）；
//   2. IndexedDB 不可用（隐私模式 / 老浏览器 / 打开失败）时自动回退 localStorage，
//      接口语义完全一致，getAll() 等价；
//   3. 首次打开时把 localStorage 里已有的题包搬进 IndexedDB，**保留 localStorage 副本**
//      （可回退），并写入迁移标记键 hspcb.st.user_questions.migrated。
//
// 存储约定：
//   · 题包记录 { id, subject, knowledgePoints[], qType, question, options[], answer,
//                analysis, pairs[], items[], judgeMode, source, importedFrom,
//                createdAt, masteryLevel }
//   · localStorage 兜底键：hspcb.st.user_questions（经 window.HSPCBStore 命名空间访问，
//     与 1.12/js/progress.js 的 HSPCBStore 共用一套「hspcb.st.」前缀约定）。
//
// 用法：
//   await HSPCBPackStore.open();
//   await HSPCBPackStore.put(record);
//   var list = await HSPCBPackStore.getAll();
window.HSPCBPackStore = (function () {
    'use strict';

    var DB_NAME = 'hspcb-packs';
    var DB_VERSION = 1;
    var STORE = 'user_questions';

    // 经 HSPCBStore 访问 → 实际键名 hspcb.st.user_questions / hspcb.st.user_questions.migrated
    var LS_KEY = 'user_questions';
    var LS_MIGRATED_KEY = 'user_questions.migrated';

    var backend = 'localstorage';
    var dbPromise = null;
    var openState = null;

    /* ---------------- localStorage 兜底（走 HSPCBStore，避免裸 localStorage 调用） ---------------- */

    function lsGet(key) {
        try {
            if (window.HSPCBStore && typeof window.HSPCBStore.get === 'function') {
                return window.HSPCBStore.get(key);
            }
        } catch (e) { /* 隐私模式等：当作没有数据 */ }
        return null;
    }

    function lsSet(key, value) {
        try {
            if (window.HSPCBStore && typeof window.HSPCBStore.set === 'function') {
                return window.HSPCBStore.set(key, value);
            }
        } catch (e) { /* ignore */ }
        return false;
    }

    function lsList() {
        var raw = lsGet(LS_KEY);
        if (!raw) return [];
        try {
            var parsed = JSON.parse(raw);
            return Array.isArray(parsed) ? parsed : [];
        } catch (e) {
            return [];
        }
    }

    function lsWrite(list) {
        lsSet(LS_KEY, JSON.stringify(list));
        return list;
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
                if (!db.objectStoreNames.contains(STORE)) {
                    var os = db.createObjectStore(STORE, { keyPath: 'id' });
                    try { os.createIndex('by_subject', 'subject', { unique: false }); } catch (e) { /* ignore */ }
                    try { os.createIndex('by_source', 'source', { unique: false }); } catch (e) { /* ignore */ }
                }
            };
            req.onsuccess = function () { resolve(req.result); };
            req.onerror = function () { resolve(null); };
            req.onblocked = function () { resolve(null); };
        });
        return dbPromise;
    }

    function withStore(mode, fn) {
        return openDb().then(function (db) {
            if (!db) throw new Error('IndexedDB 不可用');
            return new Promise(function (resolve, reject) {
                var tx;
                try {
                    tx = db.transaction(STORE, mode);
                } catch (e) {
                    reject(e);
                    return;
                }
                var store = tx.objectStore(STORE);
                var out;
                try {
                    out = fn(store);
                } catch (e) {
                    reject(e);
                    return;
                }
                tx.oncomplete = function () { resolve(out && out.result !== undefined ? out.result : out); };
                tx.onerror = function () { reject(tx.error); };
                tx.onabort = function () { reject(tx.error); };
            });
        });
    }

    /* ---------------- 迁移：localStorage → IndexedDB（保留副本） ---------------- */

    function migrateFromLocalStorage() {
        return withStore('readwrite', function (store) {
            var legacy = lsList();
            if (!legacy.length) return { moved: 0, total: 0 };
            var moved = 0;
            for (var i = 0; i < legacy.length; i++) {
                var rec = legacy[i];
                if (!rec || !rec.id) continue;
                // 已存在同 id 就不覆盖：IndexedDB 里的数据更新（localStorage 是兜底副本）
                // 用 let 绑定：var 是函数级作用域，循环里的多个请求会共享同一个变量。
                let existing = store.get(rec.id);
                existing.onsuccess = function () {
                    if (!existing.result) {
                        store.put(rec);
                        moved += 1;
                    }
                };
            }
            return { moved: moved, total: legacy.length };
        }).then(function (info) {
            // 标记已迁移（重复执行不再搬运；数据本身按 id 覆盖，天然幂等）
            if (!lsGet(LS_MIGRATED_KEY)) {
                lsSet(LS_MIGRATED_KEY, JSON.stringify({
                    at: new Date().toISOString(),
                    count: info.total
                }));
            }
            return info.total;
        }).catch(function () {
            return 0;
        });
    }

    /* ---------------- 公开 API ---------------- */

    /**
     * 打开存储：优先 IndexedDB，失败自动回退 localStorage。
     * @returns {Promise<{ok: boolean, backend: string, migrated: number}>}
     */
    function open() {
        if (openState) return openState;
        openState = openDb().then(function (db) {
            if (!db) {
                backend = 'localstorage';
                return { ok: true, backend: backend, migrated: 0, fallback: true };
            }
            backend = 'indexeddb';
            return migrateFromLocalStorage().then(function (moved) {
                return { ok: true, backend: backend, migrated: moved };
            });
        }).catch(function () {
            backend = 'localstorage';
            return { ok: true, backend: backend, migrated: 0, fallback: true };
        });
        return openState;
    }

    /** 全部题目（两种后端语义一致）。 */
    function getAll() {
        return open().then(function () {
            if (backend !== 'indexeddb') return lsList();
            return withStore('readonly', function (store) {
                return store.getAll();
            }).catch(function () {
                return lsList();
            });
        });
    }

    /** 按 id 取一道题。 */
    function getById(id) {
        return open().then(function () {
            if (backend !== 'indexeddb') {
                var list = lsList();
                for (var i = 0; i < list.length; i++) {
                    if (list[i] && list[i].id === id) return list[i];
                }
                return null;
            }
            return withStore('readonly', function (store) {
                return store.get(id);
            }).then(function (rec) {
                return rec || null;
            }).catch(function () {
                var fallback = lsList();
                for (var j = 0; j < fallback.length; j++) {
                    if (fallback[j] && fallback[j].id === id) return fallback[j];
                }
                return null;
            });
        });
    }

    /** 写入一道题（按 id 覆盖）。 */
    function put(question) {
        var rec = question;
        return open().then(function () {
            if (backend !== 'indexeddb') {
                var list = lsList();
                var replaced = false;
                for (var i = 0; i < list.length; i++) {
                    if (list[i] && list[i].id === rec.id) {
                        list[i] = rec;
                        replaced = true;
                        break;
                    }
                }
                if (!replaced) list.push(rec);
                lsWrite(list);
                return rec;
            }
            return withStore('readwrite', function (store) {
                store.put(rec);
                return rec;
            }).catch(function () {
                var list = lsList();
                var replaced = false;
                for (var j = 0; j < list.length; j++) {
                    if (list[j] && list[j].id === rec.id) {
                        list[j] = rec;
                        replaced = true;
                        break;
                    }
                }
                if (!replaced) list.push(rec);
                lsWrite(list);
                return rec;
            });
        });
    }

    /** 批量写入，返回写入条数。 */
    function bulkPut(list) {
        var items = Array.isArray(list) ? list : [];
        return open().then(function () {
            if (backend !== 'indexeddb') {
                var current = lsList();
                for (var i = 0; i < items.length; i++) {
                    var rec = items[i];
                    if (!rec || !rec.id) continue;
                    var replaced = false;
                    for (var j = 0; j < current.length; j++) {
                        if (current[j] && current[j].id === rec.id) {
                            current[j] = rec;
                            replaced = true;
                            break;
                        }
                    }
                    if (!replaced) current.push(rec);
                }
                lsWrite(current);
                return items.length;
            }
            return withStore('readwrite', function (store) {
                for (var k = 0; k < items.length; k++) {
                    if (items[k] && items[k].id) store.put(items[k]);
                }
                return items.length;
            }).catch(function () {
                var fallback = lsList();
                for (var n = 0; n < items.length; n++) {
                    if (items[n] && items[n].id) fallback.push(items[n]);
                }
                lsWrite(fallback);
                return items.length;
            });
        });
    }

    /** 删除一道题。 */
    function remove(id) {
        return open().then(function () {
            if (backend !== 'indexeddb') {
                var list = lsList().filter(function (x) { return !x || x.id !== id; });
                lsWrite(list);
                return true;
            }
            return withStore('readwrite', function (store) {
                store.delete(id);
                return true;
            }).catch(function () {
                lsWrite(lsList().filter(function (x) { return !x || x.id !== id; }));
                return true;
            });
        });
    }

    /** 清空题包。 */
    function clear() {
        return open().then(function () {
            if (backend !== 'indexeddb') {
                lsWrite([]);
                return true;
            }
            return withStore('readwrite', function (store) {
                store.clear();
                return true;
            }).catch(function () {
                lsWrite([]);
                return true;
            });
        });
    }

    /** 题包题数。 */
    function count() {
        return open().then(function () {
            if (backend !== 'indexeddb') return lsList().length;
            return withStore('readonly', function (store) {
                return store.count();
            }).catch(function () {
                return lsList().length;
            });
        });
    }

    /** 导出全量题包（备份/换机用）。 */
    function exportAll() {
        return getAll().then(function (list) {
            return {
                app: 'hspcb',
                kind: 'user-pack',
                schemaVersion: 1,
                exportedAt: new Date().toISOString(),
                backend: backend,
                questions: list || []
            };
        });
    }

    /** 导入全量题包（按 id 覆盖），返回导入条数。 */
    function importAll(list) {
        var items = Array.isArray(list) ? list : [];
        return bulkPut(items);
    }

    return {
        DB_NAME: DB_NAME,
        STORE: STORE,
        LS_KEY: LS_KEY,
        LS_MIGRATED_KEY: LS_MIGRATED_KEY,
        open: open,
        getAll: getAll,
        getById: getById,
        put: put,
        bulkPut: bulkPut,
        remove: remove,
        clear: clear,
        count: count,
        exportAll: exportAll,
        importAll: importAll,
        get backendName() { return backend; }
    };
})();
