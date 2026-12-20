// e2e/storage-migration.spec.js — 既有学习数据 localStorage → IndexedDB 迁移（v1.12 T5.1）
//
// 覆盖：写入旧 localStorage 数据 → 触发迁移 → 断言 IndexedDB 里有数据、
//       且 localStorage 原副本仍在（可回退）→ 重复执行幂等 → 快照可回写。
import { test, expect } from '@playwright/test';

const LEGACY = {
    'hspcb.st.hspcb_error_notebook': JSON.stringify({
        errors: [{
            id: 'err_legacy_1',
            questionId: 'PHY_2024_01',
            question: '旧版留下的错题',
            subject: 'physics',
            wrongCount: 2,
            sm2: { ease: 2.5, interval: 1, due: 0, reps: 1 }
        }],
        redoStats: { totalAttempts: 3, totalCorrect: 1, sessions: [] }
    }),
    'hspcb.st.hspcb_spaced_repetition': JSON.stringify({
        'sr-c01': { lastReview: 100, reviewCount: 2, nextReview: 200, mastery: 1 }
    }),
    'hspcb.st.hspcb_english_vocabulary': JSON.stringify({
        known: { abandon: true },
        reviewLater: { ability: true },
        masteredCount: 1
    })
};

test('旧 localStorage 数据迁移到 IndexedDB，副本保留且可回退、幂等', async ({ page }) => {
    await page.addInitScript((payload) => {
        for (const k of Object.keys(payload)) localStorage.setItem(k, payload[k]);
    }, LEGACY);
    await page.goto('/');

    const has = await page.evaluate(() => typeof window.HSPCBMigration === 'object');
    if (!has) await page.addScriptTag({ url: '/js/storage-migration.js' });
    await page.waitForFunction(() => !!window.HSPCBMigration);

    // 显式再跑一次（force）：自动迁移可能已在 DOMContentLoaded 时跑过
    const result = await page.evaluate(() => window.HSPCBMigration.migrate({ force: true }));
    expect(result.ok).toBe(true);
    expect(result.backend).toBe('indexeddb');
    expect(result.migrated.errorNotebook).toBe(1);
    expect(result.migrated.sm2).toBe(1);
    expect(result.migrated.vocabulary).toBe(2);

    // ── IndexedDB 里有数据 ──
    const data = await page.evaluate(() => window.HSPCBMigration.readAll());
    expect(data.errorNotebook.length).toBe(1);
    expect(data.errorNotebook[0].id).toBe('err_legacy_1');
    expect(data.errorNotebook[0].question).toBe('旧版留下的错题');
    expect(data.errorNotebookMeta.length).toBe(1);
    expect(data.errorNotebookMeta[0].key).toBe('redoStats');
    expect(data.errorNotebookMeta[0].value.totalAttempts).toBe(3);
    expect(data.sm2Cards.length).toBe(1);
    expect(data.sm2Cards[0].id).toBe('sr-c01');
    expect(data.vocabulary.length).toBe(2);
    expect(data.vocabulary.map((v) => v.id).sort()).toEqual(['abandon', 'ability']);

    // ── localStorage 副本仍在（可回退）──
    const still = await page.evaluate((keys) => keys.map((k) => localStorage.getItem(k)), Object.keys(LEGACY));
    expect(still.every((v) => typeof v === 'string' && v.length > 0)).toBe(true);

    // ── 迁移标记 ──
    const marker = await page.evaluate(() => localStorage.getItem('hspcb.st.migration.v1'));
    expect(marker).toBeTruthy();
    expect(JSON.parse(marker)).toHaveProperty('hspcb_error_notebook');

    // ── 幂等：再跑一次不产生重复数据 ──
    await page.evaluate(() => window.HSPCBMigration.migrate({ force: true }));
    const again = await page.evaluate(() => window.HSPCBMigration.readAll());
    expect(again.errorNotebook.length).toBe(1);
    expect(again.sm2Cards.length).toBe(1);
    expect(again.vocabulary.length).toBe(2);

    // ── 快照可回写（回退路径存在）──
    const restored = await page.evaluate(() => window.HSPCBMigration.restoreSnapshot('hspcb_error_notebook'));
    expect(restored).toEqual(['hspcb_error_notebook']);
});
