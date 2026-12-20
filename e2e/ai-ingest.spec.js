// e2e/ai-ingest.spec.js — AI 拆题通道回归（v1.12 S5）
//
// 覆盖四条硬线（与 scripts/check-ai-ingest.mjs 一一对应）：
//   1. 默认关闭时 analyze() 不发起任何网络请求；
//   2. 开启但未配置 Key / 未勾同意时给出明确中文提示，且不发请求；
//   3. 厂商返回非法 JSON → 严格校验拒绝，不广播 ai:questions；
//   4. 厂商返回合法 JSON → 广播 ai:questions，且**不写**掌握度 / 错题本 / exam:answered。
//
// 脚本装载说明：ai-providers.js 与 ai-ingest.js 由父会话在 index.html 里接线；
// 本用例用 addScriptTag 装载同一份文件，因此不依赖接线顺序也能跑。
//
// 厂商响应为什么用「页内 fetch 桩」而不是 page.route：
//   真实调用带 Authorization 头，浏览器会先发 CORS 预检（OPTIONS）。
//   Playwright 的网络拦截在 Chromium/Firefox 能连带处理预检，WebKit 不会——
//   预检直接打到真服务器（拿到 401），用例就变成了「测真网」。
//   页内替换 window.fetch 只拦厂商域，其余请求（含 knowledge.json）照常走真网络，
//   三内核行为一致，且用例零外部依赖。
import { test, expect } from '@playwright/test';

const SOURCE_TEXT = '牛顿第二定律指出，物体所受的合外力等于质量与加速度的乘积，合外力方向与加速度方向相同。'
    + '在使用该定律时必须先明确研究对象，再画受力分析，最后列式求解。';

const PROVIDER_MATCH = /api\.deepseek\.com/;

async function bootAi(page) {
    await page.goto('/');
    await page.addScriptTag({ url: '/js/ai-providers.js' });
    await page.addScriptTag({ url: '/js/ai-ingest.js' });
    await page.waitForFunction(() => !!(window.HSPCBAIIngest && window.HSPCBAIProviders));
}

/**
 * 用页内 fetch 桩替换厂商域的响应；其余 URL 走真实网络。
 * @param {import('@playwright/test').Page} page
 * @param {string} body 厂商返回的原始响应体
 */
async function stubProvider(page, body) {
    await page.evaluate((payload) => {
        window.__aiCalls = [];
        const realFetch = window.fetch.bind(window);
        window.fetch = function (input, init) {
            const url = typeof input === 'string' ? input : ((input && input.url) || '');
            if (/api\.deepseek\.com/.test(url)) {
                window.__aiCalls.push({ url: url, method: (init && init.method) || 'GET' });
                return Promise.resolve(new Response(payload, {
                    status: 200,
                    headers: { 'Content-Type': 'application/json' }
                }));
            }
            return realFetch(input, init);
        };
    }, body);
}

/** 读取已发生的厂商调用次数。 */
function providerCallCount(page) {
    return page.evaluate(() => (window.__aiCalls || []).length);
}

/** 监听 ai:questions / exam:answered，并准备存储快照读取器。 */
async function installProbes(page) {
    await page.evaluate(() => {
        window.__aiEvents = [];
        window.__examAnswered = 0;
        window.HSPCBBus.on('ai:questions', (payload) => {
            window.__aiEvents.push(payload);
        });
        window.HSPCBBus.on('exam:answered', () => {
            window.__examAnswered += 1;
        });
    });
}

async function readStorage(page) {
    return page.evaluate(() => ({
        masteryRecords: window.HSPCBStore ? window.HSPCBStore.get('mastery.records') : null,
        masteryHistory: window.HSPCBStore ? window.HSPCBStore.get('mastery.history') : null,
        errorNotebook: window.HSPCBStore ? window.HSPCBStore.get('hspcb_error_notebook') : null,
        wrongMirror: window.HSPCBProgress ? window.HSPCBProgress.get('wrongQuestions', []) : [],
        examHistory: window.HSPCBProgress ? window.HSPCBProgress.get('examHistory', []) : []
    }));
}

test('默认关闭：analyze() 不发起任何网络请求，也不产出题目', async ({ page }) => {
    await bootAi(page);
    await stubProvider(page, JSON.stringify({ choices: [{ message: { content: '{"questions":[]}' } }] }));
    await installProbes(page);

    const res = await page.evaluate((text) => window.HSPCBAIIngest.analyze(text), SOURCE_TEXT);
    expect(res.ok).toBe(false);
    expect(res.error).toContain('未启用');
    expect(await providerCallCount(page)).toBe(0);
    expect(await page.evaluate(() => window.__aiEvents.length)).toBe(0);
});

test('开启但未配置 Key / 未同意：给出明确提示且不发请求', async ({ page }) => {
    await bootAi(page);
    await stubProvider(page, '{}');
    await installProbes(page);

    // 只开开关、不勾同意
    await page.evaluate(() => window.HSPCBAIIngest.setEnabled(true));
    const noConsent = await page.evaluate((text) => window.HSPCBAIIngest.analyze(text), SOURCE_TEXT);
    expect(noConsent.ok).toBe(false);
    expect(noConsent.error).toContain('同意');

    // 勾同意但没配 Key
    await page.evaluate(() => window.HSPCBAIIngest.setConsent(true));
    const noKey = await page.evaluate((text) => window.HSPCBAIIngest.analyze(text), SOURCE_TEXT);
    expect(noKey.ok).toBe(false);
    expect(noKey.error).toContain('API Key');

    expect(await providerCallCount(page)).toBe(0);
    expect(await page.evaluate(() => window.__aiEvents.length)).toBe(0);
});

test('厂商返回非法 JSON：严格校验拒绝，不广播 ai:questions，不写任何数据', async ({ page }) => {
    await bootAi(page);
    await stubProvider(page, JSON.stringify({
        choices: [{ message: { content: '这不是 JSON，只是一段说明文字' } }]
    }));
    await installProbes(page);

    await page.evaluate(async () => {
        window.HSPCBAIIngest.setEnabled(true);
        window.HSPCBAIIngest.setConsent(true);
        await window.HSPCBAIIngest.configureProvider('deepseek', 'sk-test-key-0123456789');
    });

    const res = await page.evaluate((text) => window.HSPCBAIIngest.analyze(text), SOURCE_TEXT);
    expect(res.ok).toBe(false);
    expect(res.error).toContain('JSON');
    expect(res.error).toContain('未写入任何数据');
    expect(await page.evaluate(() => window.__aiEvents.length)).toBe(0);

    const store = await readStorage(page);
    expect(store.masteryRecords).toBeFalsy();
    expect(store.errorNotebook).toBeFalsy();
    expect(store.wrongMirror.length).toBe(0);
});

test('厂商返回合法 JSON：广播 ai:questions，且不写掌握度/错题本、不触发 exam:answered', async ({ page }) => {
    const payload = {
        questions: [
            {
                qType: 'single_choice',
                kp: '牛顿运动定律',
                question: '下列关于牛顿第二定律的说法正确的是？',
                options: ['合外力与加速度成正比', '合外力与加速度成反比', '加速度与质量成正比', '合外力与质量无关'],
                answer: 'A',
                analysis: '由 F = ma 知，质量一定时合外力与加速度成正比。',
                difficulty: 'medium'
            }
        ]
    };

    await bootAi(page);
    await stubProvider(page, JSON.stringify({
        choices: [{ message: { content: JSON.stringify(payload) } }]
    }));
    await installProbes(page);

    await page.evaluate(async () => {
        window.HSPCBAIIngest.setEnabled(true);
        window.HSPCBAIIngest.setConsent(true);
        await window.HSPCBAIIngest.configureProvider('deepseek', 'sk-test-key-0123456789');
    });

    const res = await page.evaluate((text) => window.HSPCBAIIngest.analyze(text), SOURCE_TEXT);
    expect(res.ok).toBe(true);
    expect(res.questions.length).toBe(1);
    expect(res.questions[0].qType).toBe('single_choice');
    expect(res.questions[0].kp).toBe('牛顿运动定律');

    const events = await page.evaluate(() => window.__aiEvents);
    expect(events.length).toBe(1);
    expect(Array.isArray(events[0].questions)).toBe(true);
    expect(events[0].questions.length).toBe(1);

    // AI 判定不写掌握度 / 错题本，也不触发作答事件
    expect(await page.evaluate(() => window.__examAnswered)).toBe(0);
    const store = await readStorage(page);
    expect(store.masteryRecords).toBeFalsy();
    expect(store.masteryHistory).toBeFalsy();
    expect(store.errorNotebook).toBeFalsy();
    expect(store.wrongMirror.length).toBe(0);
    expect(store.examHistory.length).toBe(0);
});

test('设置面板：默认关闭、厂商五项齐全、能渲染出 Key 输入与开关', async ({ page }) => {
    await bootAi(page);
    const panel = await page.evaluate(() => {
        const host = document.createElement('div');
        host.id = 'ai-ingest-app';
        document.body.appendChild(host);
        window.HSPCBAIIngest.renderSettings(host);
        return {
            enabled: !!host.querySelector('#ai-enabled'),
            enabledChecked: host.querySelector('#ai-enabled').checked,
            consentChecked: host.querySelector('#ai-consent').checked,
            providerCount: host.querySelectorAll('#ai-provider option').length,
            hasKeyInput: !!host.querySelector('#ai-key'),
            hasHelpLink: !!host.querySelector('#ai-key-help'),
            helpHref: host.querySelector('#ai-key-help').getAttribute('href'),
            hasTextarea: !!host.querySelector('#ai-source')
        };
    });
    expect(panel.enabled).toBe(true);
    expect(panel.enabledChecked).toBe(false);
    expect(panel.consentChecked).toBe(false);
    expect(panel.providerCount).toBe(5);
    expect(panel.hasKeyInput).toBe(true);
    expect(panel.hasHelpLink).toBe(true);
    expect(panel.helpHref).toMatch(/^https:\/\//);
    expect(panel.hasTextarea).toBe(true);
});
