// ai-ingest.js — AI 拆题业务与设置 UI（v1.12 S5）
//
// 需求依据（优化方案 §4 / §7 / §10 / §12）：
//   · 可选、默认关、用户自带 Key、浏览器直连厂商（不经过本项目任何服务器）；
//   · 严格 JSON 协议，失败不写入任何数据；
//   · AI 拆题结果**只广播**（HSPCBBus.emit('ai:questions', {questions})），
//     由「我的题包」模块订阅并进入预览页——本模块不直接入库、不写掌握度、不写错题本
//     （§4 原则 2「AI 判定永不写进掌握度/错题本」）。
//   · 请求地址必须命中 CSP connect-src 白名单（js/ai-providers.js 的 assertProviderAllowed）。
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

    var panelEl = null;    // 最近一次 renderSettings 挂载的容器
    var protocol = null;   // js/modules/ai-protocol.js
    var cryptoMod = null;  // js/modules/ai-crypto.js
    var kpCache = {};

    /* ───────────────────────── 存储 ───────────────────────── */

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
        // 同时镜像一份到 HSPCBStore（密文），IndexedDB 不可用时可回退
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

    /** 校验学科 id：合法返回该 id，否则回落到当前学科。 */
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

    /** 取当前厂商（自定义厂商用用户填的 baseUrl / model 覆盖）。 */
    function getProvider() {
        var P = window.HSPCBAIProviders;
        if (!P) return null;
        var p = P.getProvider(getProviderId());
        if (!p) return null;
        if (p.id === 'custom') {
            var url = storeGet(KEYS.CUSTOM_URL);
            var model = storeGet(KEYS.CUSTOM_MODEL);
            if (url) p.baseUrl = url;
            if (model) p.model = model;
        }
        return p;
    }

    /* ───────────────────────── ESM 模块加载 ───────────────────────── */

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

    /* ───────────────────────── 知识点索引 ───────────────────────── */

    function fetchJson(relPath) {
        var url = new URL(relPath, document.baseURI).href;
        return fetch(url).then(function (res) {
            if (!res.ok) throw new Error('HTTP ' + res.status);
            return res.json();
        });
    }

    /** 收集 knowledge.json 里的全部 topic 名（兼容嵌套 chapters）。 */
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

    /* ───────────────────────── Key 配置 ───────────────────────── */

    /**
     * 保存厂商与 API Key（Key 用设备密钥 AES-GCM 加密后落盘）。
     * @param {string} providerId 厂商 id
     * @param {string} apiKey 明文 Key（仅在内存里出现，落盘的是密文）
     * @param {object} [opts] { baseUrl, model } 自定义厂商用
     * @returns {Promise<{ok: boolean, error?: string}>}
     */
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

    /** 清除已保存的 Key（只清密文与设备材料）。 */
    async function clearKey() {
        await writeVault(null);
        storeSet(KEYS.VAULT, '');
        syncPanel();
        return true;
    }

    /** 是否已保存 Key（不解密、不发起任何请求）。 */
    async function hasKey() {
        var vault = await readVault();
        return !!(vault && vault.key && vault.key.iv && vault.key.data);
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
     * @param {object} [opts] { subject }
     * @returns {Promise<{ok: boolean, questions: Array, error?: string, errors?: string[]}>}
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
        var index;
        try {
            C = await loadCrypto();
            P2 = await loadProtocol();
            index = await getKnowledgeIndex(subject);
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

        var prompt = P2.buildPrompt(text, {
            subject: subject,
            subjectName: getSubjectName(subject),
            minQuestions: 5,
            maxQuestions: 10,
            knowledgePoints: index.list()
        });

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

        var content = extractContent(payload);
        if (!content) {
            return fail('厂商返回中没有可解析的内容（choices 为空），本次未写入任何数据');
        }

        var parsed = P2.parseAnalysis(content, {
            kpResolver: function (kp) { return index.resolve(kp); },
            maxQuestions: 30
        });
        if (!parsed.ok) {
            var first = parsed.errors.slice(0, 3).join('；');
            return fail('拆题结果未通过严格校验，本次未写入任何数据：' + first, parsed.errors);
        }

        // 只广播，不入库：预览与收录由「我的题包」模块负责（§7 预览页必经）
        if (window.HSPCBBus && typeof HSPCBBus.emit === 'function') {
            HSPCBBus.emit('ai:questions', { questions: parsed.questions });
        }
        return { ok: true, questions: parsed.questions, error: '', errors: [] };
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

    /* ───────────────────────── UI ───────────────────────── */

    /** 统一走 CommonUtils.escapeHtml；缺失时返回空串（失败即空，不做未转义拼接）。 */
    function esc(value) {
        if (window.CommonUtils && typeof window.CommonUtils.escapeHtml === 'function') {
            return window.CommonUtils.escapeHtml(value);
        }
        return '';
    }

    function providerOptionsHtml(selectedId) {
        var P = window.HSPCBAIProviders;
        if (!P) return '';
        var list = P.listProviders();
        var out = [];
        for (var i = 0; i < list.length; i++) {
            var p = list[i];
            out.push('<option value="' + esc(p.id) + '"' + (p.id === selectedId ? ' selected' : '') + '>' + esc(p.name) + '</option>');
        }
        return out.join('');
    }

    function subjectOptionsHtml(selectedId) {
        var out = [];
        for (var i = 0; i < SUBJECTS.length; i++) {
            var s = SUBJECTS[i];
            out.push('<option value="' + esc(s.id) + '"' + (s.id === selectedId ? ' selected' : '') + '>' + esc(s.name) + '</option>');
        }
        return out.join('');
    }

    /**
     * 渲染设置面板。
     * @param {Element|string} [container] 容器元素或容器 id；缺省找 #ai-ingest-app
     * @returns {Element|null} 渲染到的容器
     */
    function renderSettings(container) {
        var el = container;
        if (typeof el === 'string') el = document.getElementById(el);
        if (!el) el = document.getElementById('ai-ingest-app');
        if (!el) {
            console.warn('[ai-ingest] 找不到挂载容器（#ai-ingest-app）');
            return null;
        }
        panelEl = el;
        var P = window.HSPCBAIProviders;
        var provider = getProvider() || (P ? P.getProvider(P.getDefaultProviderId()) : null);
        var providerId = provider ? provider.id : 'deepseek';
        var helpUrl = provider ? provider.keyHelpUrl : '';

        el.innerHTML = ''
            + '<div class="ai-panel">'
            + '<h3 class="ai-panel-title">AI 拆题（可选）</h3>'
            + '<p class="ai-panel-note">默认关闭。请求由你的浏览器直连厂商，本项目没有服务器、不收集任何数据；'
            + 'API Key 只在本机用 WebCrypto 加密保存。AI 出的题只进「我的题包」预览页，不写掌握度、不写错题本。</p>'
            + '<label class="ai-row"><input type="checkbox" id="ai-enabled"> 启用 AI 拆题</label>'
            + '<label class="ai-row"><input type="checkbox" id="ai-consent"> 我确认 API Key 由我提供、产生的费用由我承担</label>'
            + '<div class="ai-row"><label for="ai-subject">学科</label>'
            + '<select id="ai-subject">' + subjectOptionsHtml(getSubject()) + '</select></div>'
            + '<div class="ai-row"><label for="ai-provider">厂商</label>'
            + '<select id="ai-provider">' + providerOptionsHtml(providerId) + '</select>'
            + '<a id="ai-key-help" href="' + esc(helpUrl) + '" target="_blank" rel="noopener noreferrer">获取 API Key</a></div>'
            + '<div class="ai-row ai-row-custom"><label for="ai-custom-url">自定义地址</label>'
            + '<input type="text" id="ai-custom-url" placeholder="https://api.openai.com/v1" autocomplete="off">'
            + '<label for="ai-custom-model">模型</label>'
            + '<input type="text" id="ai-custom-model" placeholder="gpt-4o-mini" autocomplete="off"></div>'
            + '<div class="ai-row"><label for="ai-key">API Key</label>'
            + '<input type="password" id="ai-key" autocomplete="off" placeholder="sk-..."></div>'
            + '<div class="ai-row"><button type="button" id="ai-save" class="ai-btn">保存配置</button>'
            + '<span id="ai-save-status" class="ai-status" role="status"></span></div>'
            + '<div class="ai-row"><textarea id="ai-source" class="ai-textarea" rows="6" '
            + 'placeholder="粘贴学习资料原文（不会上传到本项目，只会发给你选定的厂商）"></textarea></div>'
            + '<div class="ai-row"><button type="button" id="ai-analyze" class="ai-btn ai-btn-primary">拆题</button>'
            + '<span id="ai-status" class="ai-status" role="status"></span></div>'
            + '<div id="ai-result" class="ai-result"></div>'
            + '</div>';

        bindPanel(el);
        syncPanel();
        return el;
    }

    /** 绑定面板事件（全部 addEventListener，不使用内联事件属性）。 */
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
        var saveStatus = el.querySelector('#ai-save-status');
        var analyzeBtn = el.querySelector('#ai-analyze');
        var status = el.querySelector('#ai-status');
        var sourceBox = el.querySelector('#ai-source');
        var result = el.querySelector('#ai-result');

        function setStatus(node, text, isError) {
            if (!node) return;
            node.textContent = text || '';
            node.className = 'ai-status' + (isError ? ' ai-status-error' : (text ? ' ai-status-ok' : ''));
        }

        if (enabledBox) {
            enabledBox.addEventListener('change', function () {
                setEnabled(enabledBox.checked);
            });
        }
        if (consentBox) {
            consentBox.addEventListener('change', function () {
                setConsent(consentBox.checked);
            });
        }
        if (subjectSel) {
            subjectSel.addEventListener('change', function () {
                setSubject(subjectSel.value);
            });
        }
        if (providerSel) {
            providerSel.addEventListener('change', function () {
                setProviderId(providerSel.value);
                updateCustomRow();
                updateHelpLink();
            });
        }
        if (customUrl) {
            customUrl.addEventListener('change', function () {
                storeSet(KEYS.CUSTOM_URL, customUrl.value.trim());
            });
        }
        if (customModel) {
            customModel.addEventListener('change', function () {
                storeSet(KEYS.CUSTOM_MODEL, customModel.value.trim());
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
        if (analyzeBtn) {
            analyzeBtn.addEventListener('click', function () {
                setStatus(status, '正在请求厂商…', false);
                if (result) result.textContent = '';
                var text = sourceBox ? sourceBox.value : '';
                analyze(text).then(function (r) {
                    if (!r.ok) {
                        setStatus(status, r.error || '拆题失败', true);
                        return;
                    }
                    setStatus(status, '已解析 ' + r.questions.length + ' 道题', false);
                    renderSummary(result, r.questions);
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

    /** 结果摘要（只展示标题与知识点，不展开全文——预览与编辑在「我的题包」里做）。 */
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
            items.push('<li>' + esc(q.type || q.qType) + '｜' + esc(q.kp) + '｜' + esc(q.question) + '</li>');
        }
        node.innerHTML = '<p class="ai-result-head">共 ' + questions.length + ' 题，涉及 ' + kps.length
            + ' 个知识点：' + esc(kps.join('、')) + '</p>'
            + '<ul class="ai-result-list">' + items.join('') + '</ul>'
            + '<p class="ai-result-note">结果已推送到「我的题包」预览（ai:questions 事件），未写入掌握度与错题本。</p>';
    }

    /** 把当前状态回填到面板控件。 */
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

    /* ───────────────────────── 导出 ───────────────────────── */

    window.HSPCBAIIngest = {
        version: '1.0',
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
        analyze: analyze,
        renderSettings: renderSettings
    };

    // 页面就绪后自动挂载（父会话在 index.html 放好 #ai-ingest-app 容器即可）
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
