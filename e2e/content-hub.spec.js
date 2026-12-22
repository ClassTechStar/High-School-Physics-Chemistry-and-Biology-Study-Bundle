// v1.10 学习内容中心：目录树/讲义/收藏/高亮/遮罩闪卡/模型卡/易混/图谱/专注/打印
import { test, expect } from '@playwright/test';
import { expandAllTools } from './helpers.js';

async function openHub(page) {
  await page.goto('/');
  await expandAllTools(page);
  await page.locator('#home-section .tool-card[data-tool="content-hub"]').click();
  await expect(page.locator('#content-hub-app')).toBeVisible();
  await expect(page.locator('#content-hub-app [data-hub-tab="tree"]')).toBeVisible();
  // 知识库异步加载：等树出现章节
  await expect(page.locator('#content-hub-app details[data-chapter]').first()).toBeVisible({ timeout: 15000 });
}

test('目录树三级结构 + 讲义四段 + 关联真题入口', async ({ page }) => {
  await openHub(page);

  // 三级：科目 tab / 章节 details / 知识点按钮
  expect(await page.locator('#content-hub-app [data-hub-subject]').count()).toBe(6);
  expect(await page.locator('#content-hub-app details[data-chapter]').count()).toBeGreaterThan(3);
  expect(await page.locator('#content-hub-app [data-topic]').count()).toBeGreaterThan(5);

  // 默认已选中第一个知识点并渲染讲义
  const lecture = page.locator('#content-hub-app .hub-lecture');
  await expect(lecture).toContainText('核心要点');
  await expect(lecture).toContainText('常见错误');
  await expect(lecture).toContainText('关联真题');

  // 面包屑含科目名
  await expect(lecture).toContainText('物理');

  // 切到第二个知识点，讲义标题变化
  const leaves = page.locator('#content-hub-app [data-topic]');
  const secondName = (await leaves.nth(1).innerText()).trim();
  await leaves.nth(1).click();
  await expect(lecture.locator('h3').first()).toHaveText(secondName);
});

test('目录位置与展开态记忆（刷新后恢复）', async ({ page }) => {
  await openHub(page);
  const leaves = page.locator('#content-hub-app [data-topic]');
  await leaves.nth(2).click();
  const title = (await page.locator('#content-hub-app .hub-lecture h3').first().innerText()).trim();

  await page.reload();
  await expandAllTools(page);
  await page.locator('#home-section .tool-card[data-tool="content-hub"]').click();
  await expect(page.locator('#content-hub-app .hub-lecture h3').first()).toHaveText(title, { timeout: 15000 });
});

test('收藏与笔记绑定到知识点', async ({ page }) => {
  await openHub(page);
  const title = (await page.locator('#content-hub-app .hub-lecture h3').first().innerText()).trim();

  await page.locator('#content-hub-app [data-fav]').click();
  await expect(page.locator('#content-hub-app [data-fav]')).toContainText('已收藏');
  await expect(page.locator('#content-hub-app .hub-tree')).toContainText('我的收藏');
  await expect(page.locator('#content-hub-app .hub-fav-jump').first()).toContainText(title);

  // 笔记：输入并保存后出现在列表
  await page.locator('#content-hub-app .hub-note-input').fill('E2E 笔记：先判断条件再列式');
  await page.locator('#content-hub-app [data-note-add]').click();
  await expect(page.locator('#content-hub-app .hub-notes')).toContainText('E2E 笔记');
});

test('选中高亮回看（mark 重现）', async ({ page }) => {
  await openHub(page);
  await page.evaluate(() => {
    const li = document.querySelector('#content-hub-app .hub-lecture ul li');
    if (!li) return;
    const range = document.createRange();
    range.selectNodeContents(li);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  });
  await page.locator('#content-hub-app [data-hl-add]').click();
  await expect(page.locator('#content-hub-app .hub-lecture mark').first()).toBeVisible();
});

test('遮罩引擎：填空版/答案版切换 + 闪卡翻面与评分', async ({ page }) => {
  await openHub(page);
  await page.locator('#content-hub-app [data-hub-tab="mask"]').click();

  // 默认填空版：出现占位符（用 textContent：WebKit 的 content-visibility 会把
  // 视口外卡片跳过渲染，innerText 取不到被跳过的文本，导致偶发断言失败）
  await expect(page.locator('#content-hub-app .hub-mask-grid').first()).toBeVisible({ timeout: 15000 });
  expect((await page.locator('#content-hub-app').textContent()).includes('＿')).toBe(true);

  // 答案版：占位符消失（或显著减少）
  const blankMarks = (await page.locator('#content-hub-app').textContent()).split('＿').length;
  await page.locator('#content-hub-app [data-mask-mode="answer"]').click();
  const answerMarks = (await page.locator('#content-hub-app').textContent()).split('＿').length;
  expect(answerMarks).toBeLessThan(blankMarks);

  // 闪卡
  await page.locator('#content-hub-app [data-flash-start]').click();
  await expect(page.locator('#content-hub-app [data-flash-flip]')).toBeVisible();
  await page.locator('#content-hub-app [data-flash-flip]').click();
  // v1.13：闪卡四档评分（忘了/困难/记得/轻松），答前预览各档下次间隔；
  // FSRS 模块未就绪时回退旧的两档按钮（data-flash-grade="1"/"0"）。
  const grades = page.locator('#content-hub-app [data-flash-grade]');
  await expect(grades.first()).toBeVisible();
  const gradeCount = await grades.count();
  expect(gradeCount === 4 || gradeCount === 2).toBe(true);
  if (gradeCount === 4) {
    await expect(page.locator('#content-hub-app [data-flash-grade="again"]')).toBeVisible();
    await expect(page.locator('#content-hub-app [data-flash-grade="easy"]')).toBeVisible();
    await expect(page.locator('#content-hub-app [data-flash-grade="good"]')).toContainText('天');
  }
  await page.locator('#content-hub-app [data-flash-grade="good"], #content-hub-app [data-flash-grade="1"]').first().click();
  await expect(page.locator('#content-hub-app [data-flash-exit]')).toBeVisible();
});

test('模型卡翻面 + 易混对照「我分清过」', async ({ page }) => {
  await openHub(page);
  await page.locator('#content-hub-app [data-hub-tab="cards"]').click();

  await expect(page.locator('#content-hub-app .hub-flip').first()).toBeVisible({ timeout: 15000 });
  expect(await page.locator('#content-hub-app .hub-flip').count()).toBeGreaterThanOrEqual(10);

  const firstCard = page.locator('#content-hub-app .hub-flip').first();
  await firstCard.click();
  await expect(page.locator('#content-hub-app .hub-back').first()).toBeVisible();

  // 易混表（默认折叠，先展开第一组）
  await page.locator('#content-hub-app details.knowledge-card').first().locator('summary').click();
  const table = page.locator('#content-hub-app .hub-conf-table').first();
  await expect(table).toBeVisible();
  expect(await table.locator('tbody tr').count()).toBeGreaterThanOrEqual(3);
  await page.locator('#content-hub-app [data-conf-done]').first().click();
  await expect(page.locator('#content-hub-app [data-conf-done]').first()).toContainText('我分清过');
});

test('六科知识图谱：节点渲染与点击打开讲义', async ({ page }) => {
  await openHub(page);
  await page.locator('#content-hub-app [data-hub-tab="map"]').click();
  await expect(page.locator('#content-hub-app svg .hub-node').first()).toBeVisible({ timeout: 15000 });
  expect(await page.locator('#content-hub-app svg .hub-node').count()).toBeGreaterThan(10);

  await page.locator('#content-hub-app svg .hub-node').nth(3).click();
  await expect(page.locator('#content-hub-app [data-hub-tab="tree"]')).toHaveClass(/btn-primary/);
  await expect(page.locator('#content-hub-app .hub-lecture h3').first()).toBeVisible({ timeout: 15000 });
  const after = (await page.locator('#content-hub-app .hub-lecture h3').first().innerText()).trim();
  expect(after.length).toBeGreaterThan(0);
});

test('专注阅读模式：按钮与 R 键切换', async ({ page }) => {
  await openHub(page);
  await page.locator('#content-hub-app [data-focus-toggle]').click();
  await expect(page.locator('body')).toHaveClass(/focus-mode/);
  await expect(page.locator('.main-header')).toBeHidden();

  await page.keyboard.press('r');
  await expect(page.locator('body')).not.toHaveClass(/focus-mode/);
  await expect(page.locator('.main-header')).toBeVisible();
});

test('打印：错题本与组卷生成 A4 文档', async ({ page }) => {
  await openHub(page);
  await page.evaluate(() => {
    HSPCBStore.set('hspcb_error_notebook', JSON.stringify({
      errors: [{
        id: 'e2e-1', question: '测试错题：牛顿第二定律', subject: 'physics', difficulty: 'medium',
        userAnswer: 'A', correctAnswer: 'B', explanation: '合外力与加速度同向'
      }]
    }));
    window.__printHtml = '';
    window.open = function () {
      return {
        document: { write: function (h) { window.__printHtml += h; }, close: function () {} },
        focus: function () {}, print: function () {}
      };
    };
    HSPCBContentHub.printNotebook();
  });
  const html = await page.evaluate(() => window.__printHtml);
  expect(html).toContain('错题本');
  expect(html).toContain('测试错题');
  expect(html).toContain('print-notebook.css');

  // 组卷打印（异步 fetch 题库）
  await page.evaluate(() => { window.__printHtml = ''; HSPCBContentHub.printPaper('physics'); });
  await page.waitForFunction(() => window.__printHtml.indexOf('练习卷') >= 0, null, { timeout: 15000 });
  const paper = await page.evaluate(() => window.__printHtml);
  expect(paper).toContain('参考答案');
  expect(paper).toContain('print-exam-paper.css');
});

test('专题库：语文专题 / 高分句型 / 听力场景 / 化学方程式', async ({ page }) => {
  await openHub(page);
  await page.locator('#content-hub-app [data-hub-tab="library"]').click();

  // 语文专题：四板块 + 95 实词
  await expect(page.locator('#content-hub-app [data-lib-tab="chinese"]')).toBeVisible();
  await expect(page.locator('#content-hub-app')).toContainText('成语');
  await expect(page.locator('#content-hub-app')).toContainText('×95');

  // 高分句型
  await page.locator('#content-hub-app [data-lib-tab="patterns"]').click();
  await expect(page.locator('#content-hub-app')).toContainText(/英语高分句型 ×\d+/);
  await expect(page.locator('#content-hub-app .knowledge-card').first()).toBeVisible();

  // 听力场景
  await page.locator('#content-hub-app [data-lib-tab="listening"]').click();
  await expect(page.locator('#content-hub-app')).toContainText('听力高频场景 ×8');
  await expect(page.locator('#content-hub-app details.knowledge-card').first()).toBeVisible();

  // 化学方程式
  await page.locator('#content-hub-app [data-lib-tab="equations"]').click();
  await expect(page.locator('#content-hub-app')).toContainText(/化学方程式 ×\d+/);
  await expect(page.locator('#content-hub-app details.knowledge-card').first()).toBeVisible();
});
