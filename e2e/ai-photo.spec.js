// e2e/ai-photo.spec.js — 拍照拆题六段管线端到端测试（第三轮 S1）
//
// 覆盖完整链路（零外网依赖）：
//   1. 切到图片输入 → 添加/粘贴截图 → 桩流式 OCR 逐页输出（含低置信标红与空页报告）；
//   2. 纠错段逐处采纳/拒绝/手改 → 填入原文框；
//   3. 模拟厂商返回合法 JSON（页内 fetch 桩）→ 抽题 + 闭集标签确认 → 推送至「我的题包」预览页；
//   4. 断言未写掌握度与错题本；断言纯文本厂商在图片模式下被置灰禁用。
import { test, expect } from '@playwright/test';

async function bootAiWithHost(page) {
  await page.goto('/');
  await page.waitForFunction(() => !!(window.HSPCBAIIngest && window.HSPCBAIProviders && window.HSPCBBus && window.HSPCBUserPack && window.HSPCBUserPack.ready));
  await page.evaluate(() => {
    if (typeof window.showSection === 'function') window.showSection('ai-ingest-section');
    const sec = document.getElementById('ai-ingest-section');
    if (sec) sec.classList.add('active');
    const host = document.getElementById('ai-ingest-app');
    window.HSPCBAIIngest.renderSettings(host);
  });
}

test('拍照拆题全链路：贴图 → 流式 OCR → 纠错批准 → 抽题 → 标签 → 预览', async ({ page }) => {
  await bootAiWithHost(page);

  await page.evaluate(async () => {
    window.__aiPreviewEvents = [];
    window.HSPCBBus.on('ai:questions', (payload) => window.__aiPreviewEvents.push(payload));

    window.HSPCBAIIngest.setEnabled(true);
    window.HSPCBAIIngest.setConsent(true);
    await window.HSPCBAIIngest.configureProvider('qwen', 'sk-test-photo-0123456789');

    // 注入本地 OCR 桩（测试流式两页：第 1 页含化学式错字+低置信行，第 2 页为空页）
    window.HSPCBAIIngest.setOcrAdapter(async (_pg, idx) => {
      if (idx === 0) {
        return {
          confidence: 80,
          text: '牛顿第二定律指出物体的加速度与合外力成正比，取稀 H2S04 做电玉实验。\n低置信模糊行',
          lines: [
            { text: '牛顿第二定律指出物体的加速度与合外力成正比，取稀 H2S04 做电玉实验。', confidence: 92 },
            { text: '低置信模糊行', confidence: 48 }
          ]
        };
      }
      return { text: '', confidence: 0, lines: [] };
    });

    // 拦厂商域并返回严格合法题目 JSON
    const realFetch = window.fetch.bind(window);
    const body = JSON.stringify({
      choices: [{
        message: {
          content: JSON.stringify({
            questions: [{
              qType: 'single_choice',
              kp: '牛顿运动定律',
              tags: ['受力分析'],
              question: '质量 2 kg 物体受 6 N 合外力，加速度大小是多少？',
              options: ['1 m/s²', '2 m/s²', '3 m/s²', '4 m/s²'],
              answer: 'C',
              analysis: '由 F=ma 得 a=6/2=3 m/s²。',
              difficulty: 'easy'
            }]
          })
        }
      }]
    });
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : ((input && input.url) || '');
      if (/dashscope\.aliyuncs\.com/.test(url)) {
        return Promise.resolve(new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      return realFetch(input, init);
    };
  });

  // 切换到图片页签：纯文本厂商应被置灰禁用
  await page.click('#ai-tab-image');
  const deepseekDisabled = await page.locator('#ai-provider option[value="deepseek"]').isDisabled();
  expect(deepseekDisabled).toBe(true);

  // 通过 file input 注入 2 张极小 PNG（模拟拍照选图）
  const pngBytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
  );
  await page.setInputFiles('#ai-image-file', [
    { name: 'page1.png', mimeType: 'image/png', buffer: pngBytes },
    { name: 'page2.png', mimeType: 'image/png', buffer: pngBytes }
  ]);
  await expect(page.locator('#ai-page-list li')).toHaveCount(2);

  // 跑本地 OCR（流式输出 + 低置信标红 + 空页诚实报告）
  await page.click('#ai-ocr-local');
  await expect(page.locator('#ai-ocr-stream')).toContainText('第 1 页');
  await expect(page.locator('#ai-ocr-stream')).toContainText('未识别出文字');
  await expect(page.locator('.ai-ocr-line.is-low-conf')).toHaveCount(1);
  await expect(page.locator('#ai-correction-pane')).toContainText('1 页未识别出文字');

  // 逐处批准：采纳第一处（H2S04 → H₂SO₄），拒绝第二处（电玉 → 电压）
  await page.locator('[data-corr-act="accept"][data-corr-idx="0"]').click();
  await page.locator('[data-corr-act="reject"][data-corr-idx="1"]').click();
  await page.click('#ai-apply-corrected');
  const correctedVal = await page.locator('#ai-source').inputValue();
  expect(correctedVal).toContain('H₂SO₄');
  expect(correctedVal).toContain('电玉');

  // 拆题 → 标签确认 → 推送预览页
  await page.click('#ai-analyze');
  await expect(page.locator('#ai-tag-pane')).toBeVisible();
  await page.click('#ai-push-preview');
  await expect(page.locator('#ai-status')).toContainText('已推送 1 题');

  const events = await page.evaluate(() => window.__aiPreviewEvents);
  expect(events.length).toBe(1);
  expect(events[0].questions[0].tags).toContain('受力分析');
  const sideEffects = await page.evaluate(() => ({
    previewLen: window.HSPCBUserPack.state.preview.length,
    masteryRecords: window.HSPCBStore ? window.HSPCBStore.get('mastery.records') : null,
    errorNotebook: window.HSPCBStore ? window.HSPCBStore.get('hspcb_error_notebook') : null
  }));
  expect(sideEffects.previewLen).toBe(1);
  expect(sideEffects.masteryRecords).toBeFalsy();
  expect(sideEffects.errorNotebook).toBeFalsy();
});
