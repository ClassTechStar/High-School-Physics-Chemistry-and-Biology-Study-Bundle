// e2e/learning-path-nodes.spec.js — 学习路径节点视图（v1.12 S2/T2.4）
//
// 优化方案 §8.2：把 learning-path-recommender 的推荐序列画成节点
// （done / current / open），点击节点进练习；列表视图保留。

import { test, expect } from '@playwright/test';

test('学习路径渲染为节点条，首个节点为「当前推荐」，列表视图保留', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => {
    if (typeof navigateToolPage === 'function') navigateToolPage('learning-path-recommender');
  });

  const nodes = page.locator('#lpr-path-nodes .lpr-path-node');
  await expect(nodes.first()).toBeVisible({ timeout: 30000 });

  // 节点数量与路径步骤数量一致
  const nodeCount = await nodes.count();
  const stepCount = await page.locator('#lpr-path-container .lpr-path-step').count();
  expect(nodeCount).toBeGreaterThan(0);
  expect(nodeCount).toBe(stepCount);

  // 第一个节点是「当前推荐」
  await expect(nodes.first()).toHaveClass(/is-current/);
  await expect(page.locator('#lpr-path-nodes .lpr-path-node-state').first()).toHaveText('当前推荐');

  // 列表视图仍在
  await expect(page.locator('#lpr-path-container').first()).toBeVisible();

  // 点击节点：卡片获得高亮（节点→步骤的定位生效）
  await nodes.nth(1).click();
  await expect(page.locator('.lpr-path-step.is-focused')).toHaveCount(1);
});
