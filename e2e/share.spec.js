// e2e/share.spec.js — 分享（出 / 入）链路回归（v1.12 S4）
//
// 覆盖三条链路：
//   1. 冷启动：带 ?share_text= 打开页面 → 广播 share:received
//   2. 分享出：浏览器没有 navigator.share → 降级复制到剪贴板且不抛错
//   3. manifest.json 的 share_target 结构合法（且参数名都在运行时归一化表里）
//
// 说明：js/share-service.js 由父会话接入 index.html。接入前本文件自行注入脚本，
// 保证「分享入 / 分享出」用例在任何接线状态下都能跑；接入后自动走页面自带的那份。
import { test, expect } from '@playwright/test';

const SHARE_TEXT = '1. 下列说法正确的是（ ）\nA. F=ma\nB. F=mv\n';

/** 探针：尽早挂上 HSPCBBus 订阅，捕捉 share:received（脚本执行顺序不受页面加载顺序影响）。 */
async function installProbe(page) {
    await page.addInitScript(() => {
        window.__shareEvents = [];
        var install = function () {
            if (window.HSPCBBus && typeof window.HSPCBBus.on === 'function') {
                window.HSPCBBus.on('share:received', function (payload) {
                    window.__shareEvents.push(payload);
                });
                return true;
            }
            return false;
        };
        if (!install()) {
            var timer = setInterval(function () { if (install()) clearInterval(timer); }, 10);
        }
    });
}

/** 页面没接线时自行注入 share-service.js（接了就不重复注入）。 */
async function ensureShareService(page) {
    const wired = await page.evaluate(
        () => !!(window.HSPCBShare && typeof window.HSPCBShare.shareOut === 'function')
    );
    if (wired) return 'page';
    await page.addScriptTag({ url: '/js/share-service.js' });
    await page.waitForFunction(
        () => !!(window.HSPCBShare && window.HSPCBShare.ready),
        null,
        { timeout: 15000 }
    );
    return 'injected';
}

test('冷启动：带 ?share_text= 打开页面触发 share:received', async ({ page }) => {
    await installProbe(page);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto('/index.html?share_text=' + encodeURIComponent(SHARE_TEXT));
    await ensureShareService(page);

    await expect
        .poll(() => page.evaluate(() => (window.__shareEvents || []).length), { timeout: 15000 })
        .toBeGreaterThan(0);

    const payload = await page.evaluate(() => window.__shareEvents[0]);
    expect(payload.text).toContain('下列说法正确的是');
    expect(payload.text).toContain('F=ma');
    expect(payload.title).toBe('');
    expect(payload.url).toBe('');
    expect(payload.kind).toBe('text');
    // share_text 属别名参数（非 manifest 标准名）→ 走「URL 带参」路径
    expect(payload.source).toBe('url-query');
    expect(errors, '分享入不应抛出未捕获异常').toEqual([]);
});

test('分享出：无 navigator.share 时降级复制到剪贴板且不抛错', async ({ page }) => {
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
        window.__copied = [];
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: {
                writeText: function (t) {
                    window.__copied.push(t);
                    return Promise.resolve();
                }
            }
        });
    });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto('/index.html');
    await ensureShareService(page);

    const res = await page.evaluate(() => window.HSPCBShare.shareOut({
        title: '物理随堂练',
        text: 'F=ma',
        url: 'https://example.com/p/1'
    }));

    expect(res.ok).toBe(true);
    expect(res.method).toBe('copy');
    expect(res.message).toBe('链接已复制');

    const copied = await page.evaluate(() => window.__copied);
    expect(copied.length).toBe(1);
    expect(copied[0]).toContain('https://example.com/p/1');
    expect(copied[0]).toContain('F=ma');
    expect(copied[0]).toContain('物理随堂练');
    expect(errors, '分享出降级不应抛出未捕获异常').toEqual([]);
});

test('分享出：无 Clipboard API 时降级到 execCommand', async ({ page }) => {
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
        Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
        window.__execCopied = [];
        Document.prototype.execCommand = function (cmd) {
            if (cmd === 'copy') {
                var tas = document.querySelectorAll('textarea');
                var last = tas.length ? tas[tas.length - 1] : null;
                window.__execCopied.push(last ? last.value : '');
                return true;
            }
            return false;
        };
    });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto('/index.html');
    await ensureShareService(page);

    const res = await page.evaluate(() => window.HSPCBShare.shareOut({
        title: '化学方程式',
        text: '2H2 + O2 = 2H2O',
        url: 'https://example.com/p/2'
    }));

    expect(res.ok).toBe(true);
    expect(res.method).toBe('copy');
    const copied = await page.evaluate(() => window.__execCopied);
    expect(copied.length).toBe(1);
    expect(copied[0]).toContain('https://example.com/p/2');
    expect(copied[0]).toContain('2H2 + O2 = 2H2O');
    expect(errors, 'execCommand 降级不应抛出未捕获异常').toEqual([]);
});

test('接线态：脚本已进 index.html 时，冷启动分享同样广播 share:received', async ({ page }) => {
    // 用路由拦截模拟父会话的接线：
    //   index.html 末尾加 <script src="js/share-service.js">，其后跟一个订阅方脚本
    //   （模拟「我的题包」模块订阅 share:received）。
    // 注意：index.html 的 CSP 是 script-src 'self'，内联脚本会被拦掉，
    // 所以订阅方也用「同源外链脚本」模拟 —— 这才是能真正跑起来的形态。
    await page.route('**/__share-probe.js', (route) => route.fulfill({
        status: 200,
        contentType: 'text/javascript; charset=utf-8',
        body: 'window.__wiredEvents=[];window.HSPCBBus.on("share:received",' +
            'function(p){window.__wiredEvents.push(p)});'
    }));
    await page.route('**/index.html*', async (route) => {
        const res = await route.fetch();
        let body = await res.text();
        body = body.replace('</body>',
            '<script src="/js/share-service.js"></script>' +
            '<script src="/__share-probe.js"></script>' +
            '</body>');
        // 必须去掉原响应的 content-length：body 变长后旧长度会把注入的脚本截掉
        const headers = { ...res.headers() };
        delete headers['content-length'];
        headers['content-type'] = 'text/html; charset=utf-8';
        await route.fulfill({ response: res, body, headers });
    });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto('/index.html?share_text=' + encodeURIComponent(SHARE_TEXT));

    // 先确认注入生效（否则后面的断言只会报「没收到事件」，看不出真因）
    expect(
        await page.evaluate(() => !!document.querySelector('script[src*="share-service.js"]')),
        '拦截注入的 share-service.js 脚本标签应出现在页面里'
    ).toBe(true);
    expect(
        await page.evaluate(() => typeof window.HSPCBShare),
        '页面应已加载 share-service.js'
    ).toBe('object');

    await expect
        .poll(() => page.evaluate(() => (window.__wiredEvents || []).length), { timeout: 15000 })
        .toBeGreaterThan(0);

    const payload = await page.evaluate(() => window.__wiredEvents[0]);
    expect(payload.text).toContain('下列说法正确的是');
    expect(payload.kind).toBe('text');
    expect(payload.source).toBe('url-query');
    expect(errors, '接线态冷启动不应抛出未捕获异常').toEqual([]);
});

test('manifest.json 的 share_target 结构合法且参数名在归一化表内', async ({ page, request }) => {
    const res = await request.get('/manifest.json');
    expect(res.ok()).toBeTruthy();
    const m = await res.json();

    expect(m.share_target, 'manifest 缺 share_target').toBeTruthy();
    expect(String(m.share_target.method).toUpperCase()).toBe('GET');
    expect(typeof m.share_target.action).toBe('string');
    expect(m.share_target.action.length).toBeGreaterThan(0);
    // 站内相对路径：不能把分享内容带出本域
    expect(m.share_target.action).not.toMatch(/^[a-z][a-z0-9+.-]*:/i);
    expect(m.share_target.params).toBeTruthy();
    expect(Object.keys(m.share_target.params).sort()).toEqual(['text', 'title', 'url']);

    await page.goto('/index.html');
    await ensureShareService(page);
    const known = await page.evaluate(() => window.HSPCBShare.aliasNames());
    for (const name of Object.values(m.share_target.params)) {
        expect(known, 'share_target 参数名 ' + name + ' 必须被运行时识别').toContain(name);
    }
});
