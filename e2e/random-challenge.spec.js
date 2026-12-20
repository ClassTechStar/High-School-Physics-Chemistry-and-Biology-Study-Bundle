// e2e/random-challenge.spec.js — 随机挑战与每日目标（v1.12 S2）
//
// 优化方案 §14 的 S2 验收口径：e2e random-challenge.spec.js
// 覆盖：一局多题 → 作答 → 即时反馈 → 继续 → 结算页（正确率 + 错知识点 + 再来一局），
// 以及仪表盘顶部的每日目标进度条与目标设置。

import { test, expect } from '@playwright/test';

async function gotoRandomChallenge(page) {
  await page.goto('/');
  await page.evaluate(() => {
    if (typeof navigateToolPage === 'function') navigateToolPage('random-challenge');
  });
  await expect(page.locator('#random-challenge-app')).toBeVisible();
}

async function answerCurrent(page) {
  const radio = page.locator('#rc-answer-area input[name="exam-answer"]');
  if (await radio.count()) {
    await radio.first().check({ force: true });
    return 'single';
  }
  const multi = page.locator('#rc-answer-area input[name="exam-answer-multi"]');
  if (await multi.count()) {
    await multi.first().check({ force: true });
    return 'multi';
  }
  const tf = page.locator('#rc-answer-area [data-tf="true"]');
  if (await tf.count()) {
    await tf.first().click();
    return 'truefalse';
  }
  const selects = page.locator('#rc-answer-area .hspcb-match-select');
  if (await selects.count()) {
    const n = await selects.count();
    for (let i = 0; i < n; i++) await selects.nth(i).selectOption({ index: 1 });
    return 'matching';
  }
  const order = page.locator('#rc-answer-area .hspcb-order-item');
  if (await order.count()) return 'ordering';
  return 'none';
}

test('随机挑战：一局 5 题，作答 → 反馈 → 继续 → 结算', async ({ page }) => {
  await gotoRandomChallenge(page);

  await expect(page.locator('#random-challenge-app')).toContainText('随机挑战');
  await page.locator('#rc-count').selectOption('5');
  await page.locator('#rc-start').click();

  // 第 1 题渲染出来
  await expect(page.locator('#rc-answer-area')).toBeVisible();
  await expect(page.locator('.rc-count')).toContainText('第 1 / 5 题');
  await expect(page.locator('.question-text')).not.toBeEmpty();

  // 逐题作答
  for (let i = 1; i <= 5; i++) {
    const kind = await answerCurrent(page);
    expect(kind, '第 ' + i + ' 题应有可作答的题型控件').not.toBe('none');

    await page.locator('#rc-submit').click();
    const result = page.locator('#rc-result');
    await expect(result).toBeVisible();
    await expect(result).toContainText(/回答正确|回答错误/);
    await expect(result).toContainText('正确答案');
    // 即时反馈面板带「继续」
    await expect(page.locator('#rc-next')).toBeVisible();

    if (i < 5) {
      await page.locator('#rc-next').click();
      await expect(page.locator('.rc-count')).toContainText('第 ' + (i + 1) + ' / 5 题');
    }
  }

  // 结算页
  await page.locator('#rc-next').click();
  await expect(page.locator('#random-challenge-app')).toContainText('本局结算');
  await expect(page.locator('#random-challenge-app')).toContainText('正确率');
  await expect(page.locator('#random-challenge-app')).toContainText('本局错题涉及的知识点');
  await expect(page.locator('#rc-again')).toBeVisible();
});

test('每日目标：仪表盘顶部进度条可设置并显示进度', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => {
    if (typeof navigateToolPage === 'function') navigateToolPage('study-dashboard');
  });

  const bar = page.locator('#daily-goal-bar');
  await expect(bar).toBeVisible();
  await expect(bar).toContainText('今日目标');

  // 设定目标并保存
  await page.locator('#dg-goal-questions').fill('15');
  await page.locator('#dg-goal-minutes').fill('20');
  await page.locator('#dg-goal-save').click();
  await expect(bar).toContainText('15');
  await expect(bar).toContainText('20');
});
