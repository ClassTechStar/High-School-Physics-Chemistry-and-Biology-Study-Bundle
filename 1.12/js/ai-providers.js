// ai-providers.js — AI 厂商预设、多模态能力注册表与 CSP 白名单校验（v1.12 S5 / 第三轮 S2）
//
// 需求依据（优化方案 §1 第 8 条 / §10 / 第三轮 S2）：
//   · 厂商预设：智谱 GLM / DeepSeek / Qwen / Moonshot / 自定义（OpenAI 兼容），
//     每项带 keyHelpUrl（首次配置不迷路）以及多模态能力元数据：
//     capabilities:{vision, streaming}、visionModel、priceTier、useFor、fallbackTo；
//   · 全部走 OpenAI 兼容的 /chat/completions 协议；
//   · 请求地址必须命中 1.12/data/csp-allowlist.json 的白名单，否则拒绝发起请求
//     （与 index.html 的 connect-src 同一份清单，由 scripts/check-csp-allowlist.mjs 保证同步）。
//   · fallback 链显式声明：云端视觉失败时提示用户是否切到 local-ocr，绝不静默换模型。
//
// 本文件是 classic script（同步可用），不依赖 DOM：单元测试用 node:vm 装载同一份源码。
// 幂等：重复注入不会覆盖已有实例（e2e 与 index.html 双路装载时保持同一对象）。

(function () {
    'use strict';

    if (window.HSPCBAIProviders) return;

    /** 可选 fallback 目标白名单（本地 OCR，不联网）。 */
    var FALLBACK_TARGETS = ['local-ocr'];

    /**
     * 厂商预设。baseUrl 一律是 OpenAI 兼容接口的根路径，
     * 实际请求地址 = baseUrl + '/chat/completions'。
     * keyHelpUrl 指向该厂商官方控制台首页（首次配置入口）。
     */
    var PROVIDERS = [
        {
            id: 'zhipu',
            name: '智谱 GLM',
            baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
            model: 'glm-4-flash',
            visionModel: 'glm-4v-flash',
            capabilities: { vision: true, streaming: true },
            priceTier: '低',
            useFor: { '拆题': 'glm-4v-flash', '讲解': 'glm-4-flash', '纠错': 'glm-4-flash' },
            description: '高性价比，带视觉模型可拍照拆图',
            fallbackTo: 'local-ocr',
            keyHelpUrl: 'https://open.bigmodel.cn'
        },
        {
            id: 'deepseek',
            name: 'DeepSeek',
            baseUrl: 'https://api.deepseek.com/v1',
            model: 'deepseek-chat',
            visionModel: null,
            capabilities: { vision: false, streaming: true },
            priceTier: '低',
            useFor: { '纠错': 'deepseek-chat', '讲解': 'deepseek-chat', '打标': 'deepseek-chat' },
            description: '纯文本推理与纠错强项，不支持直接看图',
            fallbackTo: 'local-ocr',
            keyHelpUrl: 'https://platform.deepseek.com'
        },
        {
            id: 'qwen',
            name: '通义千问 Qwen',
            baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
            model: 'qwen-plus',
            visionModel: 'qwen-vl-max',
            capabilities: { vision: true, streaming: true },
            priceTier: '低',
            useFor: { '拆题': 'qwen-vl-max', '讲解': 'qwen-plus', '纠错': 'qwen-plus' },
            description: '中文视觉理解与长讲义拆解均衡',
            fallbackTo: 'local-ocr',
            keyHelpUrl: 'https://bailian.console.aliyun.com'
        },
        {
            id: 'moonshot',
            name: 'Moonshot',
            baseUrl: 'https://api.moonshot.cn/v1',
            model: 'moonshot-v1-8k',
            visionModel: null,
            capabilities: { vision: false, streaming: true },
            priceTier: '中',
            useFor: { '总结': 'moonshot-v1-8k', '讲解': 'moonshot-v1-8k' },
            description: '长文本摘要与讲解，纯文本不支持直接看图',
            fallbackTo: 'local-ocr',
            keyHelpUrl: 'https://platform.moonshot.cn'
        },
        {
            id: 'custom',
            name: '自定义（OpenAI 兼容）',
            baseUrl: 'https://api.openai.com/v1',
            model: 'gpt-4o-mini',
            visionModel: 'gpt-4o-mini',
            capabilities: { vision: true, streaming: true },
            priceTier: '中',
            useFor: { '拆题': 'gpt-4o-mini', '讲解': 'gpt-4o-mini' },
            description: '兼容 OpenAI 协议的自定义地址（需命中 CSP 白名单）',
            fallbackTo: 'local-ocr',
            keyHelpUrl: 'https://platform.openai.com'
        }
    ];

    /**
     * connect-src 白名单（与 1.12/data/csp-allowlist.json 的 domains 逐项一致，
     * 由 scripts/check-csp-allowlist.mjs 双向比对；改这里必须同步改那份 JSON 和 index.html）。
     */
    var ALLOWED_ORIGINS = [
        'https://api.github.com',
        'https://raw.githubusercontent.com',
        'https://cdn.jsdelivr.net',
        'https://gitee.com',
        'https://raw.giteeusercontent.com',
        'https://open.bigmodel.cn',
        'https://api.deepseek.com',
        'https://dashscope.aliyuncs.com',
        'https://api.moonshot.cn',
        'https://api.openai.com'
    ];

    /** 其中可用于 AI 请求的厂商域（其余是更新源，不该被 AI 通道用到）。 */
    var AI_ORIGINS = [
        'https://open.bigmodel.cn',
        'https://api.deepseek.com',
        'https://dashscope.aliyuncs.com',
        'https://api.moonshot.cn',
        'https://api.openai.com'
    ];

    var DEFAULT_PROVIDER_ID = 'deepseek';

    /** 深拷贝单个厂商对象，防止外部修改内部注册表。 */
    function cloneProvider(p) {
        if (!p) return null;
        var caps = p.capabilities ? {
            vision: !!p.capabilities.vision,
            streaming: !!p.capabilities.streaming
        } : { vision: false, streaming: false };
        var useFor = {};
        if (p.useFor && typeof p.useFor === 'object') {
            var keys = Object.keys(p.useFor);
            for (var i = 0; i < keys.length; i++) {
                useFor[keys[i]] = p.useFor[keys[i]];
            }
        }
        return {
            id: p.id,
            name: p.name,
            baseUrl: p.baseUrl,
            model: p.model,
            visionModel: p.visionModel || null,
            capabilities: caps,
            priceTier: p.priceTier || '中',
            useFor: useFor,
            description: p.description || '',
            fallbackTo: p.fallbackTo || 'local-ocr',
            keyHelpUrl: p.keyHelpUrl
        };
    }

    /** 取 URL 的 origin（协议 + 主机 + 端口）。非法 URL 返回空串。 */
    function normalizeOrigin(baseUrl) {
        try {
            var u = new URL(String(baseUrl == null ? '' : baseUrl).trim());
            if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
            return u.origin;
        } catch (e) {
            return '';
        }
    }

    /**
     * 白名单校验：只有命中 CSP connect-src 白名单的域才允许发起请求。
     * @param {string} baseUrl 厂商 baseUrl
     * @returns {{ok: boolean, origin: string, reason: string}}
     */
    function assertProviderAllowed(baseUrl) {
        var origin = normalizeOrigin(baseUrl);
        if (!origin) {
            return { ok: false, origin: '', reason: '不是合法的 http(s) 地址' };
        }
        if (AI_ORIGINS.indexOf(origin) === -1) {
            return {
                ok: false,
                origin: origin,
                reason: '域名 ' + origin + ' 不在 CSP 白名单内（connect-src 不会放行该请求）'
            };
        }
        return { ok: true, origin: origin, reason: '' };
    }

    /** 厂商预设列表（副本，避免外部改到内部状态）。 */
    function listProviders() {
        var out = [];
        for (var i = 0; i < PROVIDERS.length; i++) {
            out.push(cloneProvider(PROVIDERS[i]));
        }
        return out;
    }

    /** 按 id 取厂商预设。 */
    function getProvider(id) {
        var key = String(id == null ? '' : id).trim();
        for (var i = 0; i < PROVIDERS.length; i++) {
            if (PROVIDERS[i].id === key) {
                return cloneProvider(PROVIDERS[i]);
            }
        }
        return null;
    }

    /** 判断某厂商是否支持图片视觉输入。 */
    function supportsVision(providerOrId) {
        var p = typeof providerOrId === 'string' ? getProvider(providerOrId) : providerOrId;
        return !!(p && p.capabilities && p.capabilities.vision && p.visionModel);
    }

    /** 只列支持视觉输入的厂商（图片拆题入口用）。 */
    function listVisionProviders() {
        var out = [];
        for (var i = 0; i < PROVIDERS.length; i++) {
            if (supportsVision(PROVIDERS[i])) out.push(cloneProvider(PROVIDERS[i]));
        }
        return out;
    }

    /**
     * 获取某厂商视觉请求的显式 fallback 链（不自动静默切换，供 UI 提示用户选择）。
     * @param {string|object} providerOrId
     * @returns {string[]}
     */
    function getFallbackChain(providerOrId) {
        var p = typeof providerOrId === 'string' ? getProvider(providerOrId) : providerOrId;
        if (!p || !p.fallbackTo) return ['local-ocr'];
        return [p.fallbackTo];
    }

    function getDefaultProviderId() {
        return DEFAULT_PROVIDER_ID;
    }

    /** 拼 OpenAI 兼容的 chat/completions 地址。 */
    function buildEndpoint(baseUrl) {
        return String(baseUrl == null ? '' : baseUrl).replace(/\/+$/, '') + '/chat/completions';
    }

    window.HSPCBAIProviders = {
        version: '2.0',
        PROVIDERS: PROVIDERS,
        FALLBACK_TARGETS: FALLBACK_TARGETS,
        ALLOWED_ORIGINS: ALLOWED_ORIGINS,
        AI_ORIGINS: AI_ORIGINS,
        DEFAULT_PROVIDER_ID: DEFAULT_PROVIDER_ID,
        listProviders: listProviders,
        listVisionProviders: listVisionProviders,
        supportsVision: supportsVision,
        getFallbackChain: getFallbackChain,
        getProvider: getProvider,
        getDefaultProviderId: getDefaultProviderId,
        assertProviderAllowed: assertProviderAllowed,
        normalizeOrigin: normalizeOrigin,
        buildEndpoint: buildEndpoint
    };
})();
