// progress.js — HSPCB 统一学习进度存储 (Phase A / A5)
// 目标:
// 1. 唯一权威 key 前缀 hspcb.v2.*
// 2. 启动时从 v1 裸 key 迁移
// 3. 提供 export/import，便于换机与备份
// 用法:
// <script src="js/progress.js"></script>
// HSPCBProgress.get('wrongQuestions')
// HSPCBProgress.append('wrongQuestions', item)
// ES5 兼容, 零依赖

window.HSPCBProgress = (function () {
    'use strict';

    var NS = 'hspcb.v2.';
    var SCHEMA_VERSION = 2;
    var MIGRATED_FLAG = NS + 'migratedFromV1';

    /** 默认结构 */
    var DEFAULTS = {
        theme: 'auto', /* T1.1：首装跟随系统；已有用户保留现值 */
        wrongQuestions: [],
        notes: [],
        examHistory: [],
        quizRecords: [],
        dailyCheckin: [],
        studyTime: [],
        toolsUsed: [],
        openAnswerRecords: [],
        gameScores: {},
        moduleStats: {},
        coverageSnapshots: [],
        variationChains: [],
        selfScoreSessions: [],
        sprintMode: null,
        settings: {
            schemaVersion: 1,
            theme: null,
            appearance: { themePack: 'none' },
            notifications: { master: true, providers: {} },
            plugins: { enabled: true, disabled: {} },
            dashboard: { layout: [] },
            schedule: { file: null, prepMinutes: 10 },
            automation: { enabled: true, rules: {} },
            security: { lockPin: null }
        },
        meta: { schemaVersion: SCHEMA_VERSION, updatedAt: null }
    };

 /** v1 key → v2 path 映射（仅列表/对象，字符串主题单独处理） */
    var V1_MAP = [
        // 错题: 多源合并
        { v1: 'hspcb_wrong_records', v2: 'wrongQuestions', merge: true },
        // 错题本主档是 {errors:[],redoStats:{}} 对象；不取 errors 会把对象键当成错题混进数组
        { v1: 'hspcb_error_notebook', v2: 'wrongQuestions', merge: true, wrap: function (val) {
            if (Array.isArray(val)) return val;
            return (val && Array.isArray(val.errors)) ? val.errors : [];
        } },
        { v1: 'wrongPhotosynthesis', v2: 'wrongQuestions', merge: true, wrap: function (arr, v1key) {
            if (!Array.isArray(arr)) return [];
            return arr.map(function (x) {
                return Object.assign({ sourceModule: 'photosynthesis', legacyKey: v1key }, x);
            });
        } },
        { v1: 'photo_wrong_answers', v2: 'wrongQuestions', merge: true, wrap: function (arr, v1key) {
            if (!Array.isArray(arr)) return [];
            return arr.map(function (x) {
                return Object.assign({ sourceModule: 'photo', legacyKey: v1key }, x);
            });
        } },

        // 笔记
        { v1: 'hspcb_notes', v2: 'notes', merge: true },
        { v1: 'hspcb_notebook', v2: 'notes', merge: true },

        // 考试/练习历史
        { v1: 'hspcb_exam_history', v2: 'examHistory', merge: true },
        { v1: 'mockExamHistory', v2: 'examHistory', merge: true, wrap: function (arr, v1key) {
            if (!Array.isArray(arr)) return [];
            return arr.map(function (x) {
                return Object.assign({ sourceModule: 'mock-exam', legacyKey: v1key }, x);
            });
        } },

        // 刷题
        { v1: 'hspcb_quiz_records', v2: 'quizRecords', merge: true },
        { v1: 'examPractice_stats', v2: 'moduleStats.examPractice', merge: false },
        { v1: 'genetics_history', v2: 'moduleStats.genetics.history', merge: false },
        { v1: 'genetics_score', v2: 'moduleStats.genetics.score', merge: false },
        { v1: 'safety_history', v2: 'moduleStats.chemSafety.history', merge: false },
        { v1: 'equationFavorites', v2: 'moduleStats.equationFavorites', merge: false },
        { v1: 'cn_sentence_correction_history', v2: 'moduleStats.cnSentence.history', merge: false },

        // 打卡 / 时长 / 工具
        { v1: 'hspcb_daily_checkin', v2: 'dailyCheckin', merge: true },
        { v1: 'dailyLearningState', v2: 'moduleStats.dailyLearning', merge: false },
        { v1: 'hspcb_study_time', v2: 'studyTime', merge: true },
        { v1: 'hspcb_tools_used', v2: 'toolsUsed', merge: true },
        { v1: 'hspcb_open_answer_records', v2: 'openAnswerRecords', merge: true },
        { v1: 'hspcb_recitation_scores', v2: 'moduleStats.recitation', merge: false },
        { v1: 'photo_score', v2: 'moduleStats.photoScore', merge: false },
        { v1: 'hspcb_spaced_repetition', v2: 'moduleStats.spacedRepetition', merge: false },
        { v1: 'hspcb_scratchpad_data', v2: 'moduleStats.scratchpad', merge: false },

        // 游戏
        { v1: 'hspcb_game_scores', v2: 'gameScores', merge: true },
        { v1: 'hspcb_concept_game_best', v2: 'gameScores.concept', merge: false },
        { v1: 'hspcb_card_game_best', v2: 'gameScores.card', merge: false }
    ];

    var THEME_KEYS = [
        { v1: 'hspcb_theme', path: 'theme' },
        { v1: 'hspcb_dark_mode', path: 'theme', map: function (v) { return (v === '1' || v === 'true') ? 'dark' : 'light'; } }
    ];

    function storageAvailable() {
        try {
            var k = NS + '__probe';
            localStorage.setItem(k, '1');
            localStorage.removeItem(k);
            return true;
        } catch (e) {
            return false;
        }
    }

    function safeParse(raw, fallback) {
        if (raw == null || raw === '') return fallback;
        try {
            var v = JSON.parse(raw);
            return v == null ? fallback : v;
        } catch (e) {
            return fallback;
        }
    }

    function clone(obj) {
        return JSON.parse(JSON.stringify(obj));
    }

    function getByPath(obj, path) {
        var parts = path.split('.');
        var cur = obj;
        for (var i = 0; i < parts.length; i++) {
            if (cur == null || typeof cur !== 'object') return undefined;
            cur = cur[parts[i]];
        }
        return cur;
    }

    function setByPath(obj, path, value) {
        var parts = path.split('.');
        var cur = obj;
        for (var i = 0; i < parts.length - 1; i++) {
            var p = parts[i];
            if (cur[p] == null || typeof cur[p] !== 'object') cur[p] = {};
            cur = cur[p];
        }
        cur[parts[parts.length - 1]] = value;
    }

 /** 读取整个进度对象（内存缓存 + localStorage） */
    var _cache = null;

    function loadAll() {
        if (_cache) return _cache;
        if (!storageAvailable()) {
            _cache = clone(DEFAULTS);
            return _cache;
        }
        var raw = localStorage.getItem(NS + 'progress');
        var data = safeParse(raw, null);
        if (!data || typeof data !== 'object') {
            data = clone(DEFAULTS);
        }
        // 补默认字段
        for (var k in DEFAULTS) {
            if (data[k] === undefined) data[k] = clone(DEFAULTS[k]);
        }
        _cache = data;
        return _cache;
    }

    function saveAll() {
        if (!storageAvailable() || !_cache) return false;
        _cache.meta = _cache.meta || {};
        _cache.meta.schemaVersion = SCHEMA_VERSION;
        _cache.meta.updatedAt = new Date().toISOString();
        try {
            localStorage.setItem(NS + 'progress', JSON.stringify(_cache));
            return true;
        } catch (e) {
            console.error('HSPCBProgress.saveAll 失败', e);
            return false;
        }
    }

    function get(path, fallback) {
        var data = loadAll();
        if (!path) return data;
        var v = getByPath(data, path);
        return v === undefined ? fallback : v;
    }

    function set(path, value) {
        var data = loadAll();
        setByPath(data, path, value);
        return saveAll();
    }

    function append(path, item) {
        var data = loadAll();
        var arr = getByPath(data, path);
        if (!Array.isArray(arr)) {
            arr = [];
            setByPath(data, path, arr);
        }
        arr.push(item);
        return saveAll();
    }

    function mergeArray(path, items, idKey) {
        if (!Array.isArray(items)) return 0;
        var data = loadAll();
        var arr = getByPath(data, path);
        if (!Array.isArray(arr)) {
            arr = [];
            setByPath(data, path, arr);
        }
        var seen = {};
        if (idKey) {
            for (var i = 0; i < arr.length; i++) {
                if (arr[i] && arr[i][idKey] != null) seen[arr[i][idKey]] = true;
            }
        }
        var added = 0;
        for (var j = 0; j < items.length; j++) {
            var it = items[j];
            if (!it) continue;
            if (idKey && it[idKey] != null && seen[it[idKey]]) continue;
            if (idKey && it[idKey] != null) seen[it[idKey]] = true;
            arr.push(it);
            added += 1;
        }
        saveAll();
        return added;
    }

    function uniqueById(list, idKey) {
        var seen = {};
        var out = [];
        for (var i = 0; i < list.length; i++) {
            var it = list[i];
            if (!it || typeof it !== 'object') continue;
            var id = idKey && it[idKey] != null ? it[idKey] : JSON.stringify(it);
            if (seen[id]) continue;
            seen[id] = true;
            out.push(it);
        }
        return out;
    }

 /* ── v1 → v2 迁移 ── */

    function readV1(key) {
        try {
            return localStorage.getItem(key);
        } catch (e) {
            return null;
        }
    }

    function migrateFromV1(options) {
        options = options || {};
        var force = !!options.force;
        var removeLegacy = !!options.removeLegacy;
        if (!storageAvailable()) {
            return { migrated: false, reason: 'storage-unavailable', merged: {} };
        }
        if (!force && localStorage.getItem(MIGRATED_FLAG) === '1') {
            return { migrated: false, reason: 'already-done', merged: {} };
        }

        var data = loadAll();
        var merged = {};
        var touchedLegacy = [];

        // theme
        for (var t = 0; t < THEME_KEYS.length; t++) {
            var tk = THEME_KEYS[t];
            var rawTheme = readV1(tk.v1);
            if (rawTheme == null) continue;
            var themeVal = tk.map ? tk.map(rawTheme) : rawTheme;
            if (themeVal === 'dark' || themeVal === 'light') {
                data.theme = themeVal;
                merged[tk.v1] = themeVal;
                touchedLegacy.push(tk.v1);
            }
        }

        for (var i = 0; i < V1_MAP.length; i++) {
            var m = V1_MAP[i];
            var raw = readV1(m.v1);
            if (raw == null) continue;
            var parsed = safeParse(raw, null);
            if (parsed == null) continue;

            var value = m.wrap ? m.wrap(parsed, m.v1) : parsed;

            if (m.merge) {
                var idKey = 'id';
                var existing = getByPath(data, m.v2);
                if (!Array.isArray(existing)) {
                    setByPath(data, m.v2, Array.isArray(value) ? value.slice() : []);
                } else if (Array.isArray(value)) {
                    setByPath(data, m.v2, uniqueById(existing.concat(value), idKey));
                } else if (value && typeof value === 'object') {
                    var obj = getByPath(data, m.v2);
                    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
                        for (var key in value) {
                            if (obj[key] === undefined) obj[key] = value[key];
                        }
                    } else {
                        setByPath(data, m.v2, value);
                    }
                }
            } else {
                if (getByPath(data, m.v2) === undefined) {
                    setByPath(data, m.v2, value);
                }
            }
            merged[m.v1] = m.v2;
            touchedLegacy.push(m.v1);
        }

        saveAll();
        try {
            localStorage.setItem(MIGRATED_FLAG, '1');
        } catch (e) { /* ignore */ }

        // 搬迁后可选删除旧裸 key。
        // 默认保留（便于回滚），但保留旧 key 会与"清除学习数据"语义冲突——
        // 清除后旧 key 仍在，任何直读裸 key 的代码都会看到"已清除"的数据。
        // 传入 { removeLegacy: true } 时，搬迁成功即删除本次搬迁涉及的裸 key。
        var removedLegacy = [];
        if (removeLegacy) {
            for (var r = 0; r < touchedLegacy.length; r++) {
                try {
                    localStorage.removeItem(touchedLegacy[r]);
                    removedLegacy.push(touchedLegacy[r]);
                } catch (e) { /* ignore */ }
            }
        }

        return { migrated: true, merged: merged, removedLegacy: removedLegacy };
    }

 /* ── 导出 / 导入 ── */

    function exportData() {
        var data = clone(loadAll());
        data.__export = {
            app: 'hspcb',
            schemaVersion: SCHEMA_VERSION,
            exportedAt: new Date().toISOString()
        };
        return data;
    }

    function exportJSON(pretty) {
        return JSON.stringify(exportData(), null, pretty === false ? 0 : 2);
    }

    /* ── 导入净化（v1.4 安全加固）：schema 白名单 + 形状/上限校验 ──
       备份文件是不可信输入——恶意 JSON 可借 __proto__ / 未知键 / 超长字符串
       注入存储，再经 innerHTML 渲染面变成 XSS 载荷。导入前先过白名单。 */
    var IMPORT_DANGEROUS_KEYS = { __proto__: 1, constructor: 1, prototype: 1 };
    var IMPORT_ARRAY_KEYS = ['wrongQuestions', 'notes', 'examHistory', 'quizRecords', 'dailyCheckin',
        'studyTime', 'toolsUsed', 'openAnswerRecords', 'coverageSnapshots', 'variationChains', 'selfScoreSessions'];
    var IMPORT_OBJECT_KEYS = ['gameScores', 'moduleStats'];
    var IMPORT_MAX_ARRAY = 5000;
    var IMPORT_MAX_ITEM_CHARS = 4000;
    var IMPORT_MAX_OBJECT_KEYS = 500;

    function importSafePrimitive(v) {
        var t = typeof v;
        if (t === 'string') return v.length <= IMPORT_MAX_ITEM_CHARS ? v : v.slice(0, IMPORT_MAX_ITEM_CHARS);
        if (t === 'number') return isFinite(v) ? v : 0;
        if (t === 'boolean' || v === null) return v;
        return undefined; // function / symbol / 其他一律拒绝
    }

 /** 深度净化一个「纯数据」值：只保留白名单形状，剥危险键，施加上限。 */
    function importSanitizeValue(v, depth) {
        if (depth > 3) return undefined;
        if (Array.isArray(v)) {
            if (v.length > IMPORT_MAX_ARRAY) v = v.slice(0, IMPORT_MAX_ARRAY);
            var out = [];
            for (var i = 0; i < v.length; i++) {
                var item = importSanitizeValue(v[i], depth + 1);
                if (item !== undefined) out.push(item);
            }
            return out;
        }
        if (v && typeof v === 'object') {
            var keys = Object.keys(v);
            if (keys.length > IMPORT_MAX_OBJECT_KEYS) keys = keys.slice(0, IMPORT_MAX_OBJECT_KEYS);
            var obj = {};
            for (var j = 0; j < keys.length; j++) {
                var k = keys[j];
                if (Object.prototype.hasOwnProperty.call(IMPORT_DANGEROUS_KEYS, k)) continue;
                if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
                var sub = importSanitizeValue(v[k], depth + 1);
                if (sub !== undefined) obj[k] = sub;
            }
            return obj;
        }
        return importSafePrimitive(v);
    }

 /** 按进度存储的 schema 净化导入载荷，返回安全副本。 */
    function importSanitize(incoming) {
        var clean = {};
        for (var key in incoming) {
            if (Object.prototype.hasOwnProperty.call(IMPORT_DANGEROUS_KEYS, key)) continue;
            if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
            if (key === 'meta') continue; // 元数据不接受外部值
            if (!(key in DEFAULTS)) continue; // 未知键直接丢弃
            if (key === 'theme') {
                if (incoming[key] === 'light' || incoming[key] === 'dark' || incoming[key] === 'auto') clean.theme = incoming[key];
                continue;
            }
            if (key === 'sprintMode') {
                if (incoming[key] === null || (incoming[key] && typeof incoming[key] === 'object')) {
                    clean.sprintMode = importSanitizeValue(incoming[key], 0);
                }
                continue;
            }
            if (key === 'settings') {
                // v1.5 设置中心：子键白名单，逐键净化
                var SETTINGS_KEYS = ['schemaVersion', 'theme', 'appearance', 'notifications', 'plugins',
                    'dashboard', 'schedule', 'automation', 'security'];
                var sIn = incoming[key];
                if (sIn && typeof sIn === 'object' && !Array.isArray(sIn)) {
                    var sOut = {};
                    for (var si = 0; si < SETTINGS_KEYS.length; si++) {
                        var sk = SETTINGS_KEYS[si];
                        if (sIn[sk] === undefined) continue;
                        sOut[sk] = importSanitizeValue(sIn[sk], 0);
                    }
                    clean.settings = sOut;
                }
                continue;
            }
            var wantArray = IMPORT_ARRAY_KEYS.indexOf(key) >= 0;
            var val = incoming[key];
            if (wantArray) {
                if (Array.isArray(val)) clean[key] = importSanitizeValue(val, 0);
                continue; // 该键应为数组而非数组 → 丢弃
            }
            if (IMPORT_OBJECT_KEYS.indexOf(key) >= 0) {
                if (val && typeof val === 'object' && !Array.isArray(val)) clean[key] = importSanitizeValue(val, 0);
                continue;
            }
            var prim = importSafePrimitive(val);
            if (prim !== undefined) clean[key] = prim;
        }
        return clean;
    }

    /**
 * 导入备份。mode: 'merge' | 'replace'
     */
    function importData(payload, mode) {
        if (!payload || typeof payload !== 'object') {
            return { ok: false, error: 'invalid-payload' };
        }
        var incoming = payload.progress && typeof payload.progress === 'object'
            ? payload.progress
            : payload;
        // 去掉导出元数据
        if (incoming.__export) {
            incoming = clone(incoming);
            delete incoming.__export;
        }
        // v1.4：导入载荷视为不可信输入，先过 schema 白名单净化（防注入/防超限）
        incoming = importSanitize(incoming);
        if (!Object.keys(incoming).length) {
            return { ok: false, error: 'empty-after-sanitize' };
        }

        var data = loadAll();
        // 事务快照：localStorage 配额满时 saveAll 会失败，若不回滚内存态，
        // 就会出现「提示恢复成功、实际没写进去」或半覆盖的脏数据。
        var prevCache = _cache ? clone(_cache) : null;
        if (mode === 'replace') {
            var next = clone(DEFAULTS);
            for (var k in incoming) {
                if (k === 'meta') continue;
                next[k] = incoming[k];
            }
            _cache = next;
            if (!saveAll()) {
                _cache = prevCache;
                return { ok: false, error: 'storage-full' };
            }
            return { ok: true, mode: 'replace' };
        }

        // merge: 数组按 id 合并，标量取 incoming，对象浅合并
        for (var key in incoming) {
            if (key === 'meta') continue;
            var val = incoming[key];
            var cur = data[key];
            if (Array.isArray(val)) {
                if (Array.isArray(cur)) {
                    data[key] = uniqueById(cur.concat(val), 'id');
                } else {
                    data[key] = val.slice();
                }
            } else if (val && typeof val === 'object') {
                if (cur && typeof cur === 'object' && !Array.isArray(cur)) {
                    for (var sub in val) {
                        cur[sub] = val[sub];
                    }
                } else {
                    data[key] = val;
                }
            } else if (val !== undefined) {
                data[key] = val;
            }
        }
        if (!saveAll()) {
            _cache = prevCache;
            return { ok: false, error: 'storage-full' };
        }
        return { ok: true, mode: 'merge' };
    }

 /** 触发浏览器下载备份文件 */
    function downloadBackup() {
        var json = exportJSON(true);
        var blob = new Blob([json], { type: 'application/json' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        var d = new Date();
        var stamp = d.getFullYear() +
            String(d.getMonth() + 1).padStart(2, '0') +
            String(d.getDate()).padStart(2, '0');
        a.href = url;
        a.download = 'hspcb-backup-' + stamp + '.json';
        document.body.appendChild(a);
        a.click();
        setTimeout(function () {
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
        }, 0);
        return true;
    }

    /**
 * 清除全部学习进度（权威轨）。
 * 删除 hspcb.v2.progress 与迁移标记，并重置内存缓存。
 * 注意：不删除主题偏好（theme 随进度对象一起重置为默认 light，
 * 调用方如需保留主题应在清除后重新 set）。
     */
    function resetAll() {
        _cache = null;
        try {
            localStorage.removeItem(NS + 'progress');
            localStorage.removeItem(MIGRATED_FLAG);
        } catch (e) { /* ignore */ }
        return true;
    }

 /** 仅调试/测试用 */
    function _resetForTest() {
        resetAll();
    }

 /** 初始化：自动迁移一次（幂等） */
    /* ── 设置中心（v1.5 / T4）── */

    function getSettings() {
        var d = DEFAULTS.settings;
        var s = loadAll().settings || {};
        var out = JSON.parse(JSON.stringify(d));
        for (var k in s) {
            if (s[k] && typeof s[k] === 'object' && !Array.isArray(s[k]) && d[k] && typeof d[k] === 'object') {
                out[k] = Object.assign({}, d[k], s[k]);
            } else if (s[k] !== undefined) {
                out[k] = s[k];
            }
        }
        return out;
    }

    /** 按 DEFAULTS 形状递归补齐（两层），旧档/导入数据缺子键时保证 mutator 可安全写入 */
    function fillSettingsDefaults(dst, src) {
        for (var k in src) {
            if (!Object.prototype.hasOwnProperty.call(src, k)) continue;
            var v = src[k];
            if (v && typeof v === 'object' && !Array.isArray(v)
                && dst[k] && typeof dst[k] === 'object' && !Array.isArray(dst[k])) {
                dst[k] = fillSettingsDefaults(Object.assign({}, dst[k]), v);
            } else {
                dst[k] = v;
            }
        }
        return dst;
    }

    function updateSettings(mutator) {
        if (typeof mutator !== 'function') return false;
        var data = loadAll();
        // 先按 DEFAULTS 深补齐再交给 mutator —— 否则旧数据缺 notifications.providers
        // 等子键时 mutator 会抛 TypeError 被吞掉，设置写入静默失败
        data.settings = fillSettingsDefaults(
            JSON.parse(JSON.stringify(DEFAULTS.settings)),
            data.settings && typeof data.settings === 'object' ? data.settings : {}
        );
        try { mutator(data.settings); } catch (e) { return false; }
        _cache = data;
        saveAll();
        return true;
    }

    /* ── 备份快照（v1.5 / T8）：3 槽位每日轮转 ── */

    var SNAP_SLOTS = ['backup.0', 'backup.1', 'backup.2'];

    function todayKey() {
        var d = new Date();
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }

    function snapshotNow() {
        try {
            var data = clone(loadAll());
            delete data.__export;
            var payload = JSON.stringify({ date: todayKey(), count: (data.wrongQuestions || []).length, data: data });
            // 0←新, 1←0, 2←1
            var old2 = HSPCBStoreGet('backup.1'), old1 = HSPCBStoreGet('backup.0');
            if (old2 != null) HSPCBStoreSet('backup.2', old2);
            if (old1 != null) HSPCBStoreSet('backup.1', old1);
            HSPCBStoreSet('backup.0', payload);
            HSPCBStoreSet('backup.lastDate', todayKey());
            return true;
        } catch (e) {
            console.warn('[HSPCBProgress] 快照失败（可能超出本地存储配额）:', e && e.message);
            return false;
        }
    }

    function dailyBackupRotate() {
        if (HSPCBStoreGet('backup.lastDate') === todayKey()) return false;
        return snapshotNow();
    }

    function listSnapshots() {
        var out = [];
        for (var i = 0; i < SNAP_SLOTS.length; i++) {
            var raw = HSPCBStoreGet(SNAP_SLOTS[i]);
            if (raw == null) continue;
            try {
                var p = JSON.parse(raw);
                out.push({ slot: SNAP_SLOTS[i], date: p.date, count: p.count });
            } catch (e) { /* 损坏快照跳过 */ }
        }
        return out;
    }

    function restoreSnapshot(slot) {
        var raw = HSPCBStoreGet(slot);
        if (!raw) return { ok: false, error: 'no-snapshot' };
        try {
            var p = JSON.parse(raw);
            var res = importData(p.data || p, 'replace');
            return res;
        } catch (e) { return { ok: false, error: 'corrupt' }; }
    }

    function HSPCBStoreGet(key) {
        try { return window.HSPCBStore ? HSPCBStore.get(key) : null; } catch (e) { return null; }
    }
    function HSPCBStoreSet(key, val) {
        try { if (window.HSPCBStore) HSPCBStore.set(key, val); return true; } catch (e) { return false; }
    }

    function init(options) {
        var result = migrateFromV1(options);
        if (result.migrated) {
            console.info('HSPCBProgress: 已从 v1 迁移', Object.keys(result.merged).length, '个旧 key');
        }
        // v1.5：主题偏好并入设置中心（旧 key 保留，仅读取迁移）
        try {
            if (getSettings().theme == null) {
                var legacyTheme = storageAvailable() ? localStorage.getItem('hspcb_theme') : null;
                if (legacyTheme === 'light' || legacyTheme === 'dark') {
                    updateSettings(function (s) { s.theme = legacyTheme; });
                } else {
                    updateSettings(function (s) { s.theme = 'auto' }); /* T1.1：首装跟随系统 */
                }
            }
        } catch (e) { /* ignore */ }
        // v1.5：每日自动快照
        try { dailyBackupRotate(); } catch (e) { /* ignore */ }
        return result;
    }

    return {
        NS: NS,
        SCHEMA_VERSION: SCHEMA_VERSION,
        DEFAULTS: DEFAULTS,
        V1_MAP: V1_MAP,
        V1_KEYS: V1_MAP.map(function (m) { return m.v1; })
            .concat(THEME_KEYS.map(function (t) { return t.v1; })),
        init: init,
        get: get,
        set: set,
        append: append,
        mergeArray: mergeArray,
        loadAll: loadAll,
        saveAll: saveAll,
        exportData: exportData,
        exportJSON: exportJSON,
        importData: importData,
        downloadBackup: downloadBackup,
        migrateFromV1: migrateFromV1,
        resetAll: resetAll,
        storageAvailable: storageAvailable,
        getSettings: getSettings,
        updateSettings: updateSettings,
        snapshotNow: snapshotNow,
        listSnapshots: listSnapshots,
        restoreSnapshot: restoreSnapshot,
        dailyBackupRotate: dailyBackupRotate,
        _resetForTest: _resetForTest
    };
})();

// 页面加载后自动迁移一次
if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function () {
            try { window.HSPCBProgress.init(); } catch (e) { console.warn(e); }
        });
    } else {
        try { window.HSPCBProgress.init(); } catch (e) { console.warn(e); }
    }
}

// HSPCBStore — 散装工具数据的统一命名空间门面 (v1.3 / T4)
// 目标: 各工具模块不再直接使用裸 localStorage。
// - 读写统一走 hspcb.st.<key> 命名空间
// - 首次访问旧裸 key 时自动搬迁（旧数据保留，不删除，便于回滚）
// - 统一 try/catch，隐私模式/配额超限不再抛错
// 例外（白名单，仍为裸 localStorage）:
// - index.html 主题引导脚本（早于本文件执行）
// - study-tools-enhanced.js 数据导出/清理工具（需枚举原始 key）
window.HSPCBStore = (function () {
    'use strict';
    var NS = 'hspcb.st.';
    var migratedKeys = {};

    // 透明搬迁成功后是否删除旧裸 key。
    // 默认 false（保留便于回滚）；"清除学习数据"流程不依赖此选项，
    // 因为 remove/purgeAll 已经删掉了这两处。设为 true 可彻底消除
    // "旧 key 永存 → 直读裸 key 的代码看到已清除数据"的隐患。
    var config = { removeLegacyAfterMigrate: false };

    /* ---------------- v1.9 §3.3 存储后端抽象 ----------------
       默认后端 = localStorage（行为与改造前逐字节一致）。
       抽象的价值不在替换存储引擎，而在给「数据可携」留出正式接口：
       data-sync.js 通过 listKeys()/dump() 导出全量快照，再经文件或 WebDAV
       推到另一台设备；未来接 IndexedDB/文件系统后端时，这一层就是落点。
       注意：所有后端方法必须同步——现有调用方（数百处）都按同步语义使用。 */
    var lsBackend = {
        name: 'localstorage',
        getItem: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
        setItem: function (k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } },
        removeItem: function (k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } },
        keys: function () {
            var out = [];
            try {
                for (var i = 0; i < localStorage.length; i++) out.push(localStorage.key(i));
            } catch (e) { /* ignore */ }
            return out;
        }
    };
    var backend = lsBackend;

    /* ---------------- v1.10 T15 键级更新时间 ----------------
       同步冲突检测需要回答「这个 key 是本地新还是远端新」。
       实现不为每个 key 增加存储键（会污染 listKeys/dump 与旧代码的枚举），
       而是在同一命名空间内用保留键 __meta__ 存 { key: epochMs }：
       · listKeys/dump 过滤它 → 导出/同步不会把它当业务数据；
       · set/remove 自动维护；restore 由调用方显式传入远端 meta（导入不刷新时间）；
       · 旧数据没有时间戳 → data-sync 按 bundle.exportedAt 兜底比较。 */
    var META_KEY = '__meta__';

    function readMeta() {
        try {
            var raw = backend.getItem(NS + META_KEY);
            var obj = raw ? JSON.parse(raw) : null;
            return obj && typeof obj === 'object' ? obj : {};
        } catch (e) { return {}; }
    }

    function writeMeta(meta) {
        try { return backend.setItem(NS + META_KEY, JSON.stringify(meta || {})); } catch (e) { return false; }
    }

    function touchMeta(key, ts) {
        if (!key || key === META_KEY) return;
        var meta = readMeta();
        meta[key] = Number(ts) || Date.now();
        writeMeta(meta);
    }

    /** 导出键级更新时间（供 data-sync 写入 bundle.meta）。 */
    function metaDump() {
        return readMeta();
    }

    /** 切换存储后端（须实现 name/getItem/setItem/removeItem/keys 同步方法）。 */
    function setBackend(b) {
        if (!b || typeof b.getItem !== 'function' || typeof b.setItem !== 'function') return false;
        backend = b;
        return true;
    }

    function useDefaultBackend() {
        backend = lsBackend;
        return true;
    }

    function currentBackendName() {
        return backend && backend.name ? backend.name : 'unknown';
    }

    /** 本命名空间下的全部 key（不含前缀），供数据导出/同步使用。 */
    function listKeys() {
        var all = backend.keys ? backend.keys() : [];
        var out = [];
        for (var i = 0; i < all.length; i++) {
            var k = all[i];
            if (!k || k.indexOf(NS) !== 0) continue;
            var bare = k.slice(NS.length);
            if (bare === META_KEY) continue; // 保留键：只给冲突检测用，不算业务数据
            out.push(bare);
        }
        return out;
    }

    /** 导出命名空间内全部键值（浅对象，值为原始字符串）。 */
    function dump() {
        var out = {};
        var keys = listKeys();
        for (var i = 0; i < keys.length; i++) {
            out[keys[i]] = backend.getItem(NS + keys[i]);
        }
        return out;
    }

    /**
     * 批量写入（导入/同步落盘用）；逐键容错，返回成功条数。
     * meta 可选：远端键级时间戳，导入时**按原值写入**，不刷新为当前时间
     * （否则一份旧快照导入后会被误判成最新，下一轮同步反而覆盖别的设备）。
     */
    function restore(obj, meta) {
        if (!obj || typeof obj !== 'object') return 0;
        var n = 0;
        for (var k in obj) {
            if (!Object.prototype.hasOwnProperty.call(obj, k)) continue;
            if (k === META_KEY) continue;
            if (typeof obj[k] !== 'string') continue;
            if (backend.setItem(NS + k, obj[k])) n++;
        }
        if (meta && typeof meta === 'object') {
            var current = readMeta();
            // 只更新**实际写入**的键：未写入（较旧被跳过/冲突保留本机）的键必须保留本机时间，
            // 否则把它们的 meta 改成远端时间，下一轮同步会误判新旧。
            for (var k2 in obj) {
                if (!Object.prototype.hasOwnProperty.call(obj, k2)) continue;
                var ts = Number(meta[k2]);
                if (ts > 0) current[k2] = ts;
            }
            writeMeta(current);
        }
        return n;
    }

    function raw(k) {
        return backend.getItem(k);
    }

 /** 运行期配置（目前仅 removeLegacyAfterMigrate） */
    function configure(opts) {
        if (!opts || typeof opts !== 'object') return config;
        if (typeof opts.removeLegacyAfterMigrate === 'boolean') {
            config.removeLegacyAfterMigrate = opts.removeLegacyAfterMigrate;
        }
        return config;
    }

    // 搬迁标记不能是简单的布尔值。
    // 原实现 `migratedKeys[key] = true` 只允许搬迁一次，导致：
    // 用户点"清除数据"(remove 同时清了 NS 与裸 key) → 某个旧模块再次写入裸 key
    // → 标记仍为 true，永不再搬迁 → 数据看似丢失。
    // 改为记录"上次搬迁时看到的裸 key 值"，值变了或为 null 时允许重新搬迁。
    function shouldMigrate(key) {
        var legacy = raw(key);
        if (legacy == null) { migratedKeys[key] = null; return false; }
        if (migratedKeys[key] === legacy) return false;
        if (raw(NS + key) == null) { migratedKeys[key] = legacy; return true; }
        migratedKeys[key] = legacy;
        return false;
    }

    function get(key) {
        if (typeof key !== 'string') return null;
        if (shouldMigrate(key)) {
            backend.setItem(NS + key, raw(key));
            if (config.removeLegacyAfterMigrate) {
                backend.removeItem(key);
            }
        }
        return raw(NS + key);
    }

    function set(key, value) {
        if (typeof key !== 'string') return false;
        var okWrite = backend.setItem(NS + key, String(value));
        if (okWrite) touchMeta(key);
        return okWrite;
    }

    // remove 必须同时清掉旧裸 key。
    // 否则"清除学习数据"只删了 hspcb.st.<key>，旧裸 key 仍在，
    // 下次 get() 的自动搬迁会把它原样搬回来 → 用户点了清除，数据又复活。
    function remove(key) {
        if (typeof key !== 'string') return;
        backend.removeItem(NS + key);
        backend.removeItem(key);
        migratedKeys[key] = null;
        var meta = readMeta();
        if (Object.prototype.hasOwnProperty.call(meta, key)) {
            delete meta[key];
            writeMeta(meta);
        }
    }

    /**
 * 已知 v1 裸 key 全集（学习数据向，不含主题偏好）。
 * 来源：HSPCBProgress.V1_MAP + 散装工具自有 key。
 * 惰性求值——progress.js 先于本 IIFE 定义，运行时一定可用。
     */
    var STORE_ONLY_KEYS = ['hspcb_manual_mastery'];
    function legacyKeys() {
        var out = [];
        try {
            var v1 = window.HSPCBProgress && window.HSPCBProgress.V1_KEYS;
            if (v1 && v1.length) out = out.concat(v1);
        } catch (e) { /* ignore */ }
        for (var i = 0; i < STORE_ONLY_KEYS.length; i++) {
            if (out.indexOf(STORE_ONLY_KEYS[i]) === -1) out.push(STORE_ONLY_KEYS[i]);
        }
        return out;
    }

    /**
 * 一次性清除本命名空间下**所有** key + 全部已知 v1 裸 key。
 * 供"清除所有学习数据"使用——单 key remove 覆盖面不足，
 * 用户点清除后期望 examHistory / gameScores / checkin 等一并消失。
 * 返回 { removed: [...], failed: [...] }。
     */
    function purgeAll() {
        var removed = [];
        var failed = [];
        var targets = keys();
        var legacy = legacyKeys();
        for (var i = 0; i < legacy.length; i++) {
            if (targets.indexOf(legacy[i]) === -1) targets.push(legacy[i]);
        }
        for (var j = 0; j < targets.length; j++) {
            var k = targets[j];
            try {
                var hadNs = raw(NS + k) != null;
                var hadBare = raw(k) != null;
                if (!hadNs && !hadBare) continue;
                localStorage.removeItem(NS + k);
                localStorage.removeItem(k);
                if (hadNs || hadBare) removed.push(k);
            } catch (e) {
                failed.push(k);
            }
            migratedKeys[k] = null;
        }
        return { removed: removed, failed: failed };
    }

    // 枚举命名空间下的全部 key（供备份/诊断使用）
    function keys() {
        var out = [];
        try {
            for (var i = 0; i < localStorage.length; i++) {
                var k = localStorage.key(i);
                if (k && k.indexOf(NS) === 0) out.push(k.slice(NS.length));
            }
        } catch (e) { /* ignore */ }
        return out;
    }

    // 打卡数据归一化
    // 同一 key `hspcb_daily_checkin` 历史上被写成两种结构：
    // A) learning-tools.js → { "2027-06-07": true, ... }（对象 map）
    // B) gamification-system → [ "2027-06-07", {date:"..."} ]（数组）
    // 消费方各自 Array.isArray / Object.keys 判定，导致：
    // - 打卡后 gamification 的 streakDays 恒为 0
    // - "清除数据"后 learning-tools 认为已打卡、gamification 认为没打过
    // 统一为**对象 map**（写入方单一，无歧义），读取时把数组形态归一进来。
    var CHECKIN_KEY = 'hspcb_daily_checkin';

    function parse(raw) {
        if (raw == null || raw === '') return null;
        try { var v = JSON.parse(raw); return v == null ? null : v; } catch (e) { return null; }
    }

    function normalizeCheckin(value) {
        var map = {};
        if (!value) return map;
        if (Array.isArray(value)) {
            for (var i = 0; i < value.length; i++) {
                var it = value[i];
                var d = typeof it === 'string' ? it : (it && it.date);
                if (d) map[d] = true;
            }
            return map;
        }
        if (typeof value === 'object') {
            for (var k in value) {
                if (!Object.prototype.hasOwnProperty.call(value, k)) continue;
                if (value[k]) map[k] = true;
            }
        }
        return map;
    }

 /** 读取打卡数据，始终返回 { "YYYY-MM-DD": true } 对象 map */
    function getCheckin() {
        var rawVal = get(CHECKIN_KEY);
        if (rawVal == null) return {};
        return normalizeCheckin(parse(rawVal));
    }

 /** 标记某天已打卡，返回完整对象 map */
    function markCheckin(dateKey) {
        if (typeof dateKey !== 'string' || !dateKey) return getCheckin();
        var map = getCheckin();
        map[dateKey] = true;
        set(CHECKIN_KEY, JSON.stringify(map));
        return map;
    }

 /** 取消某天打卡 */
    function unmarkCheckin(dateKey) {
        var map = getCheckin();
        delete map[dateKey];
        set(CHECKIN_KEY, JSON.stringify(map));
        return map;
    }

 /** 打卡日期升序数组（供 streak 计算） */
    function checkinDays() {
        var map = getCheckin();
        return Object.keys(map).sort();
    }

    // getItem/setItem/removeItem 为兼容别名（早期替换脚本使用了原生方法名）
    return {
        get: get, set: set, remove: remove,
        getItem: get, setItem: set, removeItem: remove,
        keys: keys, NS: NS,
        CHECKIN_KEY: CHECKIN_KEY,
        normalizeCheckin: normalizeCheckin,
        getCheckin: getCheckin,
        markCheckin: markCheckin,
        unmarkCheckin: unmarkCheckin,
        checkinDays: checkinDays,
        legacyKeys: legacyKeys,
        purgeAll: purgeAll,
        configure: configure,
        // v1.9 存储后端抽象与数据可携接口（默认 localStorage，行为不变）
        setBackend: setBackend,
        useDefaultBackend: useDefaultBackend,
        currentBackendName: currentBackendName,
        listKeys: listKeys,
        dump: dump,
        restore: restore,
        // v1.10 T15：键级更新时间（冲突检测）
        metaDump: metaDump,
        touchMeta: touchMeta
    };
})();
