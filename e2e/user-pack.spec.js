// e2e/user-pack.spec.js — 「我的题包」端到端（v1.12 S3）
//
// 覆盖：手建一题 → 预览页（必经）→ 全部收录 → 练习作答 → 导出贡献包；
//       文本导入 → 预览 → 收录 → 作答上报（source='user-pack'）且不污染官方掌握度。
//
// 说明：本轮 index.html 尚未接线（父会话统一接线），因此用例自己注入脚本与
// 容器；注入是幂等的 —— 父会话接好线后，本用例仍然通过（不会重复注入）。
import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** 注入脚本 + 容器，等待内核就绪并渲染。 */
async function bootstrap(page) {
    await page.goto('/');
    const has = await page.evaluate(() => typeof window.HSPCBUserPack === 'object');
    if (!has) {
        await page.addScriptTag({ url: '/js/user-pack-storage.js' });
        await page.addScriptTag({ url: '/js/user-pack.js' });
    }
    await page.evaluate(() => {
        if (!document.getElementById('user-pack-app')) {
            const sec = document.createElement('section');
            sec.id = 'user-pack-section';
            sec.className = 'section';
            const head = document.createElement('div');
            head.className = 'tool-header';
            const title = document.createElement('h2');
            title.textContent = '我的题包';
            head.appendChild(title);
            sec.appendChild(head);
            const app = document.createElement('div');
            app.id = 'user-pack-app';
            sec.appendChild(app);
            document.body.appendChild(sec);
        }
        // 模拟 showSection：单页应用的 section 需要 active 类才可见
        if (typeof window.showSection === 'function') {
            window.showSection('user-pack-section');
        } else {
            document.querySelectorAll('.section').forEach((s) => s.classList.remove('active'));
            const target = document.getElementById('user-pack-section');
            if (target) target.classList.add('active');
        }
    });
    await page.waitForFunction(() => window.HSPCBUserPack && window.HSPCBUserPack.ready === true);
    await page.evaluate(() => window.HSPCBUserPack.renderUserPack());
    await expect(page.locator('#user-pack-app .up-shell')).toBeVisible();
}

async function packCount(page) {
    return page.evaluate(() => window.HSPCBPackStore.count());
}

test('手建一题 → 预览 → 收录 → 练习 → 导出贡献包', async ({ page }) => {
    await bootstrap(page);
    await page.evaluate(() => window.HSPCBPackStore.clear());
    expect(await packCount(page)).toBe(0);

    // ── 手建 ──
    await page.selectOption('#up-qtype', 'single_choice');
    await page.fill('#up-kp', '牛顿第二定律');
    await page.fill('#up-question', '下列关于牛顿第二定律的说法正确的是？');
    await page.fill('#up-options', '加速度与合力成正比\n加速度与合力成反比');
    await page.fill('#up-answer', 'A');
    await page.fill('#up-analysis', '由 F=ma 可知加速度与合力成正比、与质量成反比。');
    await page.click('#up-form button[type="submit"]');

    // ── 预览页（必经）：不点「全部收录」不入库 ──
    await expect(page.locator('#user-pack-app .up-preview-item')).toHaveCount(1);
    await expect(page.locator('#user-pack-app .up-preview-item')).toContainText('牛顿第二定律的说法');
    expect(await packCount(page)).toBe(0);

    // ── 收录 ──
    await page.click('[data-act="up-commit"]');
    await expect(page.locator('#user-pack-app .up-list-item')).toHaveCount(1);
    expect(await packCount(page)).toBe(1);

    // ── 练习 ──
    await page.click('[data-act="up-practice-one"]');
    await expect(page.locator('#user-pack-app .up-practice-stem')).toContainText('牛顿第二定律');
    await page.locator('input[name="up-answer"][value="A"]').check();
    await page.click('[data-act="up-submit"]');
    await expect(page.locator('#user-pack-app .up-feedback')).toContainText('回答正确');
    await expect(page.locator('#user-pack-app .up-feedback')).toContainText('不计入官方掌握度统计');

    // ── 导出贡献包 ──
    await page.click('[data-act="up-practice-back"]');
    const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.click('[data-act="up-export"]')
    ]);
    const out = join(ROOT, 'test-results', 'user-pack-contrib.json');
    mkdirSync(dirname(out), { recursive: true });
    await download.saveAs(out);

    // 导出产物必须能通过仓库真实的投稿校验器（= npm run check:contrib）
    const report = execFileSync(
        process.execPath,
        [join(ROOT, 'scripts', 'validate-contrib.mjs'), out],
        { encoding: 'utf8', cwd: ROOT }
    );
    expect(report).toContain('passed');
});

test('文本导入 → 预览 → 收录 → 作答上报 user-pack 且不污染官方掌握度', async ({ page }) => {
    await bootstrap(page);
    await page.evaluate(() => window.HSPCBPackStore.clear());

    // 捕获总线事件
    await page.evaluate(() => {
        window.__upEvents = [];
        if (window.HSPCBBus) window.HSPCBBus.on('exam:answered', (p) => window.__upEvents.push(p));
    });
    // 掌握度内核就绪后再作答（否则事件只是排队，断言会失真）
    await page.waitForFunction(() =>
        window.HSPCBMastery && window.HSPCBMastery.summary && window.HSPCBMastery.summary().ready === true
    );
    const masteryBefore = await page.evaluate(() => localStorage.getItem('hspcb.st.mastery.records'));

    // ── 导入 ──
    await page.click('[data-act="up-tab"][data-tab="import"]');
    // 每行一题：题干|选项…|答案（答案必须落在选项域 A/B 内，否则预览页会标红并拦下收录）
    await page.fill('#up-import-text',
        '导入的第一道题|选项甲|选项乙|B\n导入的第二道题|选项丙|选项丁|A');
    await page.click('[data-act="up-parse-import"]');

    // ── 预览页（必经）──
    await expect(page.locator('#user-pack-app .up-preview-item')).toHaveCount(2);
    expect(await packCount(page)).toBe(0);

    // ── 收录 ──
    await page.click('[data-act="up-commit"]');
    await expect(page.locator('#user-pack-app .up-list-item')).toHaveCount(2);
    expect(await packCount(page)).toBe(2);

    // ── 作答（故意选错，验证错误反馈 + 事件载荷）──
    // 按题干定位题目，避免依赖 IndexedDB 的枚举顺序
    const row = page.locator('#user-pack-app .up-list-item', { hasText: '导入的第一道题' });
    await row.locator('[data-act="up-practice-one"]').click();
    await page.locator('input[name="up-answer"][value="A"]').check();
    await page.click('[data-act="up-submit"]');
    await expect(page.locator('#user-pack-app .up-feedback')).toContainText('回答错误');

    const events = await page.evaluate(() => window.__upEvents || []);
    expect(events.length).toBeGreaterThan(0);
    const ev = events[events.length - 1];
    expect(ev.source).toBe('user-pack');
    expect(ev.userPack).toBe(true);
    expect(ev.subject).toBe('physics');

    // 官方掌握度记录不得被 user-pack 作答污染：
    // 记录集（学科::知识点 的 attempts/correct）不能多出任何条目或作答次数。
    // 注意 mastery-tracker 的 handle() 会无条件 commit()，因此 hspcb.st.mastery.records
    // 这个键本身可能被创建（值为 {}），断言落在「记录条目与作答次数」上。
    const masteryAfter = await page.evaluate(() => localStorage.getItem('hspcb.st.mastery.records'));
    const recBefore = JSON.parse(masteryBefore || '{}');
    const recAfter = JSON.parse(masteryAfter || '{}');
    const attempts = (obj) => Object.values(obj).reduce((n, r) => n + (r && r.attempts ? r.attempts : 0), 0);
    expect(Object.keys(recAfter)).toEqual(Object.keys(recBefore));
    expect(attempts(recAfter)).toBe(attempts(recBefore));
});
