#!/usr/bin/env node
/**
 * test-share-service.mjs — 分享参数归一化纯函数单测（v1.12 S4）
 * 直接 import 1.12/js/modules/share-params.js（仓库根 package.json 为 type: module）。
 * 浏览器端 js/share-service.js 动态 import 同一份文件，改这里等于改运行时。
 */
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, APP_DIR, 'js', 'modules', 'share-params.js');
const M = await import(pathToFileURL(SRC).href);

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('  ✓', msg); }
  else { fail++; console.error('  ✗', msg); }
}

console.log('=== share-params.js · 参数名归一化 ===');

// 每个别名都能落到正确字段
ok(M.normalizeParams({ title: 'T' }).title === 'T', 'title → title');
ok(M.normalizeParams({ share_title: 'T' }).title === 'T', 'share_title → title');
ok(M.normalizeParams({ subject: 'T' }).title === 'T', 'subject → title');
ok(M.normalizeParams({ t: 'T' }).title === 'T', 't → title');
ok(M.normalizeParams({ text: 'X' }).text === 'X', 'text → text');
ok(M.normalizeParams({ share_text: 'X' }).text === 'X', 'share_text → text');
ok(M.normalizeParams({ msg: 'X' }).text === 'X', 'msg → text');
ok(M.normalizeParams({ content: 'X' }).text === 'X', 'content → text');
ok(M.normalizeParams({ url: 'https://a.test/x' }).url === 'https://a.test/x', 'url → url');
ok(M.normalizeParams({ share_url: 'https://a.test/x' }).url === 'https://a.test/x', 'share_url → url');
ok(M.normalizeParams({ u: 'https://a.test/x' }).url === 'https://a.test/x', 'u → url');

// 别名之间不串字段
const mixed = M.normalizeParams({ share_title: '标题', share_text: '正文', share_url: 'https://a.test/' });
ok(mixed.title === '标题' && mixed.text === '正文' && mixed.url === 'https://a.test/', '三条别名同时存在时各自落位');

// 规范名优先
ok(M.normalizeParams({ text: 'A', msg: 'B' }).text === 'A', '规范名优先于别名（text > msg）');
ok(M.normalizeParams({ msg: 'B', text: 'A' }).text === 'A', '别名与规范名同时出现仍取规范名');
ok(M.normalizeParams({ title: 'A', subject: 'B' }).title === 'A', '规范名优先于别名（title > subject）');
ok(M.normalizeParams({ url: 'https://a.test/', u: 'https://b.test/' }).url === 'https://a.test/', '规范名优先于别名（url > u）');

// 缺参数 / 空参数
const empty = M.normalizeParams({});
ok(empty.title === '' && empty.text === '' && empty.url === '', '缺参数 → 三字段皆空串');
ok(M.normalizeParams(null).text === '', 'null 输入不抛异常');
ok(M.normalizeParams(undefined).text === '', 'undefined 输入不抛异常');
ok(M.normalizeParams('not a query').text === '', '非 query 串不抛异常');
ok(M.normalizeParams({ text: '' }).text === '', '空串视为未提供');
ok(M.normalizeParams({ text: '   ' }).text === '', '全空白视为未提供');
ok(M.normalizeParams({ text: null }).text === '', 'null 值视为未提供');

// query 串解析
ok(M.parseQuery('?a=1&b=2').a === '1' && M.parseQuery('?a=1&b=2').b === '2', 'parseQuery 解析 a/b');
ok(M.parseQuery('a=1').a === '1', 'parseQuery 兼容无前导问号');
ok(M.parseQuery('t=%E7%89%A9%E7%90%86').t === '物理', 'parseQuery 百分号解码');
ok(M.parseQuery('t=a+b').t === 'a b', 'parseQuery 把 + 还原成空格');
ok(M.parseQuery('t=%E0%A4%A').t === '%E0%A4%A', 'parseQuery 遇非法编码不抛异常（保留原样）');
ok(M.parseQuery('a=1&a=2').a === '1', 'parseQuery 同名参数取第一个');
ok(M.normalizeParams('?share_text=hello').text === 'hello', '归一化可直接吃 query 串');

// 反查表
ok(M.fieldOfParam('share_text') === 'text', 'fieldOfParam(share_text) → text');
ok(M.fieldOfParam('subject') === 'title', 'fieldOfParam(subject) → title');
ok(M.fieldOfParam('nope') === '', 'fieldOfParam(未知) → 空串');
ok(M.aliasNames().indexOf('share_url') !== -1, 'aliasNames 收录 share_url');
ok(M.aliasNames().length === new Set(M.aliasNames()).size, 'aliasNames 无重复');

console.log('=== share-params.js · 长度上限与截断 ===');

ok(M.MAX_TEXT_LENGTH === 20000, '文本上限 20000 字符');
const longText = 'a'.repeat(M.MAX_TEXT_LENGTH + 500);
const clamped = M.clampPayload({ text: longText });
ok(clamped.text.length === M.MAX_TEXT_LENGTH, '超长文本截断到上限');
ok(clamped.truncated.text === true, '截断被标记');
ok(M.clampPayload({ text: 'a'.repeat(M.MAX_TEXT_LENGTH) }).truncated.text === false, '恰好等于上限不标记截断');
ok(M.clampPayload({ title: 'b'.repeat(500) }).title.length === M.MAX_TITLE_LENGTH, '标题按 200 字上限截断');
ok(M.clampPayload({ url: 'https://a.test/' + 'c'.repeat(5000) }).url.length === M.MAX_URL_LENGTH, '链接按 2048 字上限截断');
ok(M.clampPayload({}).text === '' && M.clampPayload(null).title === '', '空载荷不抛异常');

console.log('=== share-params.js · URL 白名单 ===');

ok(M.isValidUrl('https://example.com/a') === true, 'https 绝对 URL 合法');
ok(M.isValidUrl('http://example.com/a') === true, 'http 绝对 URL 合法');
ok(M.isValidUrl('javascript:alert(1)') === false, 'javascript: 被拒');
ok(M.isValidUrl('data:text/html,<script>alert(1)</script>') === false, 'data: 被拒');
ok(M.isValidUrl('vbscript:msgbox(1)') === false, 'vbscript: 被拒');
ok(M.isValidUrl('file:///etc/passwd') === false, 'file: 被拒');
ok(M.isValidUrl('/relative/path') === false, '相对路径被拒');
ok(M.isValidUrl('example.com') === false, '裸域名被拒');
ok(M.isValidUrl('') === false, '空串非法');
ok(M.isValidUrl(null) === false, 'null 非法');
ok(M.sanitizeUrl('javascript:alert(1)') === '', 'sanitizeUrl 丢弃可执行协议');
ok(M.sanitizeUrl('https://a.test/x') === 'https://a.test/x', 'sanitizeUrl 放行 https');
ok(M.clampPayload({ url: 'javascript:alert(1)' }).url === '', 'clampPayload 丢弃可执行协议链接');

console.log('=== share-params.js · kind 判定 ===');

ok(M.detectKind({ text: 'x' }) === 'text', '有文本 → text');
ok(M.detectKind({ url: 'https://a.test/' }) === 'url', '只有链接 → url');
ok(M.detectKind({ text: 'x', url: 'https://a.test/' }) === 'text', '文本优先于链接（链接只是附带）');
ok(M.detectKind({ files: [{}] }) === 'file', '带文件 → file');
ok(M.detectKind({ text: 'x', files: [{}] }) === 'file', '文件优先');
ok(M.detectKind({}) === 'text', '空载荷兜底为 text（handleIncoming 不会为空载荷发事件）');

ok(M.hasContent({ text: 'x' }) === true, 'hasContent：有文本');
ok(M.hasContent({ url: 'https://a.test/' }) === true, 'hasContent：有链接');
ok(M.hasContent({ files: [{}] }) === true, 'hasContent：有文件');
ok(M.hasContent({ title: '只有标题' }) === false, 'hasContent：只有标题不算可导入内容');
ok(M.hasContent({ text: '  ' }) === false, 'hasContent：全空白文本不算');
ok(M.hasContent(null) === false, 'hasContent：null 为 false');

console.log('\nshare-params 单测: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
