#!/usr/bin/env node
/**
 * check-store-keys.mjs — 存储键登记门禁（T9.3）
 *
 * 守什么：js/*.js 里出现的 localStorage/Store 持久化键必须在
 * scripts/store-keys.json 登记（含通配前缀匹配），防止散键失控——
 * 谁写的、谁读的、走哪条通道，换设备迁移时才知道要搬什么。
 *
 * 口径：
 *  - 扫描 'hspcb.st.<key>' / HSPCBStore.get('key') / Store.set("key") 字面量
 *  - theme-bootstrap/theme-toggle 的裸键已在 store-keys.json 登记
 *  - 动态拼键（'hspcb.st.' + x）以注释行豁免：// store-key: <key>（人工登记兜底）
 */
import { readFileSync, readdirSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP = resolve(ROOT, APP_DIR);
const registry = JSON.parse(readFileSync(join(ROOT, 'scripts/store-keys.json'), 'utf8'));
const registered = new Set(registry.keys.map((k) => k.key));

let fail = 0;
const seen = new Map(); // key → [file:line]
const files = readdirSync(join(APP, 'js')).filter((f) => f.endsWith('.js'));

const LITERAL_RES = [
    /hspcb\.st\.([a-z0-9_]+)/g,                       // hspcb.st.xxx 直写
    /HSPCBStore\.(?:get|set)\(\s*['"]([^'"]+)['"]/g,  // Store.get('k')
    /Store\.(?:get|set)\(\s*['"]([^'"]+)['"]/g,       // 短别名 Store.get('k')
    /localStorage\.(?:get|set|remove)Item\(\s*['"]([^'"]+)['"]/g, // 裸 localStorage
];

for (const f of files) {
    const src = readFileSync(join(APP, 'js', f), 'utf8');
    const lines = src.split('\n');
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (/^\s*\/\//.test(line)) continue; // 注释行不算
        for (const re of LITERAL_RES) {
            re.lastIndex = 0;
            let m;
            while ((m = re.exec(line))) {
                const key = m[1];
                if (key.endsWith('*') || key === '__hspcb_probe__') continue; // 通配/探针
                if (!seen.has(key)) seen.set(key, []);
                seen.get(key).push(`${f}:${i + 1}`);
            }
        }
    }
}

for (const [key, locs] of seen) {
    const hit = [...registered].find((r) => r === key || (r.endsWith('*') && key.startsWith(r.slice(0, -1))));
    if (!hit) {
        fail += 1;
        console.error(`  ✗ 未登记存储键 "${key}"（${locs.slice(0, 2).join(', ')}${locs.length > 2 ? ' 等 ' + locs.length + ' 处' : ''}）——补进 scripts/store-keys.json`);
    }
}

console.log(`  扫描 ${files.length} 个 js 文件，发现 ${seen.size} 个键，登记表 ${registered.size} 条`);
console.log(fail ? `\n结果: FAIL（${fail} 个未登记键）` : '\n结果: 存储键登记门禁 PASS');
process.exit(fail ? 1 : 0);
