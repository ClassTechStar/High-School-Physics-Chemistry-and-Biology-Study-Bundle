// 第四轮：结构化作答区的增强件 —— 数学符号键盘（数值/表达式题）与坐标图画板。
// 断言只覆盖「挂得上、插得进、写回输入框」，判分仍由既有 exam 用例守。
import { test, expect } from '@playwright/test';

test('数值题：符号键盘可展开并插入符号', async ({ page }) => {
  await page.goto('/');
  await page.locator('.nav-btn[data-subject="exam"]').click();
  await expect(page.locator('#exam-list .btn-start-exam').first()).toBeVisible({ timeout: 15000 });

  const picked = await page.evaluate(async () => {
    const eps = window.examPracticeSystem;
    await eps.ensureSubject('physics');
    const q = eps.getAllExams('physics').find((x) => x.qType === 'numeric');
    if (!q) return null;
    eps.showExamDetail(q.id);
    return q.id;
  });
  expect(picked, '题库中应有 numeric 样例题').not.toBeNull();

  const input = page.locator('#exam-subjective-input');
  await expect(input).toBeVisible();
  // 桌面端默认折叠，点一下展开
  const toggle = page.locator('.math-kb-toggle');
  await expect(toggle).toBeVisible({ timeout: 10000 });
  await toggle.click();
  await expect(page.locator('.math-kb')).toBeVisible();

  await page.locator('.math-kb-key[data-key="7"]').click();
  await page.locator('.math-kb-key[data-key="."]').click();
  await page.locator('.math-kb-key[data-key="5"]').click();
  await expect(input).toHaveValue('7.5');

  // 退格键可用，且输入框仍是唯一数据源（判分读的就是它）
  await page.locator('.math-kb-key[data-key="⌫"]').click();
  await expect(input).toHaveValue('7.');
});

test('坐标图题：画板落点写回输入框', async ({ page }) => {
  await page.goto('/');
  await page.locator('.nav-btn[data-subject="exam"]').click();
  await expect(page.locator('#exam-list .btn-start-exam').first()).toBeVisible({ timeout: 15000 });

  const picked = await page.evaluate(async () => {
    const eps = window.examPracticeSystem;
    await eps.ensureSubject('math');
    const q = eps.getAllExams('math').find((x) => x.qType === 'coordinate_graph');
    if (!q) return null;
    eps.showExamDetail(q.id);
    return q.id;
  });
  expect(picked, '题库中应有 coordinate_graph 样例题').not.toBeNull();

  const canvas = page.locator('#exam-graph-board canvas.graph-board-canvas');
  await expect(canvas).toBeVisible({ timeout: 10000 });
  // 用 locator.click 的 position：会先滚动画布进视口，再在元素内落点（原生 mouse 坐标不会自动滚动）
  await canvas.click({ position: { x: 280, y: 180 } });
  await expect(page.locator('#exam-subjective-input')).toHaveValue(/\d+(\.\d+)?,\s*-?\d+/);
});

test('坐标图画板：函数输入实时画出曲线并写回 y= 表达式', async ({ page }) => {
  // 题库里现成的 4 道 coordinate_graph 样例题都是点/直线；函数槽位用真实模块挂载验证，
  // 避免为一条预览能力改动题库计数与 README 宣称值。
  await page.goto('/lab.html');
  await page.evaluate(async () => {
    const mod = await import(new URL('js/modules/graph-board.js', document.baseURI).href);
    const host = document.createElement('div');
    host.id = 'e2e-board';
    document.body.appendChild(host);
    const input = document.createElement('input');
    input.id = 'e2e-board-input';
    document.body.appendChild(input);
    window.__e2eBoard = mod.mount(host, [{ kind: 'function' }], input);
  });
  const fnInput = page.locator('#e2e-board .graph-board-fn-input');
  await expect(fnInput).toBeVisible();
  await fnInput.fill('x^2-1');
  await expect(page.locator('#e2e-board-input')).toHaveValue('y=x^2-1');

  // 曲线真的画出来了：画布上存在非白色像素
  const painted = await page.evaluate(() => {
    const c = document.querySelector('#e2e-board canvas.graph-board-canvas');
    const ctx = c.getContext('2d');
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i] !== 255 || d[i + 1] !== 255 || d[i + 2] !== 255) n++;
    }
    return n;
  });
  expect(painted).toBeGreaterThan(500);

  // 非法表达式：红字提示，且不写回坏表达式
  await fnInput.fill('sin(');
  await expect(page.locator('#e2e-board .graph-board-fn-err')).not.toBeEmpty();
  await expect(page.locator('#e2e-board-input')).toHaveValue('');
});
