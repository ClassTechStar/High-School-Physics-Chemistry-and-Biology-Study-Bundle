// v1.11.1 P1-2：浏览器/安卓返回键逐级回退，不再直接退出整个单页应用。
import { test, expect } from '@playwright/test';

test('浏览器返回键：工具页 → 学科页 → 首页逐级回退', async ({ page }) => {
  await page.goto('/');

  // 首页 → 物理
  await page.locator('.nav-btn[data-subject="physics"]').click();
  await expect(page.locator('#physics-section')).toHaveClass(/active/);

  // 物理页 → 某个工具页
  const tool = await page.evaluate(() => {
    const list = Array.prototype.slice.call(document.querySelectorAll('#physics-section [data-tool]'));
    // 只选「有对应 section 的工具卡」，避免点到纯模块 tab
    const btn = list.find((b) => document.getElementById(b.getAttribute('data-tool') + '-section'));
    if (!btn) return null;
    const id = btn.getAttribute('data-tool');
    btn.click();
    return id;
  });
  expect(tool, '物理学科页内应有工具入口').not.toBeNull();
  await expect(page.locator('#' + tool + '-section')).toHaveClass(/active/);

  // 返回 1：回到物理学科页
  await page.goBack();
  await expect(page.locator('#physics-section')).toHaveClass(/active/);
  await expect(page.locator('#' + tool + '-section')).not.toHaveClass(/active/);

  // 返回 2：回到首页
  await page.goBack();
  await expect(page.locator('#home-section')).toHaveClass(/active/);

  // 仍在应用内（未被卸载）
  await expect(page.locator('.main-header')).toBeVisible();
});

test('前进键可重新进入学科页', async ({ page }) => {
  await page.goto('/');
  await page.locator('.nav-btn[data-subject="chemistry"]').click();
  await expect(page.locator('#chemistry-section')).toHaveClass(/active/);

  await page.goBack();
  await expect(page.locator('#home-section')).toHaveClass(/active/);

  await page.goForward();
  await expect(page.locator('#chemistry-section')).toHaveClass(/active/);
});
