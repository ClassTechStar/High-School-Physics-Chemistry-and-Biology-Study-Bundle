#!/usr/bin/env node
/**
 * build-play-page.mjs — 由 data/play-to-learn.json 生成中英文「边玩边学」页面（v1.13，方案 §12.1）
 *
 * 设计：
 *   · 单一来源是 JSON（不用 YAML：仓库不引第三方解析器，也不写半吊子 YAML 解析）；
 *   · 页面是静态 HTML，生成后入库，不依赖运行时；
 *   · 每张卡片标「是否有简体中文 / 许可（已核 / 待核）/ 是否可离线」——
 *     许可没核过的一律显示「待核」，不出示具体协议。
 *
 * 用法：node scripts/build-play-page.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(ROOT, APP_DIR);
const data = JSON.parse(readFileSync(join(APP, 'data', 'play-to-learn.json'), 'utf8'));

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const KIND_ZH = { sim: '仿真', game: '游戏', explorable: '探索', tool: '工具', video: '视频' };
const KIND_EN = { sim: 'simulation', game: 'game', explorable: 'explorable', tool: 'tool', video: 'video' };

function cards(list, lang) {
  return list.map((r) => {
    const name = lang === 'zh' ? r.name : (r.nameEn || r.name);
    const url = lang === 'zh' ? (r.urlZh || r.url) : r.url;
    const kind = lang === 'zh' ? (KIND_ZH[r.kind] || r.kind) : (KIND_EN[r.kind] || r.kind);
    const zh = r.zh ? (lang === 'zh' ? '有简体中文' : 'Simplified Chinese') : (lang === 'zh' ? '无简体中文' : 'No Chinese');
    const lic = r.license === '待核' ? (lang === 'zh' ? '许可待核' : 'license unverified') : r.license;
    const offline = r.offline ? (lang === 'zh' ? '可离线' : 'offline') : '';
    return '<li class="lab-card"><a href="' + esc(url) + '" rel="noopener noreferrer" target="_blank">' + esc(name) + '</a>'
      + '<p class="lab-note">' + esc(kind) + ' · ' + esc(zh) + ' · ' + esc(lic) + (offline ? ' · ' + esc(offline) : '') + '</p></li>';
  }).join('');
}

function page(lang) {
  const zh = lang === 'zh';
  const title = zh ? '边玩边学 · 资源目录' : 'Play to learn · resource catalog';
  const intro = zh
    ? '按人群分四条路径，每个资源只做「链接 + 标注」：不嵌入第三方页面，不放开 CSP。许可未核过的写「待核」。'
    : 'Four learning paths. Each resource is link + label only: no third-party embedding, no CSP relaxation. Unverified licenses stay marked.';
  const pathBlocks = data.paths.map((p) => {
    const ids = p.ids.map((id) => data.resources.find((r) => r.id === id)).filter(Boolean);
    const name = zh ? p.name : (p.nameEn || p.name);
    const desc = zh ? p.desc : (p.descEn || '');
    return '<section class="lab-card"><h3>' + esc(name) + '</h3><p class="lab-note">' + esc(desc) + '</p>'
      + '<ul class="lab-list">' + cards(ids, lang) + '</ul></section>';
  }).join('');
  const all = '<section class="lab-card"><h3>' + (zh ? '全部资源' : 'All resources') + '</h3>'
    + '<ul class="lab-list">' + cards(data.resources, lang) + '</ul></section>';
  return '<!DOCTYPE html>\n<html lang="' + (zh ? 'zh-CN' : 'en') + '">\n<head>\n<meta charset="utf-8">\n'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>' + esc(title) + '</title>\n'
    + '<link rel="stylesheet" href="css/lab.css">\n'
    + '<meta name="description" content="' + esc(intro) + '">\n</head>\n<body class="lab-body">\n<main class="lab-wrap">\n'
    + '<div class="lab-head"><h1>' + esc(title) + '</h1><a href="index.html">' + (zh ? '← 返回学习主页' : '← Back') + '</a>'
    + '<a href="lab.html">' + (zh ? '实验台 →' : 'Lab →') + '</a>'
    + '<a href="' + (zh ? 'play-to-learn-en.html' : 'play-to-learn.html') + '">' + (zh ? 'English' : '中文') + '</a></div>\n'
    + '<p class="lab-sub">' + esc(intro) + '</p>\n' + pathBlocks + all
    + '\n<p class="lab-foot">' + (zh ? '本页由 scripts/build-play-page.mjs 从 data/play-to-learn.json 生成，改内容请改 JSON 后重跑。' : 'Generated from data/play-to-learn.json by scripts/build-play-page.mjs.') + '</p>\n'
    + '</main>\n</body>\n</html>\n';
}

writeFileSync(join(APP, 'play-to-learn.html'), page('zh'), 'utf8');
writeFileSync(join(APP, 'play-to-learn-en.html'), page('en'), 'utf8');
console.log('play pages written:', data.resources.length, 'resources,', data.paths.length, 'paths');
