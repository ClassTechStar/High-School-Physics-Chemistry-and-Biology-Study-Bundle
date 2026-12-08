// 生物二级结论速查：从生物区入口打开应直接落在「生物」标签，
// 分类卡片渲染出适用场景/常见考法/易错提示/典型例题，且可切回物理/化学标签。
import { test, expect } from '@playwright/test';
import { expandAllTools } from './helpers.js';

test('生物入口直达生物二级结论标签并渲染完整字段', async ({ page }) => {
  await page.goto('/');
  await page.locator('.nav-btn[data-subject="biology"]').click();
  // 同物理入口：WebKit content-visibility 延迟渲染会推移按钮坐标，坐标点击偶发落空，改走 DOM click
  await page.locator('#biology-section .tool-access-btn[data-tool="secondary-conclusions"]')
    .evaluate((el) => el.click());

  const app = page.locator('#secondary-conclusions-app');
  await expect(app).toBeVisible();
  // 生物标签处于选中态
  await expect(page.locator('#sc-tab-biology')).toHaveClass(/btn-primary/);
  // 七大分类卡片 + 条数标注
  await expect(app.locator('.knowledge-card')).toHaveCount(7);
  await expect(app).toContainText('细胞的结构与功能');
  await expect(app).toContainText('细胞代谢');
  await expect(app).toContainText('种群、群落与生态系统');
  // 每条结论的扩展字段均有渲染
  await expect(app).toContainText('适用场景：');
  await expect(app).toContainText('常见考法：');
  await expect(app).toContainText('易错提示：');
  await expect(app).toContainText('典型例题：');
  // 关联知识点映射行
  await expect(app).toContainText('关联知识点：');
  // 条目总数 = 34（按 key-point 计数）
  expect(await app.locator('.key-point').count()).toBe(34);
});

test('二级结论标签切换：物理↔化学↔生物内容互不串台', async ({ page }) => {
  await page.goto('/');
  await page.locator('.nav-btn[data-subject="physics"]').click();
  // WebKit：物理区上方 content-visibility 知识卡在滚动时延迟一帧渲染并下推按钮，
  // 坐标点击会按旧坐标落空（内容中心区块越长越明显）；改走 DOM click，
  // 事件仍经过 lazy-loader 捕获拦截 → 工具脚本加载 → 重放的完整链路
  await page.locator('#physics-section .tool-access-btn[data-tool="secondary-conclusions"]')
    .evaluate((el) => el.click());

  // 物理入口 → 物理标签选中
  await expect(page.locator('#sc-tab-physics')).toHaveClass(/btn-primary/);
  await expect(page.locator('#secondary-conclusions-app')).toContainText('静力学');

  await page.locator('#sc-tab-chemistry').evaluate((el) => el.click());
  await expect(page.locator('#secondary-conclusions-app')).toContainText('无机化学核心结论');
  await expect(page.locator('#secondary-conclusions-app')).not.toContainText('细胞代谢');

  await page.locator('#sc-tab-biology').evaluate((el) => el.click());
  await expect(page.locator('#secondary-conclusions-app')).toContainText('生命活动调节与稳态');
  await expect(page.locator('#secondary-conclusions-app')).not.toContainText('静力学');
});

test('全局搜索「二级结论」命中工具入口', async ({ page }) => {
  await page.goto('/');
  await expandAllTools(page);
  await page.locator('#home-section .tool-card[data-tool="global-search"]').click();
  const input = page.locator('#gs-search-input').last();
  await expect(input).toBeVisible();
  await input.fill('二级结论');
  await expect(page.locator('.gs-result-item').filter({ hasText: '二级结论' }).first()).toBeVisible();
});
