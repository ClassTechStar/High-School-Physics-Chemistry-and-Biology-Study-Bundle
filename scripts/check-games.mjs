#!/usr/bin/env node
/**
 * check-games.mjs — 游戏注册表校验（v1.13，方案 §12.2）
 *
 * 断言：入口与文件齐全、知识挂点真实存在、关卡数一致、内容摘要与登记一致。
 * 用法：node scripts/check-games.mjs [--write]
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(ROOT, APP_DIR);
const WRITE = process.argv.includes('--write');
// 注册表放在站点目录内（1.12/games/registry.json），前端可直接取用；
// path/files 一律相对站点根，避免再出现「仓库根写了 1.12/ 前缀、站点内 404」的断链。
const regPath = join(APP, 'games', 'registry.json');
const reg = JSON.parse(readFileSync(regPath, 'utf8'));
let fail = 0;
const ok = (c, m) => { if (c) console.log('  ✓', m); else { fail += 1; console.error('  ✗', m); } };

const knowledge = {};
for (const s of ['physics', 'chemistry', 'biology', 'math']) {
  const k = JSON.parse(readFileSync(join(APP, 'data', s, 'knowledge.json'), 'utf8'));
  const ids = new Set();
  for (const ch of k.chapters || []) for (const t of ch.topics || []) ids.add(t.id);
  knowledge[s] = ids;
}

console.log('=== 游戏注册表 ===');
for (const g of reg.games) {
  const dir = join(APP, 'games', g.id);
  ok(existsSync(dir), g.id + '：目录存在');
  ok(existsSync(join(APP, g.path)), g.id + '：入口页面存在');
  const missing = (g.files || []).filter((f) => !existsSync(join(dir, f)));
  ok(missing.length === 0, g.id + '：文件齐全' + (missing.length ? '（缺 ' + missing.join(',') + '）' : ''));
  ok((g.kpIds || []).every((id) => knowledge[g.subject] && knowledge[g.subject].has(id)),
    g.id + '：知识挂点都在 ' + g.subject + '/knowledge.json 里');
  const js = readFileSync(join(dir, 'game.js'), 'utf8');
  // 关卡对象有两种写法：抛体用 { x:… }，配平用 { left:… }；按行首对象计数，避免依赖字段名
  const levels = (js.match(/^\s*\{\s*(x|left):/gm) || []).length;
  ok(levels === g.levels, g.id + '：关卡数 ' + g.levels + (levels === g.levels ? '' : '（实际 ' + levels + '）'));
  const digest = createHash('sha256');
  for (const f of (g.files || []).slice().sort()) digest.update(readFileSync(join(dir, f)));
  const want = 'sha256:' + digest.digest('hex').slice(0, 32);
  if (WRITE) g.digest = want;
  else ok(g.digest === want, g.id + '：内容摘要与登记一致');
}

if (WRITE) {
  writeFileSync(regPath, JSON.stringify(reg, null, 2) + '\n', 'utf8');
  console.log('\n摘要已写入 ' + relative(ROOT, regPath));
} else {
  console.log('\n结果: ' + (fail ? 'FAIL（' + fail + ' 项）' : 'PASS'));
  process.exit(fail ? 1 : 0);
}
