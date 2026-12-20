#!/usr/bin/env node
/**
 * check-share-target.mjs — 分享入口一致性门禁（v1.12 S4）
 *
 * 背景：分享能力横跨三处声明，任何一处漂移都会让「分享到本应用」静默失灵，
 * 而且用户侧完全看不出问题（点了分享没反应，而不是报错）：
 *   1. 1.12/manifest.json 的 share_target —— Web Share Target 能力声明
 *   2. android/app/AndroidManifest.xml 的 ACTION_SEND intent-filter —— 安卓壳 MIME 白名单
 *   3. 1.12/js/modules/share-params.js 的参数名归一化表 —— 运行时真正认识的参数名
 *
 * 断言：
 *   A. share_target 齐备：method / action / params 齐备；
 *      action 必须是站内相对路径且指向的文件存在（外链会把分享内容带出本域）。
 *   B. 安卓 ACTION_SEND 的 MIME 白名单 == manifest 声明的 MIME 集合（双向一致，不等即失败）。
 *   C. 每个 ACTION_SEND intent-filter 都带 CATEGORY_DEFAULT（否则系统不会在分享面板里给出本应用）。
 *   D. share_target.params 的参数名都在运行时归一化表里（防止 manifest 与代码漂移）。
 *   E. 运行时用的归一化表与门禁读的是同一份
 *      （js/share-service.js 必须动态 import js/modules/share-params.js）。
 *
 * 退出码：0 = 全部通过；1 = 存在断言失败。
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WEB = join(ROOT, APP_DIR);
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

const problems = [];
const fail = (msg) => problems.push(msg);
const notes = [];

/* ---------------- A. manifest.json 的 share_target ---------------- */

let manifest = null;
try {
  manifest = JSON.parse(read(APP_DIR + '/manifest.json'));
} catch (e) {
  fail(APP_DIR + '/manifest.json 解析失败：' + e.message);
}

const PARAM_KEY_WHITELIST = ['title', 'text', 'url'];

function collectWebMimes(st) {
  const out = new Set();
  const list = Array.isArray(st.mime_types) ? st.mime_types : [];
  for (const m of list) {
    if (typeof m === 'string' && m.trim()) out.add(m.trim());
  }
  if (Array.isArray(st.files)) {
    for (const f of st.files) {
      const acc = f && Array.isArray(f.accept) ? f.accept : [];
      for (const m of acc) {
        if (typeof m === 'string' && m.trim()) out.add(m.trim());
      }
    }
  }
  return out;
}

let webMimes = new Set();
let manifestParamNames = [];

if (!manifest) {
  fail('manifest.json 不可用，无法校验 share_target');
} else if (!manifest.share_target || typeof manifest.share_target !== 'object') {
  fail(APP_DIR + '/manifest.json 缺 share_target（Web Share Target 未声明，浏览器端分享入无入口）');
} else {
  const st = manifest.share_target;

  const method = String(st.method || '').toUpperCase();
  if (method !== 'GET') {
    fail('share_target.method 应为 GET（当前：' + (st.method || '缺失') + '）—— 静态站没有服务端收 POST');
  }

  const action = String(st.action || '');
  if (!action) {
    fail('share_target.action 缺失');
  } else {
    if (/^[a-z][a-z0-9+.-]*:/i.test(action)) {
      fail('share_target.action 必须是站内相对路径（当前：' + action + '）—— 外链会把分享内容带出本域');
    }
    const file = action.split('?')[0].split('#')[0];
    if (file && !existsSync(join(WEB, file))) {
      fail('share_target.action 指向的文件不存在：' + file);
    }
  }

  const params = st.params;
  if (!params || typeof params !== 'object' || !Object.keys(params).length) {
    fail('share_target.params 缺失或为空（分享进来的 title/text/url 无处落地）');
  } else {
    for (const key of Object.keys(params)) {
      if (PARAM_KEY_WHITELIST.indexOf(key) === -1) {
        fail('share_target.params 键 "' + key + '" 不在受控白名单（' + PARAM_KEY_WHITELIST.join(' / ') + '）');
      }
      const name = params[key];
      if (typeof name !== 'string' || !name.trim()) {
        fail('share_target.params.' + key + ' 的参数名非法（应为非空字符串）');
        continue;
      }
      manifestParamNames.push(name.trim());
    }
  }

  webMimes = collectWebMimes(st);
  if (!webMimes.size) {
    fail('share_target 未声明可接收的 MIME 集合（share_target.mime_types 或 files[].accept 至少要有一处）');
  }
}

/* ---------------- B/C. 安卓壳 ACTION_SEND 白名单 ---------------- */

function parseActivityFilters(xml) {
  const out = [];
  const acts = xml.match(/<activity\b[\s\S]*?<\/activity>/g) || [];
  for (const act of acts) {
    const name = (act.match(/android:name="([^"]+)"/) || [])[1] || '';
    const filters = act.match(/<intent-filter\b[\s\S]*?<\/intent-filter>/g) || [];
    for (const f of filters) {
      const actions = (f.match(/<action\s+android:name="([^"]+)"\s*\/>/g) || [])
        .map((x) => (x.match(/android:name="([^"]+)"/) || [])[1]);
      const categories = (f.match(/<category\s+android:name="([^"]+)"\s*\/>/g) || [])
        .map((x) => (x.match(/android:name="([^"]+)"/) || [])[1]);
      const mimes = (f.match(/<data\s+android:mimeType="([^"]+)"\s*\/>/g) || [])
        .map((x) => (x.match(/android:mimeType="([^"]+)"/) || [])[1]);
      out.push({ activity: name, actions, categories, mimes });
    }
  }
  return out;
}

const androidPath = 'android/app/AndroidManifest.xml';
let androidMimes = new Set();
let sendFilters = [];

if (!existsSync(join(ROOT, androidPath))) {
  fail(androidPath + ' 不存在');
} else {
  const xml = read(androidPath);
  const filters = parseActivityFilters(xml);
  sendFilters = filters.filter((f) => f.actions.indexOf('android.intent.action.SEND') !== -1);

  if (!sendFilters.length) {
    fail('安卓壳没有 ACTION_SEND 的 intent-filter（系统分享面板里不会出现本应用）');
  }
  for (const f of sendFilters) {
    if (f.categories.indexOf('android.intent.category.DEFAULT') === -1) {
      fail('ACTION_SEND 的 intent-filter 缺 CATEGORY_DEFAULT（系统不会在分享面板里给出本应用）');
    }
    if (!f.mimes.length) {
      fail('ACTION_SEND 的 intent-filter 未声明 android:mimeType（' + (f.activity || '未知 Activity') + '）');
    }
    if (f.activity !== '.MainActivity') {
      fail('ACTION_SEND 的 intent-filter 未挂在 .MainActivity 上（当前：' + (f.activity || '未知') + '）');
    }
    for (const m of f.mimes) androidMimes.add(m);
  }

  // 双向一致：安卓白名单 == Web 侧声明
  for (const m of androidMimes) {
    if (!webMimes.has(m)) {
      fail('安卓声明了 MIME「' + m + '」但 manifest share_target 未声明（两边必须一致）');
    }
  }
  for (const m of webMimes) {
    if (!androidMimes.has(m)) {
      fail('manifest share_target 声明了 MIME「' + m + '」但安卓 intent-filter 未声明（两边必须一致）');
    }
  }
}

/* ---------------- D/E. 参数名与运行时归一化表 ---------------- */

const paramsModulePath = join(WEB, 'js', 'modules', 'share-params.js');
let aliasSet = new Set();

if (!existsSync(paramsModulePath)) {
  fail(APP_DIR + '/js/modules/share-params.js 不存在（参数归一化表的单一来源缺失）');
} else {
  let M = null;
  try {
    M = await import(pathToFileURL(paramsModulePath).href);
  } catch (e) {
    fail(APP_DIR + '/js/modules/share-params.js 导入失败：' + e.message);
  }
  if (M) {
    const names = typeof M.aliasNames === 'function' ? M.aliasNames() : [];
    for (const n of names) aliasSet.add(String(n));
    if (!aliasSet.size) fail('share-params.js 未导出参数名别名表（aliasNames 为空）');
  }
}

for (const name of manifestParamNames) {
  if (!aliasSet.has(name)) {
    fail('share_target.params 的参数名「' + name + '」不在运行时归一化表里（分享进来的内容会被丢弃）');
  }
}

const servicePath = APP_DIR + '/js/share-service.js';
if (!existsSync(join(ROOT, servicePath))) {
  fail(servicePath + ' 不存在');
} else {
  const src = read(servicePath);
  if (src.indexOf('modules/share-params.js') === -1) {
    fail(servicePath + ' 未引用 js/modules/share-params.js（运行时与门禁不是同一份归一化表）');
  }
  if (src.indexOf('share:received') === -1) {
    fail(servicePath + ' 未广播 share:received 事件（订阅方收不到分享内容）');
  }
}

if (androidMimes.size) {
  notes.push('MIME 白名单：' + Array.from(androidMimes).sort().join('、'));
}
if (manifestParamNames.length) {
  notes.push('分享参数名：' + manifestParamNames.join('、'));
}

/* ---------------- 输出 ---------------- */

if (problems.length) {
  for (const p of problems) console.error('  ✗ ' + p);
  console.error('check-share-target: ' + problems.length + ' 项不一致，按分享能力三处声明对齐后重试');
  process.exit(1);
}
console.log('  ✓ 分享入口一致：share_target（' + (manifest.share_target.method) + ' ' + manifest.share_target.action + '）· MIME 白名单 ' + Array.from(androidMimes).sort().join('、') + ' · 参数名 ' + manifestParamNames.join('、') + ' 均在归一化表内');
for (const n of notes) console.log('  [说明] ' + n);
