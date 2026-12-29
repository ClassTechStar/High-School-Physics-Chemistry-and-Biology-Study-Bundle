// ai-ingest.js — AI 拆题六段管线与设置 UI（v1.12 S5 / 第三轮 S1-S4）
//
// 需求依据（优化方案 §4 / §7 / §10 / §12 / 第三轮 S1-S4）：
//   · 可选、默认关、用户自带 Key、浏览器直连厂商（不经过本项目任何服务器）；
//   · 严格 JSON 协议，失败不写入任何数据；
//   · 六段流水线：输入 → OCR 文本化（本地优先）→ 纠错（双栏 diff 人工批准）→
//     抽题（外置 prompts + fail-closed + 90% 去重）→ 打标（闭集词表可改）→ 预览收录；
//   · AI 拆题结果**只广播**（HSPCBBus.emit('ai:questions', {questions})），
//     由「我的题包」模块订阅并进入预览页——本模块不直接入库、不写掌握度、不写错题本；
//   · 请求地址必须命中 CSP connect-src 白名单（js/ai-providers.js 的 assertProviderAllowed）。
//   · 断点持久化走 ai.pipeline.*；结果缓存键为 sha256(规范化输入 + 模型 + PROMPT_VERSION)。
//
// 幂等：重复注入不会覆盖已有实例。

(function () {
    'use strict';

    if (window.HSPCBAIIngest) return;

    var SUBJECTS = [
        { id: 'physics', name: '物理' },
        { id: 'chemistry', name: '化学' },
        { id: 'biology', name: '生物' },
        { id: 'math', name: '数学' },
        { id: 'chinese', name: '语文' },
        { id: 'english', name: '英语' }
    ];

    /* 存储键（走 HSPCBStore，命名空间 hspcb.st.）。全部以 ai. 开头，便于门禁断言。 */
    var KEYS = {
        ENABLED: 'ai.enabled',
        CONSENT: 'ai.consent',
        PROVIDER: 'ai.provider',
        SUBJECT: 'ai.subject',
        CUSTOM_URL: 'ai.customUrl',
        CUSTOM_MODEL: 'ai.customModel',
        VAULT: 'ai.vault'
    };

    var DB_NAME = 'hspcb-ai';
    var STORE_NAME = 'vault';
    var VAULT_ID = 'ai';

    var panelEl = null;       // 最近一次 renderSettings 挂载的容器
    var protocol = null;      // js/modules/ai-protocol.js
    var cryptoMod = null;     // js/modules/ai-crypto.js
    var pipelineMod = null;   // js/modules/ai-pipeline.js
    var tagVocabMod = null;   // js/modules/tag-vocab.js
    var tagVocabCache = null; // data/tag-vocabulary.json
    var promptCache = {};     // prompts/*.txt 文本缓存
    var kpCache = {};
    var ocrAdapter = null;    // 可选本地 OCR 适配器（ai-stub / e2e 注入）

    // 当前交互会话态（图片二进制仅存内存，断点只存元数据与文本）
    var ui = {
        inputMode: 'text',   // 'text' | 'image'
        pages: [],           // [{ name, mimeType, originalBytes, finalBytes, compressed, dataUrl }]
        job: null,           // 当前六段管线任务对象
        streamingText: '',
        cloudFallbackOffer: false
    };

    function aiLog() {
        var args = Array.prototype.slice.call(arguments);
        args.unshift('[ai]');
        console.log.apply(console, args);
    }

    function aiWarn() {
        var args = Array.prototype.slice.call(arguments);
        args.unshift('[ai]');
        console.warn.apply(console, args);
    }

    /* ───────────────────────── 存储 ───────────────────────── */

    function storeFacade() {
        return {
            get: function (k) { return storeGet(k); },
            set: function (k, v) { return storeSet(k, v); },
            remove: function (k) { return storeRemove(k); }
        };
    }

    function storeGet(key) {
        try {
            return (window.HSPCBStore && HSPCBStore.get(key)) || null;
        } catch (e) {
            return null;
        }
    }

    function storeSet(key, value) {
        try {
            return !!(window.HSPCBStore && HSPCBStore.set(key, value));
        } catch (e) {
            return false;
        }
    }

    function storeRemove(key) {
        try {
            if (window.HSPCBStore && typeof HSPCBStore.remove === 'function') {
                HSPCBStore.remove(key);
                return true;
            }
            return storeSet(key, '');
        } catch (e) {
            return false;
        }
    }

    /* IndexedDB 金库（首选）+ HSPCBStore 兜底：只存密文与设备材料，不存明文 Key。 */

    function idbOpen() {
        return new Promise(function (resolve) {
            try {
                if (!window.indexedDB) { resolve(null); return; }
                var req = window.indexedDB.open(DB_NAME, 1);
                req.onupgradeneeded = function () {
                    var db = req.result;
                    if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
                };
                req.onsuccess = function () { resolve(req.result); };
                req.onerror = function () { resolve(null); };
                req.onblocked = function () { resolve(null); };
            } catch (e) {
                resolve(null);
            }
        });
    }

    function idbGet(db, id) {
        return new Promise(function (resolve) {
            try {
                var tx = db.transaction(STORE_NAME, 'readonly');
                var req = tx.objectStore(STORE_NAME).get(id);
                req.onsuccess = function () { resolve(req.result || null); };
                req.onerror = function () { resolve(null); };
            } catch (e) {
                resolve(null);
            }
        });
    }

    function idbPut(db, id, value) {
        return new Promise(function (resolve) {
            try {
                var tx = db.transaction(STORE_NAME, 'readwrite');
                tx.objectStore(STORE_NAME).put(value, id);
                tx.oncomplete = function () { resolve(true); };
                tx.onerror = function () { resolve(false); };
                tx.onabort = function () { resolve(false); };
            } catch (e) {
                resolve(false);
            }
        });
    }

    async function readVault() {
        var db = await idbOpen();
        if (db) {
            var v = await idbGet(db, VAULT_ID);
            if (v && typeof v === 'object') return v;
        }
        var raw = storeGet(KEYS.VAULT);
        if (!raw) return null;
        try {
            return JSON.parse(raw);
        } catch (e) {
            return null;
        }
    }

    async function writeVault(vault) {
        var db = await idbOpen();
        var ok = false;
        if (db) ok = await idbPut(db, VAULT_ID, vault);
        storeSet(KEYS.VAULT, JSON.stringify(vault));
        return ok;
    }

    /* ───────────────────────── 状态 ───────────────────────── */

    function isEnabled() {
        return storeGet(KEYS.ENABLED) === '1';
    }

    function setEnabled(value) {
        var on = !!value;
        storeSet(KEYS.ENABLED, on ? '1' : '0');
        syncPanel();
        return on;
    }

    function hasConsent() {
        return storeGet(KEYS.CONSENT) === '1';
    }

    function setConsent(value) {
        var on = !!value;
        storeSet(KEYS.CONSENT, on ? '1' : '0');
        syncPanel();
        return on;
    }

    function getSubject() {
        var id = storeGet(KEYS.SUBJECT);
        for (var i = 0; i < SUBJECTS.length; i++) {
            if (SUBJECTS[i].id === id) return id;
        }
        return 'physics';
    }

    function setSubject(id) {
        var subject = getSubject();
        for (var i = 0; i < SUBJECTS.length; i++) {
            if (SUBJECTS[i].id === id) subject = id;
        }
        storeSet(KEYS.SUBJECT, subject);
        return subject;
    }

    function resolveSubject(id) {
        var key = String(id == null ? '' : id).trim();
        for (var i = 0; i < SUBJECTS.length; i++) {
            if (SUBJECTS[i].id === key) return key;
        }
        return getSubject();
    }

    function getSubjectName(id) {
        for (var i = 0; i < SUBJECTS.length; i++) {
            if (SUBJECTS[i].id === id) return SUBJECTS[i].name;
        }
        return '高中';
    }

    function getProviderId() {
        var id = storeGet(KEYS.PROVIDER);
        var p = window.HSPCBAIProviders && HSPCBAIProviders.getProvider(id);
        if (p) return p.id;
        return (window.HSPCBAIProviders && HSPCBAIProviders.getDefaultProviderId()) || 'deepseek';
    }

    function setProviderId(id) {
        var p = window.HSPCBAIProviders && HSPCBAIProviders.getProvider(id);
        storeSet(KEYS.PROVIDER, p ? p.id : getProviderId());
        return getProviderId();
    }

    function getProvider() {
        var P = window.HSPCBAIProviders;
        if (!P) return null;
        var p = P.getProvider(getProviderId());
        if (!p) return null;
        if (p.id === 'custom') {
            var url = storeGet(KEYS.CUSTOM_URL);
            var model = storeGet(KEYS.CUSTOM_MODEL);
            if (url) p.baseUrl = url;
            if (model) {
                p.model = model;
                p.visionModel = model;
            }
        }
        return p;
    }

    /* ───────────────────────── ESM 模块与资源加载 ───────────────────────── */

    function loadProtocol() {
        if (protocol) return Promise.resolve(protocol);
        return import(new URL('js/modules/ai-protocol.js', document.baseURI).href).then(function (m) {
            protocol = m;
            return m;
        });
    }

    function loadCrypto() {
        if (cryptoMod) return Promise.resolve(cryptoMod);
        return import(new URL('js/modules/ai-crypto.js', document.baseURI).href).then(function (m) {
            cryptoMod = m;
            return m;
        });
    }

    function loadPipeline() {
        if (pipelineMod) return Promise.resolve(pipelineMod);
        return import(new URL('js/modules/ai-pipeline.js', document.baseURI).href).then(function (m) {
            pipelineMod = m;
            return m;
        });
    }

    function loadTagVocabModule() {
        if (tagVocabMod) return Promise.resolve(tagVocabMod);
        return import(new URL('js/modules/tag-vocab.js', document.baseURI).href).then(function (m) {
            tagVocabMod = m;
            return m;
        });
    }

    function fetchJson(relPath) {
        var url = new URL(relPath, document.baseURI).href;
        return fetch(url).then(function (res) {
            if (!res.ok) throw new Error('HTTP ' + res.status);
            return res.json();
        });
    }

    function fetchText(relPath) {
        var url = new URL(relPath, document.baseURI).href;
        return fetch(url).then(function (res) {
            if (!res.ok) throw new Error('HTTP ' + res.status);
            return res.text();
        });
    }

    async function loadPromptTemplate(relPath) {
        if (promptCache[relPath]) return promptCache[relPath];
        var P2 = await loadProtocol();
        try {
            var raw = await fetchText(relPath);
            var parsed = P2.parsePromptTemplate(raw);
            promptCache[relPath] = parsed;
            return parsed;
        } catch (e) {
            aiWarn('读取外置提示词失败，回落内置模板：', relPath, e && e.message);
            return null;
        }
    }

    async function getTagVocab() {
        if (tagVocabCache) return tagVocabCache;
        try {
            tagVocabCache = await fetchJson('data/tag-vocabulary.json');
        } catch (e) {
            tagVocabCache = null;
        }
        return tagVocabCache;
    }

    function collectTopics(knowledge) {
        var out = [];
        var seen = {};
        function push(name) {
            var t = String(name == null ? '' : name).trim();
            if (!t || seen[t]) return;
            seen[t] = true;
            out.push(t);
        }
        function walk(list) {
            for (var i = 0; i < (list || []).length; i++) {
                var ch = list[i] || {};
                var topics = ch.topics || [];
                for (var j = 0; j < topics.length; j++) {
                    if (topics[j] && topics[j].name) push(topics[j].name);
                }
                if (ch.chapters) walk(ch.chapters);
            }
        }
        if (knowledge) {
            walk(knowledge.chapters || []);
            var top = knowledge.topics || [];
            for (var k = 0; k < top.length; k++) {
                if (top[k] && top[k].name) push(top[k].name);
            }
        }
        return out;
    }

    async function getKnowledgeIndex(subject) {
        if (kpCache[subject]) return kpCache[subject];
        var P = await loadProtocol();
        var knowledge = await fetchJson('data/' + subject + '/knowledge.json');
        var thes = null;
        try {
            thes = await fetchJson('data/knowledgePoints-thesaurus.json');
        } catch (e) {
            thes = null;
        }
        var sub = (thes && thes.subjects && thes.subjects[subject]) || {};
        var index = P.buildKnowledgeIndex({
            topics: collectTopics(knowledge),
            canonical: sub.canonical || [],
            aliases: sub.aliases || {}
        });
        kpCache[subject] = index;
        return index;
    }

    async function getExistingPackQuestions() {
        try {
            if (window.HSPCBPackStore && typeof window.HSPCBPackStore.getAll === 'function') {
                return (await window.HSPCBPackStore.getAll()) || [];
            }
        } catch (e) { /* ignore */ }
        return [];
    }

    /* ───────────────────────── Key 配置 ───────────────────────── */

    async function configureProvider(providerId, apiKey, opts) {
        var P = window.HSPCBAIProviders;
        if (!P) return { ok: false, error: '厂商预设未加载' };
        var provider = P.getProvider(providerId);
        if (!provider) return { ok: false, error: '未知的厂商：' + providerId };

        var options = opts || {};
        if (provider.id === 'custom') {
            if (options.baseUrl) provider.baseUrl = String(options.baseUrl).trim();
            if (options.model) provider.model = String(options.model).trim();
            storeSet(KEYS.CUSTOM_URL, provider.baseUrl);
            storeSet(KEYS.CUSTOM_MODEL, provider.model);
        }

        var key = String(apiKey == null ? '' : apiKey).trim();
        if (!key) return { ok: false, error: 'API Key 不能为空' };

        var allowed = P.assertProviderAllowed(provider.baseUrl);
        if (!allowed.ok) {
            return { ok: false, error: '请求地址未通过白名单校验：' + allowed.reason };
        }

        var C = await loadCrypto();
        if (!C.isCryptoAvailable()) {
            return {
                ok: false,
                error: '当前环境不支持 WebCrypto（需 https 或 localhost），无法加密保存 Key；本环境不会保存明文 Key'
            };
        }

        var vault = await readVault();
        if (!vault || !vault.seed || !vault.salt) {
            vault = await C.generateDeviceMaterial();
            vault.v = 1;
        }
        var deviceKey = await C.deriveKey(C.base64ToBytes(vault.seed), C.base64ToBytes(vault.salt));
        vault.key = await C.encryptSecret(key, deviceKey);
        await writeVault(vault);
        storeSet(KEYS.PROVIDER, provider.id);
        syncPanel();
        return { ok: true };
    }

    async function clearKey() {
        await writeVault(null);
        storeSet(KEYS.VAULT, '');
        syncPanel();
        return true;
    }

    async function hasKey() {
        var vault = await readVault();
        return !!(vault && vault.key && vault.key.iv && vault.key.data);
    }

    async function clearAiCache() {
        var PL = await loadPipeline();
        return PL.clearAiCache(storeFacade());
    }

    function setOcrAdapter(fn) {
        ocrAdapter = typeof fn === 'function' ? fn : null;
    }

    /* ───────────────────────── 主流程 ───────────────────────── */

    function fail(error, errors) {
        return { ok: false, questions: [], error: error, errors: errors || [] };
    }

    /**
     * 拆题主流程。
     * 失败（网络错 / 鉴权错 / 协议不合法）一律返回明确中文提示，**不写入任何数据**。
     * 成功时只广播 ai:questions 事件，由「我的题包」模块负责预览与入库。
     * @param {string} sourceText 学习资料原文
     * @param {object} [opts] { subject, skipEmit, corrections }
     * @returns {Promise<{ok: boolean, questions: Array, duplicates?: Array, error?: string, errors?: string[], promptVersion?: string, cached?: boolean}>}
     */
    async function analyze(sourceText, opts) {
        var options = opts || {};

        if (!isEnabled()) {
            return fail('AI 拆题未启用：请先在设置里勾选「启用 AI 拆题」');
        }
        if (!hasConsent()) {
            return fail('尚未同意「API Key 由我提供、费用由我承担」：勾选同意后才能发起请求');
        }

        var P = window.HSPCBAIProviders;
        var provider = getProvider();
        if (!P || !provider) {
            return fail('厂商未配置：请先选择一个厂商');
        }

        var vault = await readVault();
        if (!vault || !vault.key || !vault.key.iv || !vault.key.data) {
            return fail('尚未配置 API Key：请先填写并保存 Key');
        }

        var text = String(sourceText == null ? '' : sourceText).trim();
        if (text.length < 20) {
            return fail('学习资料内容太短（至少 20 字），无法拆题');
        }

        var subject = resolveSubject(options.subject);

        var allowed = P.assertProviderAllowed(provider.baseUrl);
        if (!allowed.ok) {
            return fail('请求地址未通过白名单校验：' + allowed.reason);
        }

        var C;
        var P2;
        var PL;
        var index;
        var vocab;
        try {
            C = await loadCrypto();
            P2 = await loadProtocol();
            PL = await loadPipeline();
            index = await getKnowledgeIndex(subject);
            vocab = await getTagVocab();
        } catch (e) {
            return fail('准备失败：' + (e && e.message ? e.message : String(e)));
        }

        var apiKey;
        try {
            var deviceKey = await C.deriveKey(C.base64ToBytes(vault.seed), C.base64ToBytes(vault.salt));
            apiKey = await C.decryptSecret(vault.key, deviceKey);
        } catch (e) {
            return fail('读取已保存的 Key 失败（设备密钥可能已变化），请重新填写 Key');
        }

        var tplChoice = P2.selectQuestionTemplate(text);
        var loadedTpl = await loadPromptTemplate(tplChoice.file);
        var promptVersion = (loadedTpl && loadedTpl.version) || P2.PROMPT_VERSION;
        var tagNames = vocab && Array.isArray(vocab.tags)
            ? vocab.tags.map(function (t) { return t.name; })
            : [];

        var cacheKey = await PL.buildCacheKey({
            normalizedInput: subject + '\n' + text,
            model: provider.model,
            promptVersion: promptVersion
        });

        var cachedHit = !options.noCache ? PL.readCache(storeFacade(), cacheKey) : null;
        var content = '';
        var fromCache = false;
        var endpoint = P.buildEndpoint(provider.baseUrl);

        if (cachedHit && cachedHit.value && typeof cachedHit.value.content === 'string') {
            content = cachedHit.value.content;
            fromCache = true;
            aiLog('命中本地缓存', cacheKey.slice(0, 24) + '…');
        } else {
            var prompt = P2.buildPrompt(text, {
                subject: subject,
                subjectName: getSubjectName(subject),
                minQuestions: tplChoice.minQuestions,
                maxQuestions: tplChoice.maxQuestions,
                knowledgePoints: index.list(),
                tagVocabulary: tagNames,
                template: loadedTpl
            });

            var res;
            try {
                res = await fetch(endpoint, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': 'Bearer ' + apiKey
                    },
                    body: JSON.stringify({
                        model: provider.model,
                        temperature: 0.4,
                        messages: [{ role: 'user', content: prompt }]
                    })
                });
            } catch (e) {
                return fail('网络请求失败：' + (e && e.message ? e.message : String(e)) + '（请检查网络与该厂商域名是否可达）');
            }

            if (res.status === 401 || res.status === 403) {
                return fail('API Key 无效或没有权限（HTTP ' + res.status + '），请检查 Key 是否填写正确');
            }
            if (res.status === 429) {
                return fail('厂商限流（HTTP 429），请稍后再试');
            }
            if (!res.ok) {
                return fail('厂商返回错误状态 HTTP ' + res.status + '，本次未写入任何数据');
            }

            var payload;
            try {
                payload = await res.json();
            } catch (e) {
                return fail('厂商返回的不是合法 JSON，本次未写入任何数据');
            }

            content = extractContent(payload);
            if (!content) {
                return fail('厂商返回中没有可解析的内容（choices 为空），本次未写入任何数据');
            }
        }

        var parsed = P2.parseAnalysis(content, {
            kpResolver: function (kp) { return index.resolve(kp); },
            tagVocab: tagNames.length ? tagNames : null,
            maxQuestions: 30
        });
        if (!parsed.ok) {
            var first = parsed.errors.slice(0, 3).join('；');
            return fail('拆题结果未通过严格校验，本次未写入任何数据：' + first, parsed.errors);
        }

        if (!fromCache) {
            PL.writeCache(storeFacade(), cacheKey, { content: content, promptVersion: promptVersion });
        }

        // 附加标签建议与纠错追溯链 + 相似度 90% 重复检测
        var tagged = PL.attachSuggestedTags(parsed.questions, vocab);
        if (Array.isArray(options.corrections) && options.corrections.length) {
            tagged = tagged.map(function (q) {
                return Object.assign({}, q, { corrections: options.corrections });
            });
        }
        var existing = await getExistingPackQuestions();
        var deduped = PL.markDuplicates(tagged, existing, 0.9);

        // 只广播，不入库：预览与收录由「我的题包」模块负责（§7 预览页必经）
        if (!options.skipEmit && window.HSPCBBus && typeof HSPCBBus.emit === 'function') {
            HSPCBBus.emit('ai:questions', { questions: deduped.questions });
        }
        return {
            ok: true,
            questions: deduped.questions,
            duplicates: deduped.duplicates,
            promptVersion: promptVersion,
            cached: fromCache,
            error: '',
            errors: []
        };
    }

    /** 从厂商返回里取正文（兼容 content 为数组的情况）。 */
    function extractContent(payload) {
        if (!payload) return '';
        var choices = payload.choices || [];
        if (!choices.length) return '';
        var msg = choices[0].message || choices[0].delta || {};
        var content = msg.content;
        if (Array.isArray(content)) {
            var parts = [];
            for (var i = 0; i < content.length; i++) {
                if (content[i] && typeof content[i].text === 'string') parts.push(content[i].text);
            }
            return parts.join('');
        }
        if (typeof content === 'string') return content;
        if (typeof choices[0].text === 'string') return choices[0].text;
        return '';
    }

    /** 云端视觉 OCR（仅允许 vision:true 厂商，且必须已同意出网 + 命中白名单）。 */
    async function runCloudVisionOcr(pages, onPage) {
        if (!isEnabled()) return { ok: false, error: 'AI 拆题未启用：请先勾选「启用 AI 拆题」' };
        if (!hasConsent()) return { ok: false, error: '尚未同意「API Key 由我提供、费用由我承担」' };
        var P = window.HSPCBAIProviders;
        var provider = getProvider();
        if (!P || !provider) return { ok: false, error: '厂商未配置' };
        if (!P.supportsVision(provider)) {
            return { ok: false, error: provider.name + ' 为纯文本厂商，不支持识图；请切到带视觉能力的厂商或改用本地 OCR' };
        }
        var allowed = P.assertProviderAllowed(provider.baseUrl);
        if (!allowed.ok) return { ok: false, error: '请求地址未通过白名单校验：' + allowed.reason };

        var vault = await readVault();
        if (!vault || !vault.key || !vault.key.iv || !vault.key.data) {
            return { ok: false, error: '尚未配置 API Key：请先填写并保存 Key' };
        }
        var C = await loadCrypto();
        var apiKey;
        try {
            var deviceKey = await C.deriveKey(C.base64ToBytes(vault.seed), C.base64ToBytes(vault.salt));
            apiKey = await C.decryptSecret(vault.key, deviceKey);
        } catch (e) {
            return { ok: false, error: '读取已保存的 Key 失败，请重新填写 Key' };
        }

        var endpoint = P.buildEndpoint(provider.baseUrl);
        var pageResults = [];
        var emptyPages = 0;

        for (var i = 0; i < pages.length; i++) {
            var pg = pages[i];
            var res;
            try {
                res = await fetch(endpoint, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': 'Bearer ' + apiKey
                    },
                    body: JSON.stringify({
                        model: provider.visionModel,
                        temperature: 0.1,
                        messages: [{
                            role: 'user',
                            content: [
                                { type: 'text', text: '请逐行准确转录图片中的文字与公式，不要解答或改写，保持原有换行。' },
                                { type: 'image_url', image_url: { url: pg.dataUrl } }
                            ]
                        }]
                    })
                });
            } catch (e) {
                return { ok: false, cloudFailed: true, error: '云端视觉识别失败：' + (e && e.message ? e.message : String(e)) };
            }
            if (!res.ok) {
                return { ok: false, cloudFailed: true, error: '云端视觉返回 HTTP ' + res.status };
            }
            var data;
            try {
                data = await res.json();
            } catch (e) {
                return { ok: false, cloudFailed: true, error: '云端视觉返回非 JSON 响应' };
            }
            var txt = extractContent(data).trim();
            var isEmpty = !txt;
            if (isEmpty) emptyPages += 1;
            var pr = {
                index: i,
                name: pg.name || ('第' + (i + 1) + '页'),
                text: txt,
                confidence: isEmpty ? 0 : 88,
                lines: txt ? txt.split(/\r?\n/).map(function (t) { return { text: t, confidence: 88, lowConfidence: false }; }) : [],
                empty: isEmpty
            };
            pageResults.push(pr);
            if (typeof onPage === 'function') onPage(pr, pageResults.slice());
        }

        return {
            ok: emptyPages < pageResults.length,
            engine: 'cloud:' + provider.visionModel,
            text: pageResults.map(function (p) { return p.text; }).filter(Boolean).join('\n'),
            pages: pageResults,
            emptyPages: emptyPages,
            lowConfidenceLines: [],
            error: emptyPages === pageResults.length ? ('共 ' + emptyPages + ' 页未识别出文字') : ''
        };
    }

    /** 可选云端纠错（使用 prompts/ocr-correction.txt，仍须人工逐处批准）。 */
    async function requestCloudCorrection(ocrText) {
        if (!isEnabled() || !hasConsent()) {
            return { ok: false, error: '请先勾选「启用 AI 拆题」并同意费用提示' };
        }
        var P = window.HSPCBAIProviders;
        var provider = getProvider();
        if (!P || !provider) return { ok: false, error: '厂商未配置' };
        var allowed = P.assertProviderAllowed(provider.baseUrl);
        if (!allowed.ok) return { ok: false, error: '请求地址未通过白名单校验：' + allowed.reason };
        var vault = await readVault();
        if (!vault || !vault.key || !vault.key.iv || !vault.key.data) {
            return { ok: false, error: '尚未配置 API Key' };
        }
        var C = await loadCrypto();
        var P2 = await loadProtocol();
        var tpl = await loadPromptTemplate(P2.PROMPT_FILES.ocrCorrection);
        var prompt = P2.buildCorrectionPrompt(ocrText, {
            subjectName: getSubjectName(getSubject()),
            template: tpl
        });
        var deviceKey = await C.deriveKey(C.base64ToBytes(vault.seed), C.base64ToBytes(vault.salt));
        var apiKey = await C.decryptSecret(vault.key, deviceKey);
        var endpoint = P.buildEndpoint(provider.baseUrl);
        var res;
        try {
            res = await fetch(endpoint, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': 'Bearer ' + apiKey
                },
                body: JSON.stringify({
                    model: provider.model,
                    temperature: 0.1,
                    messages: [{ role: 'user', content: prompt }]
                })
            });
        } catch (e) {
            return { ok: false, error: '纠错请求失败：' + (e && e.message ? e.message : String(e)) };
        }
        if (!res.ok) return { ok: false, error: '纠错返回 HTTP ' + res.status };
        var payload = await res.json();
        return P2.parseCorrectionResponse(extractContent(payload));
    }

    /* ───────────────────────── UI ───────────────────────── */

    function esc(value) {
        if (window.CommonUtils && typeof window.CommonUtils.escapeHtml === 'function') {
            return window.CommonUtils.escapeHtml(value);
        }
        return '';
    }

    function providerOptionsHtml(selectedId, requireVision) {
        var P = window.HSPCBAIProviders;
        if (!P) return '';
        var list = P.listProviders();
        var out = [];
        for (var i = 0; i < list.length; i++) {
            var p = list[i];
            var canVision = P.supportsVision(p);
            var disabled = requireVision && !canVision ? ' disabled' : '';
            var label = p.name + (canVision ? ' [视觉]' : ' [纯文本]') + ' · 价格' + p.priceTier;
            out.push('<option value="' + esc(p.id) + '"' + (p.id === selectedId ? ' selected' : '') + disabled + '>' + esc(label) + '</option>');
        }
        return out.join('');
    }

    function providerBadgesHtml(selectedId) {
        var P = window.HSPCBAIProviders;
        if (!P) return '';
        var list = P.listProviders();
        var cards = [];
        for (var i = 0; i < list.length; i++) {
            var p = list[i];
            var canVision = P.supportsVision(p);
            var cls = 'ai-cap-card'
                + (p.id === selectedId ? ' is-selected' : '')
                + (ui.inputMode === 'image' && !canVision ? ' is-disabled' : '');
            var uses = Object.keys(p.useFor || {}).map(function (k) { return k + ':' + p.useFor[k]; }).join(' / ');
            cards.push('<div class="' + cls + '" data-provider-card="' + esc(p.id) + '">'
                + '<div class="ai-cap-head"><strong>' + esc(p.name) + '</strong>'
                + '<span class="ai-badge' + (canVision ? ' ai-badge-vision' : ' ai-badge-text') + '">' + (canVision ? '支持识图' : '纯文本') + '</span>'
                + '<span class="ai-badge">价格' + esc(p.priceTier) + '</span>'
                + (p.capabilities && p.capabilities.streaming ? '<span class="ai-badge">流式</span>' : '')
                + '</div>'
                + '<div class="ai-cap-desc">' + esc(p.description || '') + (uses ? ' · ' + esc(uses) : '') + '</div>'
                + (ui.inputMode === 'image' && !canVision ? '<div class="ai-cap-warn">图片输入下置灰：不支持直接看图，请切视觉模型或用本地 OCR</div>' : '')
                + '</div>');
        }
        return '<div class="ai-cap-grid" id="ai-cap-grid">' + cards.join('') + '</div>';
    }

    function subjectOptionsHtml(selectedId) {
        var out = [];
        for (var i = 0; i < SUBJECTS.length; i++) {
            var s = SUBJECTS[i];
            out.push('<option value="' + esc(s.id) + '"' + (s.id === selectedId ? ' selected' : '') + '>' + esc(s.name) + '</option>');
        }
        return out.join('');
    }

    function stepperHtml(activeStage) {
        var steps = [
            { id: 'capture', name: '1. 输入' },
            { id: 'ocr', name: '2. OCR' },
            { id: 'correct', name: '3. 纠错' },
            { id: 'extract', name: '4. 抽题' },
            { id: 'tag', name: '5. 打标' },
            { id: 'review', name: '6. 预览收录' }
        ];
        var done = (ui.job && Array.isArray(ui.job.completedStages)) ? ui.job.completedStages : [];
        return '<ol class="ai-stepper" aria-label="拆题管线阶段">' + steps.map(function (st) {
            var cls = 'ai-step';
            if (done.indexOf(st.id) !== -1) cls += ' is-done';
            else if (activeStage === st.id) cls += ' is-active';
            return '<li class="' + cls + '" data-stage="' + esc(st.id) + '">' + esc(st.name) + '</li>';
        }).join('') + '</ol>';
    }

    function renderSettings(container) {
        var el = container;
        if (typeof el === 'string') el = document.getElementById(el);
        if (!el) el = document.getElementById('ai-ingest-app');
        if (!el) {
            aiWarn('找不到挂载容器（#ai-ingest-app）');
            return null;
        }
        panelEl = el;
        var P = window.HSPCBAIProviders;
        var provider = getProvider() || (P ? P.getProvider(P.getDefaultProviderId()) : null);
        var providerId = provider ? provider.id : 'deepseek';
        var helpUrl = provider ? provider.keyHelpUrl : '';

        el.innerHTML = ''
            + '<div class="ai-panel">'
            + '<h3 class="ai-panel-title">AI 拆题（可选 · 六段管线）</h3>'
            + '<p class="ai-panel-note">默认关闭。本地能力优先，云端请求由你的浏览器直连选定厂商；'
            + 'API Key 只在本机用 WebCrypto 加密保存。所有产物均为「建议」，只进「我的题包」预览页，不写掌握度、不写错题本。'
            + ' <strong>请勿分享整本教辅扫描，仅用于个人学习整理。</strong></p>'
            + '<div id="ai-resume-banner" class="ai-resume-banner ai-row-hidden"></div>'
            + stepperHtml(ui.job ? ui.job.currentStage : 'capture')
            + '<label class="ai-row"><input type="checkbox" id="ai-enabled"> 启用 AI 拆题</label>'
            + '<label class="ai-row"><input type="checkbox" id="ai-consent"> 我确认 API Key 由我提供、产生的费用由我承担（图片出网亦需本项授权）</label>'
            + '<div class="ai-row"><label for="ai-subject">学科</label>'
            + '<select id="ai-subject">' + subjectOptionsHtml(getSubject()) + '</select></div>'
            + '<div class="ai-row"><label for="ai-provider">厂商</label>'
            + '<select id="ai-provider">' + providerOptionsHtml(providerId, ui.inputMode === 'image') + '</select>'
            + '<a id="ai-key-help" href="' + esc(helpUrl) + '" target="_blank" rel="noopener noreferrer">获取 API Key</a></div>'
            + providerBadgesHtml(providerId)
            + '<div class="ai-row ai-row-custom"><label for="ai-custom-url">自定义地址</label>'
            + '<input type="text" id="ai-custom-url" placeholder="https://api.openai.com/v1" autocomplete="off">'
            + '<label for="ai-custom-model">模型</label>'
            + '<input type="text" id="ai-custom-model" placeholder="gpt-4o-mini" autocomplete="off"></div>'
            + '<div class="ai-row"><label for="ai-key">API Key</label>'
            + '<input type="password" id="ai-key" autocomplete="off" placeholder="sk-..."></div>'
            + '<div class="ai-row"><button type="button" id="ai-save" class="ai-btn">保存配置</button>'
            + '<button type="button" id="ai-clear-cache" class="ai-btn">清除 AI 缓存</button>'
            + '<span id="ai-save-status" class="ai-status" role="status"></span></div>'
            + '<div class="ai-tabs" role="tablist">'
            + '<button type="button" id="ai-tab-text" class="ai-tab' + (ui.inputMode === 'text' ? ' is-active' : '') + '" role="tab">文本输入</button>'
            + '<button type="button" id="ai-tab-image" class="ai-tab' + (ui.inputMode === 'image' ? ' is-active' : '') + '" role="tab">图片（拍照 / 贴图 / 选图）</button>'
            + '</div>'
            + '<div id="ai-mode-text" class="' + (ui.inputMode === 'text' ? '' : 'ai-row-hidden') + '">'
            + '<div class="ai-row"><textarea id="ai-source" class="ai-textarea" rows="6" '
            + 'placeholder="粘贴学习资料原文（不会上传到本项目，只会发给你选定的厂商）"></textarea></div>'
            + '</div>'
            + '<div id="ai-mode-image" class="' + (ui.inputMode === 'image' ? '' : 'ai-row-hidden') + '">'
            + '<div id="ai-dropzone" class="ai-dropzone" tabindex="0">'
            + '<p class="ai-dropzone-text">拖拽图片到此、按 Ctrl+V 粘贴截图，或下方选择文件（单张上限 2MB，超限自动压缩）</p>'
            + '<input type="file" id="ai-image-file" accept="image/*" multiple>'
            + '</div>'
            + '<ul id="ai-page-list" class="ai-page-list"></ul>'
            + '<div class="ai-row">'
            + '<button type="button" id="ai-ocr-local" class="ai-btn ai-btn-primary">① 本地 OCR 识别</button>'
            + '<button type="button" id="ai-ocr-cloud" class="ai-btn">① 云端视觉识别（需授权）</button>'
            + '<span id="ai-ocr-status" class="ai-status" role="status"></span>'
            + '</div>'
            + '<div id="ai-cloud-notice" class="ai-cloud-notice ai-row-hidden"></div>'
            + '<div id="ai-ocr-stream" class="ai-ocr-stream ai-row-hidden"></div>'
            + '</div>'
            + '<div id="ai-correction-pane" class="ai-correction-pane ai-row-hidden"></div>'
            + '<div class="ai-row">'
            + '<button type="button" id="ai-run-correct" class="ai-btn">② 生成纠错建议（本地规则）</button>'
            + '<button type="button" id="ai-run-cloud-correct" class="ai-btn">② 云端纠错</button>'
            + '<button type="button" id="ai-analyze" class="ai-btn ai-btn-primary">拆题</button>'
            + '<span id="ai-status" class="ai-status" role="status"></span>'
            + '</div>'
            + '<div id="ai-tag-pane" class="ai-tag-pane ai-row-hidden"></div>'
            + '<div id="ai-result" class="ai-result"></div>'
            + '</div>';

        bindPanel(el);
        syncPanel();
        checkResumeBanner(el);
        renderPagesList(el);
        if (ui.job && ui.job.ocrText) renderCorrectionPane(el);
        if (ui.job && ui.job.questions && ui.job.questions.length) renderTagPane(el);
        return el;
    }

    function setStatus(node, text, isError) {
        if (!node) return;
        node.textContent = text || '';
        node.className = 'ai-status' + (isError ? ' ai-status-error' : (text ? ' ai-status-ok' : ''));
    }

    function updateStepper(el) {
        var box = el.querySelector('.ai-stepper');
        if (!box) return;
        var active = ui.job ? ui.job.currentStage : 'capture';
        var done = (ui.job && Array.isArray(ui.job.completedStages)) ? ui.job.completedStages : [];
        box.querySelectorAll('.ai-step').forEach(function (li) {
            var st = li.getAttribute('data-stage');
            li.classList.toggle('is-done', done.indexOf(st) !== -1);
            li.classList.toggle('is-active', active === st && done.indexOf(st) === -1);
        });
    }

    async function persistJob(stage, markDone) {
        var PL = await loadPipeline();
        if (!ui.job) {
            ui.job = PL.createJob({ subject: getSubject(), inputMode: ui.inputMode });
        }
        if (markDone && ui.job.completedStages.indexOf(markDone) === -1) {
            ui.job.completedStages.push(markDone);
        }
        if (stage) ui.job.currentStage = stage;
        ui.job.subject = getSubject();
        PL.saveJob(storeFacade(), ui.job);
        if (panelEl) updateStepper(panelEl);
    }

    async function checkResumeBanner(el) {
        var banner = el.querySelector('#ai-resume-banner');
        if (!banner) return;
        var PL = await loadPipeline();
        var jobs = PL.listJobs(storeFacade()).filter(function (j) {
            return j.status !== 'completed' && PL.getResumeStage(j) !== null;
        });
        if (!jobs.length) {
            banner.classList.add('ai-row-hidden');
            banner.textContent = '';
            return;
        }
        var latest = jobs[0];
        var next = PL.getResumeStage(latest);
        banner.classList.remove('ai-row-hidden');
        banner.innerHTML = '<span>发现未完成任务（停在：' + esc(next ? next.label : '待继续') + '）</span>'
            + '<button type="button" class="ai-btn ai-btn-mini" id="ai-resume-btn">继续上次</button>'
            + '<button type="button" class="ai-btn ai-btn-mini" id="ai-drop-job-btn">放弃</button>';
        var resumeBtn = banner.querySelector('#ai-resume-btn');
        var dropBtn = banner.querySelector('#ai-drop-job-btn');
        if (resumeBtn) {
            resumeBtn.addEventListener('click', function () {
                ui.job = latest;
                ui.inputMode = latest.inputMode || 'text';
                var src = el.querySelector('#ai-source');
                if (src) src.value = latest.correctedText || latest.ocrText || '';
                syncModeView(el);
                if (latest.ocrText) renderCorrectionPane(el);
                if (latest.questions && latest.questions.length) renderTagPane(el);
                updateStepper(el);
                banner.classList.add('ai-row-hidden');
                aiLog('已恢复任务', latest.id, next && next.label);
            });
        }
        if (dropBtn) {
            dropBtn.addEventListener('click', function () {
                PL.deleteJob(storeFacade(), latest.id);
                banner.classList.add('ai-row-hidden');
            });
        }
    }

    function syncModeView(el) {
        var textPane = el.querySelector('#ai-mode-text');
        var imgPane = el.querySelector('#ai-mode-image');
        var tabText = el.querySelector('#ai-tab-text');
        var tabImg = el.querySelector('#ai-tab-image');
        var providerSel = el.querySelector('#ai-provider');
        var capGrid = el.querySelector('#ai-cap-grid');
        var isImg = ui.inputMode === 'image';
        if (textPane) textPane.classList.toggle('ai-row-hidden', isImg);
        if (imgPane) imgPane.classList.toggle('ai-row-hidden', !isImg);
        if (tabText) tabText.classList.toggle('is-active', !isImg);
        if (tabImg) tabImg.classList.toggle('is-active', isImg);
        if (providerSel) {
            var cur = providerSel.value || getProviderId();
            providerSel.innerHTML = providerOptionsHtml(cur, isImg);
            if (isImg && window.HSPCBAIProviders && !HSPCBAIProviders.supportsVision(cur)) {
                var visionList = HSPCBAIProviders.listVisionProviders();
                if (visionList.length) providerSel.value = visionList[0].id;
            }
        }
        if (capGrid) {
            capGrid.outerHTML = providerBadgesHtml(providerSel ? providerSel.value : getProviderId());
        }
        updateCloudNotice(el);
    }

    function updateCloudNotice(el) {
        var notice = el.querySelector('#ai-cloud-notice');
        if (!notice) return;
        if (ui.inputMode !== 'image' || !ui.pages.length) {
            notice.classList.add('ai-row-hidden');
            notice.textContent = '';
            return;
        }
        var p = getProvider();
        var P = window.HSPCBAIProviders;
        if (p && P && P.supportsVision(p)) {
            notice.classList.remove('ai-row-hidden');
            notice.textContent = '提示：点「云端视觉识别」时，本次将把 ' + ui.pages.length + ' 张图片发送给 ' + p.name + '（模型：' + p.visionModel + '）。本地 OCR 不会上传图片。';
        } else {
            notice.classList.remove('ai-row-hidden');
            notice.textContent = '当前所选厂商为纯文本模型，不支持识图；请使用本地 OCR 或切换支持视觉的厂商。';
        }
    }

    function renderPagesList(el) {
        var list = el.querySelector('#ai-page-list');
        if (!list) return;
        if (!ui.pages.length) {
            list.innerHTML = '';
            updateCloudNotice(el);
            return;
        }
        list.innerHTML = ui.pages.map(function (pg, idx) {
            var kb = Math.max(1, Math.round((pg.finalBytes || 0) / 1024));
            var comp = pg.compressed ? '（已压缩自 ' + Math.round((pg.originalBytes || 0) / 1024) + 'KB）' : '';
            return '<li class="ai-page-item">'
                + '<span class="ai-page-name">第 ' + (idx + 1) + ' 页：' + esc(pg.name) + ' · ' + kb + 'KB' + esc(comp) + '</span>'
                + '<button type="button" class="ai-btn ai-btn-mini" data-rm-page="' + idx + '">移除</button>'
                + '</li>';
        }).join('');
        list.querySelectorAll('[data-rm-page]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                var i = Number(btn.getAttribute('data-rm-page'));
                if (i >= 0 && i < ui.pages.length) ui.pages.splice(i, 1);
                renderPagesList(el);
            });
        });
        updateCloudNotice(el);
    }

    async function addImageFiles(el, fileList) {
        var status = el.querySelector('#ai-ocr-status');
        var PL = await loadPipeline();
        var added = 0;
        for (var i = 0; i < fileList.length; i++) {
            var f = fileList[i];
            if (!f || !/^image\//i.test(f.type || '')) continue;
            try {
                var item = await PL.compressImageFile(f, PL.MAX_IMAGE_BYTES);
                ui.pages.push(item);
                added += 1;
            } catch (e) {
                setStatus(status, '添加图片失败：' + (e && e.message ? e.message : String(e)), true);
            }
        }
        if (added) {
            renderPagesList(el);
            await persistJob('ocr', 'capture');
            setStatus(status, '已添加 ' + added + ' 张图片（共 ' + ui.pages.length + ' 页）', false);
        }
    }

    function renderCorrectionPane(el) {
        var pane = el.querySelector('#ai-correction-pane');
        if (!pane || !ui.job) return;
        var PL = pipelineMod;
        var ocrText = ui.job.ocrText || '';
        var lowLines = ui.job.lowConfidenceLines || [];
        var lowSet = {};
        lowLines.forEach(function (l) {
            var idx = typeof l === 'number' ? l : l.lineIndex;
            if (Number.isInteger(idx)) lowSet[idx] = true;
        });
        var linesHtml = ocrText.replace(/\r\n/g, '\n').split('\n').map(function (ln, i) {
            return '<div class="ai-ocr-line' + (lowSet[i] ? ' is-low-conf' : '') + '">'
                + '<span class="ai-line-no">' + (i + 1) + '</span>'
                + '<span>' + esc(ln || '（空行）') + '</span>'
                + (lowSet[i] ? '<span class="ai-low-badge">低置信</span>' : '')
                + '</div>';
        }).join('');

        var corrs = Array.isArray(ui.job.corrections) ? ui.job.corrections : [];
        var emptyWarn = ui.job.emptyPages > 0
            ? '<p class="ai-status ai-status-error">⚠ 诚实提示：有 ' + ui.job.emptyPages + ' 页未识别出文字，请核对或补录。</p>'
            : '';
        var corrHtml = corrs.length
            ? corrs.map(function (c, i) {
                var st = c.status || 'pending';
                return '<div class="ai-diff-item is-' + esc(st) + '" data-corr-idx="' + i + '">'
                    + '<div class="ai-diff-change"><del>' + esc(c.from) + '</del> → <ins>' + esc(st === 'edited' && c.editedText != null ? c.editedText : c.to) + '</ins></div>'
                    + '<div class="ai-diff-reason">' + esc(c.reason || '') + ' · 状态：' + esc(st === 'accepted' ? '已采纳' : st === 'rejected' ? '已拒绝' : st === 'edited' ? '已手改' : '待批准') + '</div>'
                    + '<div class="ai-diff-actions">'
                    + '<button type="button" class="ai-btn ai-btn-mini" data-corr-act="accept" data-corr-idx="' + i + '">采纳</button>'
                    + '<button type="button" class="ai-btn ai-btn-mini" data-corr-act="reject" data-corr-idx="' + i + '">拒绝</button>'
                    + '<input type="text" class="ai-diff-edit" data-corr-edit="' + i + '" value="' + esc(c.editedText != null ? c.editedText : c.to) + '" aria-label="手改修正文本">'
                    + '<button type="button" class="ai-btn ai-btn-mini" data-corr-act="edit" data-corr-idx="' + i + '">应用手改</button>'
                    + '</div></div>';
            }).join('')
            : '<p class="ai-panel-note">暂无待批准纠错项；可直接核对左侧原文后进入抽题。</p>';

        var finalPreview = PL ? PL.applyCorrectionDecisions(ocrText, corrs) : (ui.job.correctedText || ocrText);
        ui.job.correctedText = finalPreview;

        pane.classList.remove('ai-row-hidden');
        pane.innerHTML = '<h4>② 纠错双栏对照（逐处批准，不整段覆盖）</h4>'
            + emptyWarn
            + '<div class="ai-diff-grid">'
            + '<div class="ai-diff-col"><div class="ai-diff-title">OCR 原文</div><div class="ai-ocr-lines">' + linesHtml + '</div></div>'
            + '<div class="ai-diff-col"><div class="ai-diff-title">建议修正（' + corrs.length + ' 处）</div>' + corrHtml + '</div>'
            + '</div>'
            + '<div class="ai-row"><button type="button" id="ai-apply-corrected" class="ai-btn ai-btn-primary">确认纠错结果并填入原文框</button></div>';

        pane.querySelectorAll('[data-corr-act]').forEach(function (btn) {
            btn.addEventListener('click', async function () {
                var idx = Number(btn.getAttribute('data-corr-idx'));
                var act = btn.getAttribute('data-corr-act');
                var item = ui.job.corrections[idx];
                if (!item) return;
                if (act === 'accept') item.status = 'accepted';
                else if (act === 'reject') item.status = 'rejected';
                else if (act === 'edit') {
                    var inp = pane.querySelector('[data-corr-edit="' + idx + '"]');
                    item.status = 'edited';
                    item.editedText = inp ? inp.value : item.to;
                }
                await persistJob('correct', null);
                renderCorrectionPane(el);
            });
        });
        var applyBtn = pane.querySelector('#ai-apply-corrected');
        if (applyBtn) {
            applyBtn.addEventListener('click', async function () {
                var src = el.querySelector('#ai-source');
                if (src) src.value = ui.job.correctedText || ui.job.ocrText;
                await persistJob('extract', 'correct');
                var st = el.querySelector('#ai-status');
                setStatus(st, '纠错结果已确认，请点「拆题」进入结构化抽题', false);
            });
        }
    }

    async function renderTagPane(el) {
        var pane = el.querySelector('#ai-tag-pane');
        if (!pane || !ui.job || !Array.isArray(ui.job.questions) || !ui.job.questions.length) {
            if (pane) pane.classList.add('ai-row-hidden');
            return;
        }
        var vocab = await getTagVocab();
        var vocabTags = vocab && Array.isArray(vocab.tags) ? vocab.tags.map(function (t) { return t.name; }) : [];
        var qs = ui.job.questions;
        pane.classList.remove('ai-row-hidden');
        pane.innerHTML = '<h4>⑤ 知识点与标签确认（人工可改，确认后推送预览页）</h4>'
            + '<ul class="ai-tag-list">' + qs.map(function (q, i) {
                var dupHtml = q.duplicateOf
                    ? '<div class="ai-dup-warn">⚠ 与已有题 ' + esc(q.duplicateOf.id) + ' 相似度 ' + Math.round((q.duplicateOf.score || 0.9) * 100) + '%（疑似重复）</div>'
                    : '';
                var curTags = Array.isArray(q.tags) ? q.tags.join('、') : '';
                return '<li class="ai-tag-item">'
                    + '<div class="ai-tag-stem"><strong>第 ' + (i + 1) + ' 题</strong> · ' + esc(q.type || q.qType) + ' · ' + esc(q.kp) + '</div>'
                    + '<div>' + esc(q.question) + '</div>'
                    + dupHtml
                    + '<label class="ai-row">标签（逗号/顿号分隔，词表闭集）：'
                    + '<input type="text" class="ai-tag-input" data-q-idx="' + i + '" value="' + esc(curTags) + '" list="ai-tag-datalist">'
                    + '</label></li>';
            }).join('') + '</ul>'
            + '<datalist id="ai-tag-datalist">' + vocabTags.map(function (t) { return '<option value="' + esc(t) + '"></option>'; }).join('') + '</datalist>'
            + '<div class="ai-row"><button type="button" id="ai-push-preview" class="ai-btn ai-btn-primary">推送至「我的题包」预览页</button></div>';

        var pushBtn = pane.querySelector('#ai-push-preview');
        if (pushBtn) {
            pushBtn.addEventListener('click', async function () {
                var T = await loadTagVocabModule();
                var inputs = pane.querySelectorAll('.ai-tag-input');
                var finalQs = qs.map(function (q) { return Object.assign({}, q); });
                inputs.forEach(function (inp) {
                    var i = Number(inp.getAttribute('data-q-idx'));
                    var raw = String(inp.value || '').split(/[、,，;；\s]+/).map(function (x) { return x.trim(); }).filter(Boolean);
                    var v = vocab ? T.validateTags(raw, vocab) : { valid: raw };
                    finalQs[i].tags = v.valid.slice(0, 3);
                });
                ui.job.questions = finalQs;
                ui.job.status = 'completed';
                await persistJob('review', 'tag');
                await persistJob('review', 'review');
                if (window.HSPCBBus && typeof HSPCBBus.emit === 'function') {
                    HSPCBBus.emit('ai:questions', { questions: finalQs });
                }
                setStatus(el.querySelector('#ai-status'), '已推送 ' + finalQs.length + ' 题至「我的题包」预览页', false);
            });
        }
    }

    function bindPanel(el) {
        var enabledBox = el.querySelector('#ai-enabled');
        var consentBox = el.querySelector('#ai-consent');
        var providerSel = el.querySelector('#ai-provider');
        var subjectSel = el.querySelector('#ai-subject');
        var customUrl = el.querySelector('#ai-custom-url');
        var customModel = el.querySelector('#ai-custom-model');
        var keyInput = el.querySelector('#ai-key');
        var helpLink = el.querySelector('#ai-key-help');
        var saveBtn = el.querySelector('#ai-save');
        var clearCacheBtn = el.querySelector('#ai-clear-cache');
        var saveStatus = el.querySelector('#ai-save-status');
        var analyzeBtn = el.querySelector('#ai-analyze');
        var status = el.querySelector('#ai-status');
        var sourceBox = el.querySelector('#ai-source');
        var result = el.querySelector('#ai-result');
        var tabText = el.querySelector('#ai-tab-text');
        var tabImage = el.querySelector('#ai-tab-image');
        var dropzone = el.querySelector('#ai-dropzone');
        var fileInput = el.querySelector('#ai-image-file');
        var ocrLocalBtn = el.querySelector('#ai-ocr-local');
        var ocrCloudBtn = el.querySelector('#ai-ocr-cloud');
        var ocrStatus = el.querySelector('#ai-ocr-status');
        var ocrStream = el.querySelector('#ai-ocr-stream');
        var runCorrectBtn = el.querySelector('#ai-run-correct');
        var runCloudCorrectBtn = el.querySelector('#ai-run-cloud-correct');

        if (enabledBox) enabledBox.addEventListener('change', function () { setEnabled(enabledBox.checked); });
        if (consentBox) consentBox.addEventListener('change', function () { setConsent(consentBox.checked); });
        if (subjectSel) subjectSel.addEventListener('change', function () { setSubject(subjectSel.value); });
        if (providerSel) {
            providerSel.addEventListener('change', function () {
                setProviderId(providerSel.value);
                updateCustomRow();
                updateHelpLink();
                updateCloudNotice(el);
                var capGrid = el.querySelector('#ai-cap-grid');
                if (capGrid) capGrid.outerHTML = providerBadgesHtml(providerSel.value);
            });
        }
        if (customUrl) customUrl.addEventListener('change', function () { storeSet(KEYS.CUSTOM_URL, customUrl.value.trim()); });
        if (customModel) customModel.addEventListener('change', function () { storeSet(KEYS.CUSTOM_MODEL, customModel.value.trim()); });

        if (tabText) {
            tabText.addEventListener('click', function () {
                ui.inputMode = 'text';
                syncModeView(el);
            });
        }
        if (tabImage) {
            tabImage.addEventListener('click', function () {
                ui.inputMode = 'image';
                syncModeView(el);
            });
        }

        if (fileInput) {
            fileInput.addEventListener('change', function () {
                if (fileInput.files && fileInput.files.length) addImageFiles(el, fileInput.files);
            });
        }
        if (dropzone) {
            dropzone.addEventListener('dragover', function (e) { e.preventDefault(); dropzone.classList.add('is-dragover'); });
            dropzone.addEventListener('dragleave', function () { dropzone.classList.remove('is-dragover'); });
            dropzone.addEventListener('drop', function (e) {
                e.preventDefault();
                dropzone.classList.remove('is-dragover');
                if (e.dataTransfer && e.dataTransfer.files) addImageFiles(el, e.dataTransfer.files);
            });
        }
        // 支持直接在拆题面板粘贴截图（Ctrl+V）
        el.addEventListener('paste', function (e) {
            var items = e.clipboardData && e.clipboardData.items;
            if (!items) return;
            var files = [];
            for (var i = 0; i < items.length; i++) {
                if (items[i].kind === 'file' && /^image\//i.test(items[i].type || '')) {
                    var f = items[i].getAsFile();
                    if (f) files.push(f);
                }
            }
            if (files.length) {
                ui.inputMode = 'image';
                syncModeView(el);
                addImageFiles(el, files);
            }
        });

        async function handleOcrResult(r) {
            var PL = await loadPipeline();
            if (!ui.job) ui.job = PL.createJob({ subject: getSubject(), inputMode: 'image' });
            ui.job.ocrText = r.text || '';
            ui.job.pages = r.pages || [];
            ui.job.emptyPages = r.emptyPages || 0;
            ui.job.lowConfidenceLines = r.lowConfidenceLines || [];
            if (r.text) {
                var corr = PL.localCorrectText(r.text);
                ui.job.corrections = corr.corrections;
                ui.job.correctedText = r.text;
                await persistJob('correct', 'ocr');
                renderCorrectionPane(el);
                var msg = '识别完成：' + (r.pages ? r.pages.length : 0) + ' 页';
                if (r.emptyPages > 0) msg += '，' + r.emptyPages + ' 页未识别';
                if (r.lowConfidenceLines && r.lowConfidenceLines.length) msg += '，' + r.lowConfidenceLines.length + ' 行低置信已标红';
                setStatus(ocrStatus, msg, false);
            } else {
                setStatus(ocrStatus, r.error || '未识别出文字', true);
                if (r.cloudFailed) {
                    var notice = el.querySelector('#ai-cloud-notice');
                    if (notice) {
                        notice.classList.remove('ai-row-hidden');
                        notice.innerHTML = '<span>云端视觉失败：' + esc(r.error || '') + '。不会静默换模型：</span>'
                            + '<button type="button" class="ai-btn ai-btn-mini" id="ai-fallback-local-ocr">改用本地 OCR</button>';
                        var fbBtn = notice.querySelector('#ai-fallback-local-ocr');
                        if (fbBtn && ocrLocalBtn) fbBtn.addEventListener('click', function () { ocrLocalBtn.click(); });
                    }
                }
            }
        }

        function streamPage(pg, all) {
            if (!ocrStream) return;
            ocrStream.classList.remove('ai-row-hidden');
            ocrStream.textContent = all.map(function (p) {
                return '【第 ' + (p.index + 1) + ' 页】' + (p.empty ? '（未识别出文字）' : p.text);
            }).join('\n\n');
        }

        if (ocrLocalBtn) {
            ocrLocalBtn.addEventListener('click', async function () {
                if (!ui.pages.length) {
                    setStatus(ocrStatus, '请先粘贴、拖入或选择至少 1 张图片', true);
                    return;
                }
                setStatus(ocrStatus, '正在本地逐页识别…', false);
                var PL = await loadPipeline();
                var r = await PL.runLocalOcr(ui.pages, { adapter: ocrAdapter, onPage: streamPage });
                await handleOcrResult(r);
            });
        }

        if (ocrCloudBtn) {
            ocrCloudBtn.addEventListener('click', async function () {
                if (!ui.pages.length) {
                    setStatus(ocrStatus, '请先粘贴、拖入或选择至少 1 张图片', true);
                    return;
                }
                setStatus(ocrStatus, '正在请求云端视觉模型…', false);
                var r = await runCloudVisionOcr(ui.pages, streamPage);
                await handleOcrResult(r);
            });
        }

        if (runCorrectBtn) {
            runCorrectBtn.addEventListener('click', async function () {
                var PL = await loadPipeline();
                var text = (sourceBox && sourceBox.value) || (ui.job && ui.job.ocrText) || '';
                if (!text.trim()) {
                    setStatus(status, '没有可纠错的文本', true);
                    return;
                }
                if (!ui.job) ui.job = PL.createJob({ subject: getSubject(), inputMode: ui.inputMode });
                ui.job.ocrText = text;
                var corr = PL.localCorrectText(text);
                ui.job.corrections = corr.corrections;
                await persistJob('correct', 'capture');
                renderCorrectionPane(el);
                setStatus(status, '已生成 ' + corr.corrections.length + ' 处本地纠错建议，请逐处批准', false);
            });
        }

        if (runCloudCorrectBtn) {
            runCloudCorrectBtn.addEventListener('click', async function () {
                var PL = await loadPipeline();
                var text = (sourceBox && sourceBox.value) || (ui.job && ui.job.ocrText) || '';
                if (!text.trim()) {
                    setStatus(status, '没有可纠错的文本', true);
                    return;
                }
                setStatus(status, '正在请求云端纠错…', false);
                var r = await requestCloudCorrection(text);
                if (!r.ok) {
                    setStatus(status, r.error || '云端纠错失败', true);
                    return;
                }
                if (!ui.job) ui.job = PL.createJob({ subject: getSubject(), inputMode: ui.inputMode });
                ui.job.ocrText = text;
                ui.job.corrections = r.corrections;
                await persistJob('correct', 'capture');
                renderCorrectionPane(el);
                setStatus(status, '已收到 ' + r.corrections.length + ' 处云端纠错建议，请逐处批准', false);
            });
        }

        if (saveBtn) {
            saveBtn.addEventListener('click', function () {
                setStatus(saveStatus, '正在保存…', false);
                var id = providerSel ? providerSel.value : getProviderId();
                var key = keyInput ? keyInput.value : '';
                var opts = {
                    baseUrl: customUrl ? customUrl.value.trim() : '',
                    model: customModel ? customModel.value.trim() : ''
                };
                configureProvider(id, key, opts).then(function (r) {
                    if (!r.ok) {
                        setStatus(saveStatus, r.error || '保存失败', true);
                        return;
                    }
                    setStatus(saveStatus, '已保存（Key 已加密存本机）', false);
                    if (keyInput) keyInput.value = '';
                }).catch(function (e) {
                    setStatus(saveStatus, '保存失败：' + (e && e.message ? e.message : String(e)), true);
                });
            });
        }

        if (clearCacheBtn) {
            clearCacheBtn.addEventListener('click', function () {
                clearAiCache().then(function (n) {
                    setStatus(saveStatus, '已清除 ' + n + ' 条 AI 缓存（未影响题包）', false);
                });
            });
        }

        if (analyzeBtn) {
            analyzeBtn.addEventListener('click', async function () {
                setStatus(status, '正在请求厂商…', false);
                if (result) result.textContent = '';
                var text = (sourceBox && sourceBox.value) || (ui.job && (ui.job.correctedText || ui.job.ocrText)) || '';
                var corrs = (ui.job && Array.isArray(ui.job.corrections))
                    ? ui.job.corrections.filter(function (c) { return c.status === 'accepted' || c.status === 'edited'; })
                    : [];
                analyze(text, { corrections: corrs, skipEmit: true }).then(async function (r) {
                    if (!r.ok) {
                        setStatus(status, r.error || '拆题失败', true);
                        return;
                    }
                    var PL = await loadPipeline();
                    if (!ui.job) ui.job = PL.createJob({ subject: getSubject(), inputMode: ui.inputMode });
                    ui.job.questions = r.questions;
                    ui.job.duplicates = r.duplicates || [];
                    ui.job.promptVersion = r.promptVersion || '';
                    await persistJob('tag', 'extract');
                    setStatus(status, '已解析 ' + r.questions.length + ' 道题' + (r.cached ? '（命中本地缓存）' : '') + '，请在下方确认标签后推送预览', false);
                    renderSummary(result, r.questions);
                    renderTagPane(el);
                }).catch(function (e) {
                    setStatus(status, '拆题失败：' + (e && e.message ? e.message : String(e)), true);
                });
            });
        }

        function updateCustomRow() {
            var row = el.querySelector('.ai-row-custom');
            if (!row) return;
            var isCustom = providerSel && providerSel.value === 'custom';
            row.classList.toggle('ai-row-hidden', !isCustom);
        }

        function updateHelpLink() {
            if (!helpLink) return;
            var P = window.HSPCBAIProviders;
            var id = providerSel ? providerSel.value : getProviderId();
            var p = P ? P.getProvider(id) : null;
            helpLink.setAttribute('href', p ? p.keyHelpUrl : '');
            helpLink.textContent = p ? '获取 API Key（' + p.name + '）' : '获取 API Key';
        }
    }

    function renderSummary(node, questions) {
        if (!node) return;
        var kps = [];
        for (var i = 0; i < questions.length; i++) {
            var kp = questions[i] && questions[i].kp;
            if (kp && kps.indexOf(kp) === -1) kps.push(kp);
        }
        var items = [];
        for (var j = 0; j < questions.length; j++) {
            var q = questions[j] || {};
            var tagsText = Array.isArray(q.tags) && q.tags.length ? '｜标签：' + q.tags.join('、') : '';
            items.push('<li>' + esc(q.type || q.qType) + '｜' + esc(q.kp) + esc(tagsText) + '｜' + esc(q.question) + '</li>');
        }
        node.innerHTML = '<p class="ai-result-head">共 ' + questions.length + ' 题，涉及 ' + kps.length
            + ' 个知识点：' + esc(kps.join('、')) + '</p>'
            + '<ul class="ai-result-list">' + items.join('') + '</ul>'
            + '<p class="ai-result-note">结果待推送到「我的题包」预览（ai:questions 事件），未写入掌握度与错题本。</p>';
    }

    function syncPanel() {
        var el = panelEl || document.getElementById('ai-ingest-app');
        if (!el) return;
        var enabledBox = el.querySelector('#ai-enabled');
        var consentBox = el.querySelector('#ai-consent');
        var providerSel = el.querySelector('#ai-provider');
        var subjectSel = el.querySelector('#ai-subject');
        var customUrl = el.querySelector('#ai-custom-url');
        var customModel = el.querySelector('#ai-custom-model');
        var helpLink = el.querySelector('#ai-key-help');
        if (enabledBox) enabledBox.checked = isEnabled();
        if (consentBox) consentBox.checked = hasConsent();
        if (providerSel) providerSel.value = getProviderId();
        if (subjectSel) subjectSel.value = getSubject();
        var provider = getProvider();
        if (customUrl) customUrl.value = provider && provider.id === 'custom' ? provider.baseUrl : (storeGet(KEYS.CUSTOM_URL) || '');
        if (customModel) customModel.value = storeGet(KEYS.CUSTOM_MODEL) || '';
        if (helpLink && provider) {
            helpLink.setAttribute('href', provider.keyHelpUrl);
            helpLink.textContent = '获取 API Key（' + provider.name + '）';
        }
        var row = el.querySelector('.ai-row-custom');
        if (row) row.classList.toggle('ai-row-hidden', !(provider && provider.id === 'custom'));
    }

    window.HSPCBAIIngest = {
        version: '2.0',
        SUBJECTS: SUBJECTS,
        isEnabled: isEnabled,
        setEnabled: setEnabled,
        hasConsent: hasConsent,
        setConsent: setConsent,
        getSubject: getSubject,
        setSubject: setSubject,
        getProviderId: getProviderId,
        getProvider: getProvider,
        configureProvider: configureProvider,
        clearKey: clearKey,
        hasKey: hasKey,
        clearAiCache: clearAiCache,
        setOcrAdapter: setOcrAdapter,
        analyze: analyze,
        renderSettings: renderSettings
    };

    function autoMount() {
        var el = document.getElementById('ai-ingest-app');
        if (el) renderSettings(el);
    }
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', autoMount);
    } else {
        autoMount();
    }
})();
