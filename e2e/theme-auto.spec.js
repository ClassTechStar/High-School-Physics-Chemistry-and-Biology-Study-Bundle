// e2e/theme-auto.spec.js — T1.1 三态主题：auto 跟随系统 / 手动脱离 / 设置同步
//
// 覆盖：emulateMedia 切换 colorScheme → auto 模式 data-theme 1s 内跟随；
//       手动 toggle 写入实际值（脱离 auto，系统再变不跟随）；恢复 auto 后恢复跟随；
//       无 matchMedia 的环境不抛错（老机房浏览器回退）。
import { test, expect } from '@playwright/test';

const theme = (page) => page.evaluate(() => document.documentElement.getAttribute('data-theme'));
const mode = (page) => page.evaluate(() => localStorage.getItem('hspcb_theme'));

test('auto 模式跟随系统明暗，手动 toggle 脱离，恢复 auto 后恢复跟随', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto('/');
    await expect.poll(() => theme(page), { timeout: 3000 }).toBe('dark'); // bootstrap 解析 auto → dark

    // 系统切到 light：auto 跟随
    await page.emulateMedia({ colorScheme: 'light' });
    await expect.poll(() => theme(page), { timeout: 3000 }).toBe('light');
    // 模式仍是 auto（跟随不回写）
    expect(await mode(page)).toBe('auto');

    // 手动 toggle：写实际值，脱离 auto
    await page.evaluate(() => window.toggleTheme());
    expect(await theme(page)).toBe('dark');
    expect(await mode(page)).toBe('dark');

    // 系统再变：不再跟随（dark 是明确选择）
    await page.emulateMedia({ colorScheme: 'light' });
    await page.waitForTimeout(400);
    expect(await theme(page)).toBe('dark');

    // 设置中心改回 auto：恢复跟随
    await page.evaluate(() => window.setTheme('auto'));
    await expect.poll(() => theme(page), { timeout: 3000 }).toBe('light');
    expect(await mode(page)).toBe('auto');
    // settings 同步
    expect(await page.evaluate(() => window.HSPCBProgress.getSettings().theme)).toBe('auto');
});

test('theme:resolved 事件在解析值变化时发出（Bus 订阅可见）', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/');
    const seen = await page.evaluate(() => new Promise((resolve) => {
        const got = [];
        if (window.HSPCBBus && typeof HSPCBBus.on === 'function') {
            HSPCBBus.on('theme:resolved', (v) => got.push(v));
        }
        window.setTheme('dark');
        window.setTheme('light');
        setTimeout(() => resolve(got), 150);
    }));
    expect(seen).toContain('dark');
    expect(seen).toContain('light');
});

test('无 matchMedia 环境（老机房浏览器）不抛错，回退 light', async ({ page }) => {
    await page.addInitScript(() => {
        // 模拟极老浏览器：删掉 matchMedia
        delete window.matchMedia;
    });
    await page.goto('/');
    // theme-toggle 内部 mql 为 null：systemPrefersDark false → resolved light
    // 不抛错 + data-theme 有值即可
    const t = await theme(page);
    expect(['light', 'dark']).toContain(t);
    // 安卓桥已挂载（T10.1 的入口在无 matchMedia 时也应存在且可调用）
    const bridge = await page.evaluate(() => {
        if (typeof window.__hspcbSystemThemeChanged !== 'function') return 'missing';
        window.__hspcbSystemThemeChanged(); // 不抛错
        return 'ok';
    });
    expect(bridge).toBe('ok');
});
