#!/usr/bin/env node
/**
 * demo-reset.mjs — 演示态安全重置脚本（第三轮 S8）
 *
 * 规则：在清理错题本 / 今日计划 / 装入样例题包之前，**强制先导出带时间戳的备份 JSON**
 * （绝不无备份覆盖真实数据）。
 *
 * 用法：
 *   node scripts/demo-reset.mjs [--input <snapshot.json>] [--backup-dir <dir>] [--dry-run]
 *
 * 若未提供 --input，则仅生成一份可直接导入/用于浏览器恢复的样例演示包与备份说明，
 * 不会触碰用户任何浏览器存储。
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** 样例演示题包（含公开门面元数据与闭集 tags）。 */
export function buildSamplePack() {
  return {
    format: 'hspcb-pack-v1',
    public_title: '演示样例题包（力学与化学）',
    public_description: '由 demo:reset 生成的 2 道演示样例题，供体验预览页、标签筛选与公开分享门面卡。',
    public_tags: ['受力分析', '氧化还原', '基础巩固'],
    questionCount: 2,
    subjects: ['physics', 'chemistry'],
    questions: [
      {
        id: 'DEMO_PACK_PHY_1',
        subject: 'physics',
        knowledgePoints: ['牛顿运动定律'],
        tags: ['受力分析', '基础巩固'],
        qType: 'single_choice',
        question: '质量为 2 kg 的物体受 6 N 合外力作用时，其加速度大小是多少？',
        options: ['1 m/s²', '2 m/s²', '3 m/s²', '6 m/s²'],
        answer: 'C',
        analysis: '由牛顿第二定律 F = ma 得 a = 6 / 2 = 3 m/s²。',
        difficulty: 'easy',
        source: 'demo'
      },
      {
        id: 'DEMO_PACK_CHE_1',
        subject: 'chemistry',
        knowledgePoints: ['氧化还原反应'],
        tags: ['氧化还原', '易错概念'],
        qType: 'true_false',
        question: '在氧化还原反应中，失电子的物质发生氧化反应，作还原剂。',
        answer: true,
        analysis: '还原剂失电子、化合价升高，发生氧化反应。',
        difficulty: 'easy',
        source: 'demo'
      }
    ]
  };
}

/**
 * 计算演示重置计划（纯函数，先备份后重置）。
 * @param {object} snapshot 现有本地存储快照对象（键值对）
 */
export function planDemoReset(snapshot) {
  const src = (snapshot && typeof snapshot === 'object') ? snapshot : {};
  const backup = {};
  const clearedKeys = [];
  for (const [k, v] of Object.entries(src)) {
    backup[k] = v;
    if (/error_notebook|wrongQuestions|daily|todayPlan|user_questions/i.test(k)) {
      clearedKeys.push(k);
    }
  }
  const next = Object.assign({}, src);
  for (const k of clearedKeys) delete next[k];
  next['hspcb.st.user_questions'] = JSON.stringify(buildSamplePack().questions);
  return {
    backup,
    clearedKeys,
    nextState: next,
    samplePack: buildSamplePack()
  };
}

function runCli() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const inIdx = args.indexOf('--input');
  const dirIdx = args.indexOf('--backup-dir');
  const inputPath = inIdx >= 0 ? resolve(args[inIdx + 1]) : null;
  const backupDir = dirIdx >= 0 ? resolve(args[dirIdx + 1]) : join(ROOT, '.demo-backups');

  const snapshot = (inputPath && existsSync(inputPath))
    ? JSON.parse(readFileSync(inputPath, 'utf8'))
    : {};
  const plan = planDemoReset(snapshot);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');

  console.log('=== 演示态安全重置（demo:reset） ===');
  console.log('  将备份字段数：' + Object.keys(plan.backup).length);
  console.log('  将清理键：' + (plan.clearedKeys.length ? plan.clearedKeys.join('、') : '（无匹配键，仅输出样例包）'));
  console.log('  将装入样例题数：' + plan.samplePack.questionCount);

  if (dryRun) {
    console.log('  [dry-run] 未写入任何文件');
    return;
  }

  mkdirSync(backupDir, { recursive: true });
  const backupFile = join(backupDir, 'backup-' + stamp + '.json');
  const demoFile = join(backupDir, 'demo-state-' + stamp + '.json');
  writeFileSync(backupFile, JSON.stringify(plan.backup, null, 2) + '\n', 'utf8');
  writeFileSync(demoFile, JSON.stringify({
    resetAt: new Date().toISOString(),
    clearedKeys: plan.clearedKeys,
    samplePack: plan.samplePack,
    state: plan.nextState
  }, null, 2) + '\n', 'utf8');
  console.log('  ✓ 已先行导出备份：' + backupFile);
  console.log('  ✓ 已生成演示态快照：' + demoFile);
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  runCli();
}
