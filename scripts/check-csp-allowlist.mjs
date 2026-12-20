#!/usr/bin/env node
/**
 * check-csp-allowlist.mjs — CSP connect-src 白名单一致性门禁（v1.12 S5）
 *
 * 背景（优化方案 §10）：CSP 的 connect-src 从裸 https: 收紧为白名单后，
 * 「白名单」就成了三处必须同步的字样：
 *   1. 1.12/data/csp-allowlist.json  —— 白名单的数据源；
 *   2. 1.12/index.html 的 meta CSP     —— 真正生效的 connect-src；
 *   3. 1.12/js/ai-providers.js 的运行时白名单（ALLOWED_ORIGINS / AI_ORIGINS）
 *      —— 发起请求前的同步校验。
 * 三处只要有一处漏改，就会出现「配置了厂商但请求发不出去」或
 * 「白名单形同虚设」两种故障，且都不会报错。本门禁把它们钉在一起。
 *
 * 断言：
 *   A. index.html 的 connect-src 域名集合与 csp-allowlist.json 的 domains **完全一致**
 *      （既不能多也不能少）；
 *   B. connect-src 不含裸 https: / http: 通配，也不含 *；
 *   C. csp-allowlist.json 的 domains 都出现在运行时白名单（js/ai-providers.js）里；
 *   D. usage 里列的域是 domains 的子集；ai-ingest 这一路还必须落在运行时 AI 白名单内。
 *
 * 退出码：0 = 全部通过；1 = 存在不一致。
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WEB = join(ROOT, APP_DIR);

const ALLOWLIST_FILE = join(WEB, 'data', 'csp-allowlist.json');
const INDEX_FILE = join(WEB, 'index.html');
const PROVIDERS_FILE = join(WEB, 'js', 'ai-providers.js');

const problems = [];
const fail = (msg) => problems.push(msg);

for (const [p, name] of [
    [ALLOWLIST_FILE, 'data/csp-allowlist.json'],
    [INDEX_FILE, 'index.html'],
    [PROVIDERS_FILE, 'js/ai-providers.js'],
]) {
    if (!existsSync(p)) fail('缺少 ' + name + '（白名单三处同步需要它）');
}
if (problems.length) {
    for (const p of problems) console.error('  ✗ ' + p);
    process.exit(1);
}

const allow = JSON.parse(readFileSync(ALLOWLIST_FILE, 'utf8'));
const html = readFileSync(INDEX_FILE, 'utf8');
const providersSrc = readFileSync(PROVIDERS_FILE, 'utf8');

/* ───────────────── 1. 取 index.html 的 meta CSP ───────────────── */

function readCsp(doc) {
    const tags = [...doc.matchAll(/<meta\b[^>]*>/gi)].map((m) => m[0]);
    for (const tag of tags) {
        if (/http-equiv\s*=\s*["']Content-Security-Policy["']/i.test(tag)) {
            const c = /content\s*=\s*"([^"]*)"/i.exec(tag);
            if (c) return c[1];
        }
    }
    return null;
}

const csp = readCsp(html);
if (!csp) {
    console.error('  ✗ index.html 里找不到 meta Content-Security-Policy');
    process.exit(1);
}

const directives = csp.split(';').map((s) => s.trim()).filter(Boolean);
const connectDirective = directives.find((d) => /^connect-src\s/i.test(d));
if (!connectDirective) {
    console.error('  ✗ meta CSP 里没有 connect-src 指令');
    process.exit(1);
}
const connectTokens = connectDirective.replace(/^connect-src\s*/i, '').trim().split(/\s+/).filter(Boolean);

/* ───────────────── 2. 裸通配必须不存在 ───────────────── */

for (const token of connectTokens) {
    if (token === 'https:' || token === 'http:') {
        fail('connect-src 含裸 ' + token + ' 通配：任意站点都能发起连接，与「数据零上传」承诺冲突');
    }
    if (token === '*') {
        fail('connect-src 含 * 通配');
    }
}
if (!connectTokens.includes("'self'")) {
    fail("connect-src 缺少 'self'");
}

/* ───────────────── 3. 白名单数据源 ───────────────── */

const domains = Array.isArray(allow.domains) ? allow.domains : [];
if (!domains.length) fail('csp-allowlist.json 的 domains 为空');
if (allow.self !== true) fail("csp-allowlist.json 缺 self: true（与 index.html 的 connect-src 'self' 不一致）");

const cspOrigins = connectTokens.filter((t) => t !== "'self'");
const domSet = new Set(domains);
const cspSet = new Set(cspOrigins);

const onlyInJson = domains.filter((d) => !cspSet.has(d));
const onlyInCsp = cspOrigins.filter((d) => !domSet.has(d));
if (onlyInJson.length) fail('csp-allowlist.json 里有、index.html connect-src 里没有：' + onlyInJson.join(' '));
if (onlyInCsp.length) fail('index.html connect-src 里有、csp-allowlist.json 里没有：' + onlyInCsp.join(' '));
if (!onlyInJson.length && !onlyInCsp.length && domains.length === cspOrigins.length) {
    console.log('  ✓ connect-src 域名集合与 csp-allowlist.json 完全一致（' + domains.length + ' 个域）');
}

/* ───────────────── 4. usage 必须是 domains 的子集 ───────────────── */

const usage = (allow.usage && typeof allow.usage === 'object') ? allow.usage : {};
const usageEntries = Object.keys(usage);
if (!usageEntries.length) fail('csp-allowlist.json 缺 usage 段');
for (const key of usageEntries) {
    const list = Array.isArray(usage[key]) ? usage[key] : [];
    if (!list.length) {
        fail('usage.' + key + ' 为空');
        continue;
    }
    const outside = list.filter((d) => !domSet.has(d));
    if (outside.length) {
        fail('usage.' + key + ' 里的域不在 domains 内：' + outside.join(' '));
    }
}

/* ───────────────── 5. 运行时白名单（js/ai-providers.js） ───────────────── */

function extractOrigins(src, varName) {
    const block = new RegExp('var\\s+' + varName + '\\s*=\\s*\\[([\\s\\S]*?)\\];').exec(src);
    if (!block) return null;
    return [...block[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
}

const runtimeAll = extractOrigins(providersSrc, 'ALLOWED_ORIGINS');
const runtimeAi = extractOrigins(providersSrc, 'AI_ORIGINS');
if (!runtimeAll) fail('js/ai-providers.js 里找不到 ALLOWED_ORIGINS 运行时白名单');
if (!runtimeAi) fail('js/ai-providers.js 里找不到 AI_ORIGINS 运行时白名单');

if (runtimeAll) {
    const runtimeSet = new Set(runtimeAll);
    const missing = domains.filter((d) => !runtimeSet.has(d));
    if (missing.length) {
        fail('csp-allowlist.json 的域名没有出现在运行时白名单 ALLOWED_ORIGINS：' + missing.join(' '));
    } else {
        console.log('  ✓ csp-allowlist.json 的 ' + domains.length + ' 个域都在运行时白名单内');
    }
}

if (runtimeAi && usage['ai-ingest']) {
    const aiSet = new Set(runtimeAi);
    const outside = usage['ai-ingest'].filter((d) => !aiSet.has(d));
    if (outside.length) {
        fail('usage.ai-ingest 里的域不在运行时 AI 白名单内：' + outside.join(' '));
    }
}

/* ───────────────── 输出 ───────────────── */

if (problems.length) {
    for (const p of problems) console.error('  ✗ ' + p);
    console.error('check:csp-allowlist: ' + problems.length + ' 项不一致——connect-src 白名单需三处同步（JSON / index.html / 运行时）');
    process.exit(1);
}
console.log('  ✓ CSP 白名单三处同步：' + domains.length + ' 个域 · 无裸 https: 通配 · usage ⊆ domains');
