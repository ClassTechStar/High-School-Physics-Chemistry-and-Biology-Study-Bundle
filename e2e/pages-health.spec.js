// 第六轮体检：全站页面健康巡检 —— 打开每个静态页面与一级导航视图，
// 断言没有任何未捕获异常（pageerror）。跨模块引用断链、模块加载失败、
// 事件绑定写错这类问题，靠单测和门禁都发现不了，只能真开页面。
import { test, expect } from '@playwright/test';

const PAGES = [
  '/',
  '/lab.html',
  '/play-to-learn.html',
  '/play-to-learn-en.html',
  '/md3.html',
  '/showcase.html',
  '/judge-playground.html',
  '/ai-stub.html',
  '/games/projectile-delivery/index.html',
  '/games/redox-race/index.html'
];

test('静态页面逐个打开：无未捕获 JS 异常', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(page.url() + ' :: ' + e.message));
  for (const p of PAGES) {
    await page.goto(p);
    await page.waitForLoadState('domcontentloaded');
    await page.waitForTimeout(250);
  }
  expect(errors, errors.join('\n')).toEqual([]);
});

test('一级导航逐科切换：无未捕获异常', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(page.url() + ' :: ' + e.message));
  await page.goto('/');
  const subjects = ['physics', 'chemistry', 'biology', 'math', 'chinese', 'english', 'exam'];
  for (const s of subjects) {
    const btn = page.locator('.nav-btn[data-subject="' + s + '"]');
    if (!(await btn.count())) continue;
    await btn.first().click();
    await page.waitForTimeout(200);
  }
  expect(errors, errors.join('\n')).toEqual([]);
});
