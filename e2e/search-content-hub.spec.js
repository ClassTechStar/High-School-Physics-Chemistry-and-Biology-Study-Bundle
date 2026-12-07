// v1.11.1 P1-3：全局搜索接入学习内容中心（讲义 / 模型卡 / 专题库）。
import { test, expect } from '@playwright/test';
import { expandAllTools } from './helpers.js';

test('搜索「氧化还原」命中内容中心讲义并可深链打开', async ({ page }) => {
  await page.goto('/');
  await expandAllTools(page);
  await page.locator('#home-section .tool-card[data-tool="global-search"]').click();

  const input = page.locator('#gs-search-input').last();
  await expect(input).toBeVisible();
  await input.fill('氧化还原');

  // 内容中心索引是惰性拉取：等「讲义」分组出现（最多 25s）
  await expect(page.locator('.gs-result-group', { hasText: '讲义' }).first()).toBeVisible({ timeout: 25000 });
  const hubItems = page.locator('.gs-result-item[data-action="hub"]');
  expect(await hubItems.count()).toBeGreaterThan(0);

  // 点击第一条内容中心结果 → 打开学习内容中心并渲染讲义
  await hubItems.first().click();
  await expect(page.locator('#content-hub-app')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('#content-hub-app .hub-lecture h3').first()).not.toBeEmpty();
  // v1.11.2：地址栏同步 #content-hub/<subject>/<topicId>，可分享/刷新恢复
  await expect(page).toHaveURL(/#content-hub\/[a-z]+\/[^/]+$/);
  const hash = new URL(page.url()).hash;
  await page.reload();
  await page.evaluate(() => navigateToolPage('content-hub'));
  await expect(page.locator('#content-hub-app .hub-lecture h3').first()).not.toBeEmpty({ timeout: 15000 });
  expect(new URL(page.url()).hash).toBe(hash);
});

test('搜索「化学方程式」能命中专题库条目', async ({ page }) => {
  await page.goto('/');
  await expandAllTools(page);
  await page.locator('#home-section .tool-card[data-tool="global-search"]').click();

  const input = page.locator('#gs-search-input').last();
  await input.fill('复分解');
  // 化学方程式条目来自内容中心专题库
  await expect(page.locator('.gs-result-item[data-action="hub"]').first()).toBeVisible({ timeout: 25000 });
  await expect(page.locator('#gs-results-container')).toContainText('专题库');
});
