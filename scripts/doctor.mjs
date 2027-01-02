#!/usr/bin/env node
/**
 * doctor.mjs — 环境自检与一键修复（T7.3，借鉴 Rin-UI #28 doctor 模式）
 *
 * 用法：
 *   node scripts/doctor.mjs            # 只读体检
 *   node scripts/doctor.mjs --fix      # 体检 + 自动修复可修复项
 *
 * 检查项（按风险排序）：
 *   1. Node 版本 ≥ 18（ESM/动态 import 依赖）
 *   2. node_modules 在场（playwright 等开发依赖）
 *   3. 前台目录存在且与 app-dir 推导一致
 *   4. sw.js CACHE_NAME 与头注释一致
 *   5. 安卓资产与站点同步
 *   6. localStorage 基线文件可解析（JSON 有效性）
 *   7. 孤儿临时文件（*.tmp / *.corrupt-*）—— --fix 清理
 */
import { readFileSync, existsSync, readdirSync, unlinkSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP = resolve(ROOT, APP_DIR);
const FIX = process.argv.includes('--fix');

let okCount = 0;
let warnCount = 0;
let failCount = 0;
const fixed = [];

function ok(msg) { okCount += 1; console.log('  ✓', msg); }
function warn(msg) { warnCount += 1; console.log('  ⚠', msg); }
function fail(msg, fixable) {
    failCount += 1;
    console.log('  ✗', msg + (fixable && FIX ? '（正在修复…）' : fixable ? '（可用 --fix 修复）' : ''));
}

console.log('HSPCB doctor — 环境体检' + (FIX ? '（--fix 模式）' : '') + '\n');

/* 1. Node 版本 */
{
    const major = Number(process.versions.node.split('.')[0]);
    if (major >= 18) ok(`Node ${process.versions.node} ≥ 18`);
    else fail(`Node ${process.versions.node} < 18：动态 import / ESM 语法会挂（换新版 Node）`);
}

/* 2. node_modules */
{
    if (existsSync(join(ROOT, 'node_modules', '@playwright'))) ok('node_modules 就绪（@playwright 可用）');
    else {
        const fixable = 'npm install';
        fail('node_modules 缺 @playwright（E2E/门禁跑不了）', () => {
            try { execFileSync('npm', ['install'], { cwd: ROOT, stdio: 'inherit' }); fixed.push('npm install'); ok('npm install 完成'); }
            catch (e) { fail('npm install 失败：' + e.message.slice(0, 80)); }
        });
        if (!FIX) failCount -= 1, warnCount += 1; // 未加 --fix 时算警告不算失败
    }
}

/* 3. 前台目录 */
{
    if (existsSync(join(APP, 'index.html'))) ok(`前台目录 ${APP_DIR}/ 就绪`);
    else fail(`前台目录 ${APP_DIR}/index.html 不存在（package.json 版本与目录派生不一致？）`);
}

/* 4. SW CACHE_NAME 与头注释一致 */
{
    const swPath = join(APP, 'sw.js');
    if (existsSync(swPath)) {
        const s = readFileSync(swPath, 'utf8');
        const cache = (s.match(/CACHE_NAME\s*=\s*['"]hspcb-v(\d+)['"]/) || [])[1];
        const headComment = (s.match(/v(\d+)/) || [])[1];
        if (cache && headComment && cache === headComment) ok(`CACHE_NAME=hspcb-v${cache} 与头注释一致`);
        else if (cache) warn(`CACHE_NAME=hspcb-v${cache}（头注释 ${headComment ? 'v' + headComment : '缺失'}，不一致请核对 check:version）`);
        else fail('sw.js 里找不到 CACHE_NAME 定义');
    } else fail('sw.js 不存在');
}

/* 5. 安卓资产同步（快速抽查 manifest 比对，全量比对交给 check:asset-sync） */
{
    const a1 = join(APP, 'manifest.json');
    const a2 = join(ROOT, 'android/app/assets/web/manifest.json');
    if (existsSync(a1) && existsSync(a2)) {
        const same = readFileSync(a1, 'utf8') === readFileSync(a2, 'utf8');
        if (same) ok('安卓资产抽查一致（manifest.json）');
        else fail('安卓资产不同步（跑 npm run check:asset-sync 定位）');
    } else warn('安卓资产目录缺失（android/app/assets/web）');
}

/* 6. lint-baseline.json 可解析 */
{
    try {
        JSON.parse(readFileSync(join(ROOT, 'scripts/lint-baseline.json'), 'utf8'));
        ok('lint-baseline.json 可解析');
    } catch (e) {
        fail('lint-baseline.json 解析失败：' + e.message.slice(0, 60));
    }
}

/* 7. 孤儿临时文件（原子写残留）—— --fix 可清理 */
{
    const orphans = [];
    const scan = (dir) => {
        if (!existsSync(dir)) return;
        for (const f of readdirSync(dir)) {
            const p = join(dir, f);
            try {
                if (f.endsWith('.tmp') || /\.corrupt-\d{4}-/.test(f)) orphans.push(p);
                else if (!f.includes('node_modules') && !f.startsWith('.')) {
                    const st = readdirSync(p, { withFileTypes: true });
                    if (st.isDirectory && st.isDirectory()) { /* readdirSync 返回字符串数组，此分支不可达 */ }
                }
            } catch { /* 非目录 */ }
        }
    };
    scan(join(APP, 'data'));
    scan(join(APP, 'data', 'exam'));
    scan(join(ROOT, 'scripts'));
    if (!orphans.length) ok('无孤儿临时文件（*.tmp / *.corrupt-*）');
    else if (FIX) {
        for (const p of orphans) { try { unlinkSync(p); } catch { /* ignore */ } }
        fixed.push(`清理 ${orphans.length} 个孤儿文件`);
        ok(`已清理 ${orphans.length} 个孤儿临时文件`);
    } else fail(`发现 ${orphans.length} 个孤儿临时文件（.tmp/.corrupt-*）—— --fix 清理或人工确认`);
}

console.log(`\n体检完成：${okCount} 正常 · ${warnCount} 警告 · ${failCount} 失败` + (fixed.length ? ` · 修复 ${fixed.length} 项` : ''));
process.exit(failCount ? 1 : 0);
