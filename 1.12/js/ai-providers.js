// ai-providers.js — AI 厂商预设与 CSP 白名单校验（v1.12 S5）
//
// 需求依据（优化方案 §1 第 8 条 / §10）：
//   · 厂商预设：智谱 GLM / DeepSeek / Qwen / Moonshot / 自定义（OpenAI 兼容），
//     每项带 keyHelpUrl（首次配置不迷路）；
//   · 全部走 OpenAI 兼容的 /chat/completions 协议；
//   · 请求地址必须命中 1.12/data/csp-allowlist.json 的白名单，否则拒绝发起请求
//     （与 index.html 的 connect-src 同一份清单，由 scripts/check-csp-allowlist.mjs 保证同步）。
//
// 本文件是 classic script（同步可用），不依赖 DOM：单元测试用 node:vm 装载同一份源码。
// 幂等：重复注入不会覆盖已有实例（e2e 与 index.html 双路装载时保持同一对象）。

(function () {
    'use strict';

    if (window.HSPCBAIProviders) return;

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
            keyHelpUrl: 'https://open.bigmodel.cn'
        },
        {
            id: 'deepseek',
            name: 'DeepSeek',
            baseUrl: 'https://api.deepseek.com/v1',
            model: 'deepseek-chat',
            keyHelpUrl: 'https://platform.deepseek.com'
        },
        {
            id: 'qwen',
            name: '通义千问 Qwen',
            baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
            model: 'qwen-plus',
            keyHelpUrl: 'https://bailian.console.aliyun.com'
        },
        {
            id: 'moonshot',
            name: 'Moonshot',
            baseUrl: 'https://api.moonshot.cn/v1',
            model: 'moonshot-v1-8k',
            keyHelpUrl: 'https://platform.moonshot.cn'
        },
        {
            id: 'custom',
            name: '自定义（OpenAI 兼容）',
            baseUrl: 'https://api.openai.com/v1',
            model: 'gpt-4o-mini',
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
            out.push({
                id: PROVIDERS[i].id,
                name: PROVIDERS[i].name,
                baseUrl: PROVIDERS[i].baseUrl,
                model: PROVIDERS[i].model,
                keyHelpUrl: PROVIDERS[i].keyHelpUrl
            });
        }
        return out;
    }

    /** 按 id 取厂商预设。 */
    function getProvider(id) {
        var key = String(id == null ? '' : id).trim();
        for (var i = 0; i < PROVIDERS.length; i++) {
            if (PROVIDERS[i].id === key) {
                return {
                    id: PROVIDERS[i].id,
                    name: PROVIDERS[i].name,
                    baseUrl: PROVIDERS[i].baseUrl,
                    model: PROVIDERS[i].model,
                    keyHelpUrl: PROVIDERS[i].keyHelpUrl
                };
            }
        }
        return null;
    }

    function getDefaultProviderId() {
        return DEFAULT_PROVIDER_ID;
    }

    /** 拼 OpenAI 兼容的 chat/completions 地址。 */
    function buildEndpoint(baseUrl) {
        return String(baseUrl == null ? '' : baseUrl).replace(/\/+$/, '') + '/chat/completions';
    }

    window.HSPCBAIProviders = {
        version: '1.0',
        PROVIDERS: PROVIDERS,
        ALLOWED_ORIGINS: ALLOWED_ORIGINS,
        AI_ORIGINS: AI_ORIGINS,
        DEFAULT_PROVIDER_ID: DEFAULT_PROVIDER_ID,
        listProviders: listProviders,
        getProvider: getProvider,
        getDefaultProviderId: getDefaultProviderId,
        assertProviderAllowed: assertProviderAllowed,
        normalizeOrigin: normalizeOrigin,
        buildEndpoint: buildEndpoint
    };
})();
