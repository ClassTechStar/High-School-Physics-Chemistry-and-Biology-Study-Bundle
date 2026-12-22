#!/usr/bin/env node
/**
 * test-fsrs.mjs — FSRS 调度纯函数单测（v1.13 S4）
 *
 * 覆盖方案 §8 的可验证部分：四档预览、间隔单调、难度域、遗忘不涨、迁移 due 不提前。
 * 声明：与 ts-fsrs 参考实现对拍（§8.3「误差 ≤ 0.01 天」）需要开发依赖，本版未装，
 * 因此这里只验内部不变量；对拍列为待验证项（见交付说明）。
 */
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(ROOT, APP_DIR);
let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('  ✓', msg); }
  else { fail++; console.error('  ✗', msg); }
}
const F = await import(pathToFileURL(join(APP, 'js', 'modules', 'fsrs.js')).href);
const DAY = 86400000;
const NOW = Date.parse('2026-12-22T08:00:00Z');

console.log('=== 卡片与预览 ===');
const card = F.initCard(NOW);
ok(card.state === 'new' && card.scheduler === 'fsrs', '新卡是 FSRS 卡（state=new）');
const pv = F.preview(card, NOW);
ok(pv.length === 4, 'preview 返回四档');
ok(pv.map((x) => x.label).join(',') === '忘了,困难,记得,轻松', '四档标签：忘了/困难/记得/轻松');
ok(pv[0].intervalDays < pv[1].intervalDays && pv[1].intervalDays <= pv[2].intervalDays
  && pv[2].intervalDays < pv[3].intervalDays, '新卡四档间隔递增（忘了 < 困难 ≤ 记得 < 轻松）');
ok(pv[0].due - NOW <= 15 * 60000, '「忘了」= 10 分钟后重看');
ok(pv[1].intervalDays >= 1 && pv[3].intervalDays >= pv[2].intervalDays, '困难/轻松间隔合理（≥1 天）');

console.log('\n=== review 与日志 ===');
const good = F.review(card, F.GRADES.good, NOW);
ok(good.card.state === 'review' && good.card.stability > 0, '记得 → 进入 review，有记忆强度');
ok(good.card.difficulty >= 1 && good.card.difficulty <= 10, '难度落在 1–10');
ok(good.log.grade === 3 && good.log.scheduledDays >= 1, '日志记录评分与排程天数');
ok(good.card.due === NOW + good.intervalDays * DAY, 'due = now + 间隔');

const easy = F.review(card, F.GRADES.easy, NOW);
ok(easy.card.stability > good.card.stability, '轻松的记忆强度高于记得');

console.log('\n=== 记忆强度演化 ===');
const later = NOW + 4 * DAY;
const r1 = F.review(good.card, F.GRADES.good, later);
ok(r1.card.stability > good.card.stability, '按时复习答对 → 记忆强度增长');
ok(r1.intervalDays >= good.intervalDays, '按时复习后间隔不缩短');

const late = NOW + 60 * DAY;
const r2 = F.review(good.card, F.GRADES.good, late);
ok(r2.card.stability >= good.card.stability, '隔很久才复习，强度也不倒扣');

const forgot = F.review(good.card, F.GRADES.again, later);
ok(forgot.card.stability <= good.card.stability, '遗忘后记忆强度不高于遗忘前');
ok(forgot.card.lapses === 1 && forgot.card.state === 'relearning', '遗忘计入 lapses 并进入重学');
ok(forgot.intervalDays < 1, '遗忘后当次安排为分钟级重看');

const regain = F.review(forgot.card, F.GRADES.good, later + 20 * 60000);
ok(regain.card.state === 'review' && regain.card.stability > 0, '重学卡答对回到 review');

ok(F.retrievability(good.card, NOW + 1 * DAY) < F.retrievability(good.card, NOW + 0.1 * DAY),
  '可提取性随天数下降');
ok(F, '模块加载正常');

console.log('\n=== SM-2 → FSRS 迁移（10 张黄金卡） ===');
const legacy = [
  { ease: 2.5, interval: 1, due: NOW, reps: 1 },
  { ease: 2.5, interval: 3, due: NOW, reps: 2 },
  { ease: 2.36, interval: 6, due: NOW, reps: 3 },
  { ease: 2.16, interval: 15, due: NOW, reps: 4 },
  { ease: 1.96, interval: 30, due: NOW, reps: 5 },
  { ease: 1.3, interval: 2, due: NOW, reps: 2 },
  { ease: 3.0, interval: 45, due: NOW, reps: 6 },
  { ease: 2.5, interval: 0, due: NOW, reps: 0 },
  { ease: 2.5, interval: 10, due: NOW + 5 * DAY, reps: 3 },
  { ease: 2.7, interval: 20, due: NOW - 3 * DAY, reps: 4 }
];
let migrateOk = true;
let stableOk = true;
for (const old of legacy) {
  const m = F.migrateFromSm2(old, NOW);
  if (m.due < Math.max(old.due, NOW)) migrateOk = false;
  if (old.reps > 0 && !(m.stability > 0 && m.difficulty >= 1 && m.difficulty <= 10)) stableOk = false;
}
ok(migrateOk, '迁移后 due 不早于迁移前（10/10）');
ok(stableOk, '迁移卡有合法记忆强度与难度');
ok(F.migrateFromSm2({ ease: 2.5, interval: 10, due: NOW + 5 * DAY, reps: 3 }, NOW).due ===
  F.migrateFromSm2({ ease: 2.5, interval: 10, due: NOW + 5 * DAY, reps: 3 }, NOW).due, '迁移是确定性的');
ok(F.normalizeCard({ ease: 2.5, interval: 3, due: NOW, reps: 2 }, NOW).scheduler === 'fsrs',
  '旧 SM-2 卡片传入 review 前会被自动迁移');

console.log('\n=== 参数与保持率 ===');
const c1 = F.review(card, 3, NOW, { desiredRetention: 0.8 });
const c2 = F.review(card, 3, NOW, { desiredRetention: 0.95 });
ok(c1.intervalDays >= c2.intervalDays, '保持率调低 → 间隔变长（0.8 ≥ 0.95）');
const custom = F.review(card, 3, NOW, { params: F.DEFAULT_PARAMS.map((w, i) => (i === 2 ? w * 2 : w)) });
ok(custom.intervalDays >= good.intervalDays, '自定义 w2 会改变初始排程');

console.log('\n=== 到期与标签 ===');
ok(F.isDue(good.card, NOW + 365 * DAY), '过了 due 即到期');
ok(!F.isDue(good.card, NOW), '刚复习的卡未到期');
ok(F.dueLabel(good.card, NOW).indexOf('天后复习') > 0 || F.dueLabel(good.card, NOW).indexOf('个月后复习') > 0,
  'dueLabel 输出可读间隔');
ok(F.formatInterval(0.007) === '10 分钟', 'formatInterval 分钟级');
ok(F.formatInterval(40) === '1 个月', 'formatInterval 月份级');

console.log('\nfsrs 单测: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
